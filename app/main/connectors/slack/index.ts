import { fail, Failure, required } from "../../ops/context";
import type { Account, Connector, Incoming, Outgoing, Person } from "../types";
import { SlackApi, NoSearch, endpoint, type Channel, type Message, type User } from "./api";

const dm = (c: Channel) => c.is_im || c.is_mpim || c.id.startsWith("D");
const scope = (c: Channel) => (dm(c) ? "dm" : c.id);
const title = (body: string) =>
  Array.from(body.split(/(?<=[。！？!?])|(?<=\.)\s|\n/)[0] ?? "")
    .slice(0, 80)
    .join("");
const root = (m: Message) =>
  m.thread_ts ?? new URLSearchParams(m.permalink?.split("?")[1]).get("thread_ts") ?? m.ts;
const idFor = (c: Channel, m: Message) =>
  c.id + ":" + (dm(c) && !m.thread_ts && !m.reply_count && root(m) === m.ts ? "dm" : root(m));
const automatic = (m: Message) =>
  !!m.bot_id ||
  !m.user ||
  !!(m.subtype && !["file_share", "thread_broadcast", "me_message"].includes(m.subtype));
const name = (u: User) => u.profile?.display_name || u.profile?.real_name || u.real_name || u.name || u.id;
const at = (m: Message) => Math.floor(Number(m.ts) * 1000);

