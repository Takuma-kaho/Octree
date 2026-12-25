import { X_LOGIN_PORT } from "@shared/model/connect";
import type { Screen } from "..";
import { fail, Failure } from "../../ops/context";
import type { Connector, FetchRequest, Incoming, Outgoing } from "../types";
import { xApi, type Api, type Page, type Post, type User } from "./api";

const fields = {
  "tweet.fields":
    "author_id,conversation_id,created_at,entities,in_reply_to_user_id,referenced_tweets,note_tweet"
};
const refs = (p: Post) => p.referenced_tweets ?? p.referenced_posts ?? [];
const parent = (p: Post) => refs(p).find((r) => r.type === "replied_to")?.id;
// 何についての文か。返信先か、引用したもの
const about = (p: Post) => parent(p) ?? refs(p).find((r) => r.type === "quoted")?.id;
const thread = (p: Post) => p.conversation_id + ":" + p.author_id;
const newer = (a: string, b: string) => BigInt(a) > BigInt(b);
const withoutHandles = (s: string) => s.trim().replace(/^(?:@\w+\s*)+/, "");
const comparable = (s: string) =>
  withoutHandles(s)
    .replace(/https?:\/\/\S+/gi, "")
    .trim();
const escapes: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'"
};
function body(post: Post) {
  const note = post.note_tweet ?? post.note_post;
  const urls = new Map(
    (note?.entities?.urls ?? post.entities?.urls ?? []).map((u) => [u.url, u.expanded_url])
  );
  return (note?.text ?? post.text).replace(
    /https?:\/\/t\.co\/\w+|&(?:amp|lt|gt|quot|#39|apos);/g,
    (s) => urls.get(s) ?? escapes[s] ?? s
  );
}

// 一部だけ読めなかったときは、読めたものを使う（1件のために、ずっと止まらないように）
function rows<T>(page: Page<T>) {
  if (Array.isArray(page.data)) return page.data;
  const missing = page.errors?.every((e) =>
    /\/(resource-not-found|not-authorized-for-resource)$/.test(e.type ?? "")
  );
  if (missing ?? page.meta?.result_count === 0) return [];
  fail("not_connected");
}
async function timeline(api: Api, route: "mentions" | "tweets", params: Record<string, string>, limit = 100) {
  const posts = new Map<string, Post>();
  const seen = new Set<string>();
  let token = "";
  do {
    const page: Page<Post> = await api.call("users/" + api.user + "/" + route, {
      ...fields,
      ...params,
      max_results: String(Math.max(5, limit - posts.size)),
      ...(token ? { pagination_token: token } : {})
    });
    for (const p of rows(page)) {
      if (
        !/^\d+$/.test(p.id) ||
        !p.author_id ||
        !p.conversation_id ||
        !Number.isFinite(Date.parse(p.created_at)) ||
        typeof p.text !== "string"
      )
        fail("not_connected");
      if (!params.since_id || newer(p.id, params.since_id)) posts.set(p.id, p);
      if (posts.size === limit) break;
    }
    token = page.meta?.next_token ?? "";
    if (token && seen.has(token)) fail("not_connected");
    seen.add(token);
  } while (token && posts.size < limit);
  return [...posts.values()].sort((a, b) => (newer(a.id, b.id) ? -1 : 1));
}
const mine = (api: Api, limit = 100, since?: string) =>
  timeline(api, "tweets", { exclude: "retweets", ...(since ? { since_id: since } : {}) }, limit);
// 探すときは、1件ごとに料金がかかるので少なめに
const recent = (api: Api) => timeline(api, "mentions", {}, 50);
const mentions = (api: Api, posts: Post[]) =>
  posts.filter((p) => p.author_id !== api.user && !refs(p).some((r) => r.type === "retweeted"));
async function byId(api: Api, ids: string[], pending = false) {
  if (!ids.length) return [];
  const page = await api.call<Page<Post>>("tweets", { ...fields, ids: ids.join(",") });
  const posts = rows(page);
  if (posts.some((p) => !p.id || typeof p.text !== "string")) fail("not_connected");
  if (pending) {
    // 削除などが明示されたものだけ飛ばし、応答の欠落なら再試行する。
    const found = new Set(posts.map((p) => p.id));
    for (const e of page.errors ?? []) found.add(e.resource_id ?? e.value ?? "");
    if (ids.some((id) => !found.has(id))) fail("not_connected");
  }
  return posts;
}

async function incoming(api: Api, posts: Post[], sources: Map<string, Post> | null) {
  const names = api.session.names;
  const authors = [...new Set(posts.map((p) => p.author_id))];
  const unknown = authors.filter((id) => !names.has(id));
  if (unknown.length) {
    const users = rows(await api.call<Page<User>>("users", { ids: unknown.join(",") }));
    for (const u of users) names.set(u.id, { id: u.id, name: u.name, username: u.username });
  }

  const ids = new Set<string>();
  for (const p of posts) {
    const id = about(p);
    if (sources && id && !sources.has(id)) ids.add(id);
  }
  for (const p of await byId(api, [...ids])) sources?.set(p.id, p);
  const items: Incoming[] = [];
  for (const [id, group] of Map.groupBy(posts, thread)) {
    const latest = group[0]!;
    const u = names.get(latest.author_id);
    const from = { name: u?.name || "X", address: u ? "@" + u.username : "" };
    const messages = group.reverse().map((p) => {
      const source = sources?.get(about(p) ?? "");
      const ownReply = source?.author_id === api.user && source.in_reply_to_user_id === p.author_id;
      return {
        id: p.id,
        from,
        mine: false,
        body: body(p),
        at: Date.parse(p.created_at),
        files: [],
        quote: source && !ownReply ? body(source) : null
      };
    });
    const line = withoutHandles(messages[0]!.body).split(/\r?\n/)[0] || from.name;
    items.push({
      id,
      scope: null,
      kind: "mention",
      automatic: false,
      change: null,
      messages,
      title: [...line].slice(0, 80).join(""),
      url: "https://x.com/" + (u?.username ?? "i") + "/status/" + latest.id,
      reply: { to: [from], cc: [], meta: { post: latest.id } }
    });
  }
  for (const id of authors.reverse()) {
    const u = names.get(id);
    if (u) {
      names.delete(id);
      names.set(id, u);
    }
  }
  while (names.size > 300) names.delete(names.keys().next().value!);
  return items;
}

interface Cursor {
  since?: string;
  start?: number;
  names?: User[];
  latest?: [string, string][];
  pending?: string[];
}
// 段階6の計画4章。続きは同じ起動中なら読み直さず、再起動後は残したIDだけ引く。
const pending = new WeakMap<Api["session"], { cursor: string; items: Incoming[] }>();
async function sync(api: Api, r: FetchRequest) {
  const c: Cursor = r.cursor ? (JSON.parse(r.cursor) as Cursor) : { start: r.since };
  const names = api.session.names;
  if (!names.size) for (const u of c.names ?? []) names.set(u.id, u);
  const open = new Set(r.open);
  const latest = new Map(c.latest?.filter(([id]) => open.has(id)));
  const saved = pending.get(api.session);
  let items: Incoming[];
  if (c.pending && saved && saved.cursor === r.cursor) items = saved.items;
  else {
    const posts = c.pending
      ? await byId(api, c.pending, true)
      : await timeline(
          api,
          "mentions",
          c.since ? { since_id: c.since } : { start_time: new Date(c.start ?? r.since).toISOString() }
        );
    if (c.pending) {
      posts.sort((a, b) => (newer(a.id, b.id) ? -1 : 1));
    } else if (posts.length) c.since = posts[0]!.id;
    items = await incoming(api, mentions(api, posts), new Map(posts.map((p) => [p.id, p])));
  }
  const page = items.slice(0, 50),
    rest = items.slice(50);
  for (const item of page) latest.set(item.id, item.messages.at(-1)!.id);
  const closed = new Set<string>();
  if (!rest.length && open.size) {
    // 返信は、返す相手の投稿より新しい。いちばん古いものより前は読まない
    const ids = r.open.map((id) => latest.get(id));
    const oldest = ids.every((id) => id !== undefined)
      ? ids.reduce((a, b) => (newer(a, b) ? b : a))
      : undefined;
    for (const p of await mine(api, 100, oldest)) {
      const target = parent(p);
      if (!target || !p.in_reply_to_user_id) continue;
      const id = p.conversation_id + ":" + p.in_reply_to_user_id;
      const last = latest.get(id);
      if (open.has(id) && (!last || !newer(last, target))) closed.add(id);
    }
  }
  for (const id of closed) latest.delete(id);
  const cursor = JSON.stringify({
    since: c.since,
    start: c.since ? undefined : c.start,
    names: [...names.values()].slice(-300),
    latest: [...latest],
    pending: rest.length ? rest.flatMap((i) => i.messages.map((m) => m.id)) : undefined
  } satisfies Cursor);
  if (rest.length) pending.set(api.session, { cursor, items: rest });
  else pending.delete(api.session);
  return { items: page, cursor, more: !!rest.length, closed: [...closed], pace: 900000, wait: null };
}
function target(out: Outgoing) {
  const id = out.meta.post;
  if (
    !id ||
    !/^\d{1,19}$/.test(id) ||
    !out.body.trim() ||
    out.files.length ||
    !["comment", "send_reply"].includes(out.kind)
  )
    fail("send_failed");
  return id;
}

export function x(
  screen: Screen,
  base = "https://api.x.com",
  clock = Date.now,
  port = X_LOGIN_PORT
): Connector {
  const { connect, cancel, close, forAccount } = xApi(screen, base, clock, port);
  return {
    connect,
    cancel,
    close,
    scopes: () => Promise.resolve([]),
    // クレジットが切れたら、気づけるように「つなぎ直しが必要」にする。つなぎ直すときに、理由が出る
    fetch: (a, r) =>
      sync(forAccount(a), r).catch((e: unknown) => {
        if (e instanceof Failure && e.code === "usage_exhausted") fail("auth_expired");
        throw e;
      }),
    async read(a, id) {
      const api = forAccount(a);
      const found = await recent(api);
      const posts = mentions(api, found).filter((p) => thread(p) === id);
      return (await incoming(api, posts, new Map(found.map((p) => [p.id, p]))))[0] ?? fail("not_found");
    },
    async search(a, query, limit) {
      const api = forAccount(a);
      const posts = mentions(api, await recent(api)).filter((p) =>
        body(p).toLowerCase().includes(query.toLowerCase())
      );
      const groups = [...Map.groupBy(posts, thread).values()].slice(0, limit);
      const items = await incoming(api, groups.flat(), null);
      return items.map(({ id, title, url, messages }) => {
        const last = messages.at(-1)!;
        return { id, title, url, from: last.from.name, excerpt: last.body.slice(0, 200), at: last.at };
      });
    },
    async lookup(a, out) {
      const id = target(out);
      const posts = await mine(forAccount(a), 10);
      return posts.find((p) => parent(p) === id && comparable(body(p)) === comparable(out.body))?.id ?? null;
    },
    async send(a, out) {
      const id = target(out);
      const { data } = await forAccount(a).call<{ data?: { id: string } }>(
        "tweets",
        {},
        { text: out.body, reply: { in_reply_to_tweet_id: id } }
      );
      return data?.id || fail("not_connected");
    }
  };
}