class Session {
  constructor(
    readonly api: SlackApi,
    private account: Account,
    private names: Map<string, string>
  ) {}
  async person(id: string): Promise<Person> {
    if (!this.names.has(id) && /^[UW]/.test(id)) {
      try {
        const { user } = await this.api.call<{ user: User }>("users.info", { user: id });
        this.names.set(id, name(user));
      } catch (e) {
        if (!(e instanceof Failure && e.code === "not_found")) throw e;
      }
    }
    return { name: this.names.get(id) ?? id, address: id };
  }
  async body(m: Message) {
    let s = m.text ?? "";
    for (const match of s.matchAll(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g)) {
      const person = await this.person(required(match[1]));
      s = s.replaceAll(match[0], () => "@" + person.name);
    }
    return s
      .replace(/<#([^|>]+)(?:\|([^>]+))?>/g, (_all, id: string, label: string) => "#" + (label || id))
      .replace(/<(https?:\/\/[^|>]+)(?:\|([^>]+))?>/g, (_all, url: string, label: string) =>
        label ? label + " (" + url + ")" : url
      )
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
  }
  // 送ってすぐに確かめるので、DM は新しい200通だけ見る
  async sent(channel: string, thread_ts: string | undefined) {
    const params = { channel, include_all_metadata: "true" };
    const rows = thread_ts
      ? await this.api.list<Message>("conversations.replies", "messages", { ...params, ts: thread_ts })
      : (await this.api.call<{ messages: Message[] }>("conversations.history", { ...params, limit: "200" }))
          .messages;
    return rows.filter((m) => m.user === this.account.credential.user);
  }
  // 送りはじめてから、この会話に、同じ名前の添付を全部そろえて出しているか
  async shared({ files, since = 0 }: Outgoing, channel: string, thread_ts: string | undefined) {
    const names = (list: { name: string }[]) => JSON.stringify(list.map((f) => f.name).sort());
    return (await this.sent(channel, thread_ts)).some(
      (m) => at(m) >= since - 120_000 && names(m.files ?? []) === names(files)
    );
  }
  url(channel: string, ts: string) {
    return "https://" + this.account.account + "/archives/" + channel + "/p" + ts.replace(".", "");
  }
  // filesFrom より前の1通のファイルは取らない（もう案件にある会話を見直すとき）
  async read(id: string, known?: Channel, filesFrom = 0): Promise<Incoming> {
    const [, channel, ts] = /^([CDG][A-Z0-9]+):(dm|\d+(?:\.\d+)?)$/.exec(id) ?? [];
    if (!channel || !ts) fail("not_found");
    const c = known ?? (await this.api.call<{ channel: Channel }>("conversations.info", { channel })).channel;
    const raw =
      ts === "dm"
        ? (
            await this.api.call<{ messages: Message[] }>("conversations.history", { channel, limit: "20" })
          ).messages
            .filter((m) => idFor(c, m) === id)
            .reverse()
        : await this.api.list<Message>("conversations.replies", "messages", { channel, ts });
    const first = required(raw[0]);
    const messages = [];
    for (const m of raw)
      messages.push({
        id: m.ts,
        from: await this.person(m.user ?? m.bot_id ?? "Slack"),
        mine: m.user === this.account.credential.user,
        body: await this.body(m),
        at: at(m),
        files: at(m) >= filesFrom ? await this.api.download(m.files) : []
      });
    const to = dm(c)
      ? c.user
        ? [await this.person(c.user)]
        : [...new Map(messages.filter((m) => !m.mine).map((m) => [m.from.address, m.from])).values()]
      : [{ name: "#" + c.name, address: channel }];
    return {
      id,
      scope: scope(c),
      title: title(required(messages[0]).body) || "#" + (c.name ?? channel),
      url: this.url(channel, first.ts),
      kind: raw.some((m) => m.text?.includes("<@" + this.account.credential.user + ">"))
        ? "mention"
        : "message",
      automatic: raw.every(automatic),
      messages,
      change: null,
      reply: { to, cc: [], meta: { channel, thread_ts: ts === "dm" ? "" : ts } }
    };
  }
  async target(out: Outgoing) {
    if (out.meta.channel) return { channel: out.meta.channel, thread_ts: out.meta.thread_ts || undefined };
    const address = out.to[0]?.address || out.to[0]?.name || "";
    if (/^[CGD][A-Z0-9]+$/.test(address)) return { channel: address };
    if (address.startsWith("#"))
      return {
        channel:
          (await this.api.channels()).find((c) => !dm(c) && c.name === address.slice(1))?.id ??
          fail("send_failed")
      };
    let user = address;
    if (address.startsWith("@")) {
      const matches = (await this.api.list<User>("users.list", "members")).filter((u) =>
        [u.name, name(u)].includes(address.slice(1))
      );
      if (matches.length !== 1) fail("send_failed");
      user = required(matches[0]).id;
    }
    if (!/^[UW][A-Z0-9]+$/.test(user)) fail("send_failed");
    return {
      channel: (await this.api.call<{ channel: Channel }>("conversations.open", {}, { users: user })).channel
        .id
    };
  }
}

export function slack(base = "https://slack.com/api"): Connector {
  const cache = new Map<string, Map<string, string>>();
  function session(a: Account) {
    const token = a.credential.token;
    if (!token || !/^xoxp-[\w-]+$/.test(token)) fail("auth_expired");
    const names = cache.get(a.account) ?? new Map<string, string>();
    cache.set(a.account, names);
    return new Session(new SlackApi(endpoint(base), token), a, names);
  }
  async function scopes(a: Account) {
    return [
      { id: "dm", name: "DMs", selected: true },
      ...(await session(a).api.channels())
        .filter((c) => !dm(c))
        .map((c) => ({ id: c.id, name: "#" + c.name, selected: true }))
    ];
  }
  return {
    async connect({ token }) {
      const { url, user_id } = await session({ account: "", credential: { token: token ?? "" } }).api.call<{
        url: string;
        user_id: string;
      }>("auth.test");
      if (!/^https:\/\/[\w-]+\.slack\.com\/?$/i.test(url) || !user_id) fail("auth_expired");
      const a = { account: new URL(url).hostname, credential: { token: token ?? "", user: user_id } };
      return { ...a, scopes: await scopes(a) };
    },
    scopes,
    async fetch(a, r) {
      const s = session(a),
        me = required(a.credential.user);
      const [previous, bound, after] = r.cursor?.split("|") ?? [];
      const since = previous ? Number(previous) - 300000 : r.since;
      const until = Number(bound ?? Date.now());
      const channels = (await s.api.channels()).filter((c) => !r.scopes || r.scopes.includes(scope(c)));
      const candidates = new Map<string, Channel>();
      function add(c: Channel, m: Message) {
        if (at(m) <= until && Math.max(at(m), Number(m.latest_reply ?? 0) * 1000) >= since)
          candidates.set(idFor(c, m), c);
      }
      let fallback = false;
      try {
        const day = (ms: number) => " after:" + new Date(ms - 86400000).toISOString().slice(0, 10);
        const find = async (query: string, from: number) =>
          (await s.api.search(query + day(from), 500)).flatMap((m) => {
            const c = channels.find((c) => c.id === m.channel?.id);
            return c ? [{ c, m }] : [];
          });
        for (const { c, m } of await find("<@" + me + ">", since)) add(c, m);
        // 通常は本人が2週間のうちに書いたスレッドだけを見る。
        const joined = r.every
          ? null
          : new Set(
              (await find("is:thread from:<@" + me + ">", since - 14 * 86400000)).map(({ c, m }) =>
                idFor(c, m)
              )
            );
        if (!joined || joined.size)
          for (const { c, m } of await find("is:thread", since))
            if (!joined || joined.has(idFor(c, m))) add(c, m);
      } catch (e) {
        if (!(e instanceof NoSearch)) throw e;
        fallback = true;
      }
      for (const c of channels) {
        if (!r.every && !dm(c) && !fallback && r.feed !== "all") continue;
        for (const m of await s.api.list<Message>("conversations.history", "messages", {
          channel: c.id,
          oldest: String(since / 1000),
          latest: String(until / 1000),
          inclusive: "true"
        })) {
          if (
            r.every ||
            dm(c) ||
            r.feed === "all" ||
            m.text?.includes("<@" + me + ">") ||
            m.reply_users?.includes(me) ||
            m.reply_count
          )
            add(c, m);
        }
      }
      for (const id of r.open) {
        const c = channels.find((c) => id.startsWith(c.id + ":"));
        if (c) candidates.set(id, c);
      }
      const items: Incoming[] = [],
        closed: string[] = [];
      for (const id of [...candidates.keys()].sort()) {
        if (after && id <= after) continue;
        const c = required(candidates.get(id));
        let item: Incoming;
        try {
          item = await s.read(id, c, r.open.includes(id) ? since : 0);
        } catch (e) {
          if (e instanceof Failure && e.code === "not_found") continue;
          throw e;
        }
        const last = required(item.messages.at(-1));
        if (last.mine && r.open.includes(id)) closed.push(id);
        if (
          last.at >= since &&
          (dm(c) ||
            r.feed === "all" ||
            item.kind === "mention" ||
            item.messages.some((m) => m.mine) ||
            r.open.includes(id))
        )
          items.push(item);
        else if (r.every && last.at >= since) items.push({ ...item, aside: true });
        if (items.length === 50)
          return {
            items,
            closed,
            cursor: [previous ?? r.since + 300000, until, id].join("|"),
            more: true,
            wait: null
          };
      }
      return { items, closed, cursor: String(until), more: false, wait: null };
    },
    async search(a, q, limit) {
      const s = session(a),
        hits = [];
      try {
        for (const m of await s.api.search(q, limit)) {
          const c = required(m.channel),
            body = await s.body(m);
          hits.push({
            id: idFor(c, m),
            title: title(body),
            excerpt: body.slice(0, 200),
            from: (await s.person(m.user ?? "Slack")).name,
            at: at(m),
            url: s.url(c.id, m.ts)
          });
        }
      } catch (e) {
        if (e instanceof NoSearch) fail("auth_expired");
        throw e;
      }
      return hits;
    },
    read: (a, id) => session(a).read(id),
    async lookup(a, out) {
      const s = session(a),
        { channel, thread_ts } = await s.target(out);
      return (
        (await s.sent(channel, thread_ts)).find(
          (m) => m.metadata?.event_type === "octree_send" && m.metadata.event_payload?.key === out.key
        )?.ts ?? null
      );
    },
    async send(a, out) {
      const s = session(a),
        { channel, thread_ts } = await s.target(out);
      if (out.files.length && out.shared?.state !== "shared") {
        // 前の番で、共有の途中で切れた。届いていれば、もう一度は共有しない
        const again = out.shared?.state === "sharing";
        const arrived = again && (await s.shared(out, channel, thread_ts));
        if (again) out.shared?.done(arrived);
        if (!arrived)
          await s.api.upload(out.files, channel, thread_ts, () => {
            // 時間切れのあとに残った前の担当と、二重に共有しない
            if (out.shared && !out.shared.claim()) fail("not_connected");
          });
        if (!arrived) out.shared?.done(true);
      }
      const text = out.body.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
      const { ts } = await s.api.call<{ ts: string }>(
        "chat.postMessage",
        {},
        {
          channel,
          thread_ts,
          text: text || "📎",
          mrkdwn: false,
          parse: "none",
          link_names: false,
          metadata: { event_type: "octree_send", event_payload: { key: out.key } }
        }
      );
      return ts || fail("not_connected");
    },
    async close(a) {
      if (a) cache.delete(a.account);
      else cache.clear();
      await Promise.resolve();
    }
  };
}
