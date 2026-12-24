import type { FetchMessageObject, SearchObject } from "imapflow";
import { fail } from "../../ops/context";
import type { FetchRequest, Scope, Incoming } from "../types";
import { conversation } from "./message";
import { timed, type Client } from "./transport";

const inbox = "INBOX";
const uid = { uid: true };
const metadata = {
  uid: true,
  threadId: true,
  emailId: true,
  labels: true,
  flags: true,
  internalDate: true,
  size: true,
  envelope: true
};
type Row = FetchMessageObject & { path: string };
type Cursor = Record<string, { validity: string; last: number; since?: number }>;
const date = (row: FetchMessageObject) => new Date(row.internalDate ?? 0).getTime();
export async function folders(client: Client) {
  const list = await timed(client.list());
  const find = (use: string) => list.find((m) => m.specialUse === use && !m.flags.has("\\Noselect"))?.path;
  const all = find("\\All"),
    sent = find("\\Sent");
  const paths = all ? [all] : sent ? [inbox, sent] : [inbox];
  const scopes: Scope[] = [{ id: inbox, name: "Inbox", selected: true }];
  for (const m of list) {
    if (
      m.path.toUpperCase() === inbox ||
      (m.specialUse && m.specialUseSource !== "name") ||
      /^\[(?:Gmail|Google Mail)\](?:\/|$)/i.test(m.path) ||
      m.flags.has("\\Noselect")
    )
      continue;
    scopes.push({ id: m.path, name: m.path, selected: false });
  }
  return { paths, scopes, sent };
}

export async function search(client: Client, query: SearchObject) {
  const found = await timed(client.search(query, { ...uid, strict: true }));
  if (!found) fail("not_connected");
  return found.sort((a, b) => a - b);
}
function scopeOf(rows: Row[], scopes: string[]) {
  return scopes.find((scope) => rows.some((r) => r.labels?.has(scope === inbox ? "\\Inbox" : scope))) ?? null;
}
function thread(row: FetchMessageObject) {
  return row.threadId ?? fail("not_connected");
}

export async function mailbox(client: Client, email: string) {
  const { paths, scopes, sent } = await folders(client);
  const select = (path: string) => timed(client.mailboxOpen(path, { readOnly: true }));
  const fetchRows = async (path: string, ids: number[]) => {
    const rows = ids.length ? await timed(client.fetchAll(ids, metadata, uid)) : [];
    return rows
      .filter((row) => !row.flags?.has("\\Draft") && !row.labels?.has("\\Draft"))
      .map((row) => {
        const labels = new Set(row.labels);
        if (path === sent) labels.add("\\Sent");
        if (path === inbox) labels.add("\\Inbox");
        return { ...row, path, labels };
      });
  };
  // 同じ会話を二つのフォルダで見つけたら、ラベルを合わせる
  async function threads(ids: string[]) {
    const groups = new Map<string, Map<string, Row>>();
    if (ids.some((id) => !/^\d{1,20}$/.test(id))) fail("invalid_request");
    for (const path of paths) {
      if (!ids.length) break;
      await select(path);
      for (let i = 0; i < ids.length; i += 50) {
        const or = ids.slice(i, i + 50).map((threadId) => ({ threadId }));
        const matches = await search(client, { or });
        for (const row of await fetchRows(path, matches)) {
          const id = thread(row);
          const group = groups.get(id) ?? new Map<string, Row>();
          const key = row.emailId ?? path + ":" + row.uid;
          const prior = group.get(key);
          if (prior) for (const label of row.labels) prior.labels?.add(label);
          else group.set(key, row);
          groups.set(id, group);
        }
      }
    }
    return new Map(
      [...groups].map(([id, group]) => [
        id,
        [...group.values()].sort((a, b) => date(a) - date(b) || a.uid - b.uid)
      ])
    );
  }
  async function load(groups: Map<string, Row[]>, selected: string[], filter: boolean, every = false) {
    const wanted = [...groups]
      .map(([id, rows]) => ({ id, scope: scopeOf(rows, selected), rows: rows.slice(-30) }))
      .filter((g) => !filter || g.scope);
    const categories = new Set<string>();
    for (const path of paths) {
      const rows = wanted.flatMap((g) => g.rows.filter((row) => row.path === path));
      if (!rows.length) continue;
      await select(path);
      const byUid = new Map(rows.map((r) => [r.uid, r]));
      for (let i = 0; i < rows.length; i += 30) {
        const ids = rows.slice(i, i + 30).map((r) => r.uid);
        const matched = await search(client, {
          uid: ids.join(","),
          gmailraw: "{category:promotions category:social category:forums}"
        });
        for (const n of matched) {
          const row = byUid.get(n);
          if (row) categories.add(thread(row));
        }
        // imapflow の source は BODY.PEEK[] で取得する。大きなものは分けて受け取る
        for (let part = ids.splice(0); part.length;) {
          let bytes = 0;
          const size = (n: number) => byUid.get(n)?.size ?? 0;
          const count = part.findIndex((n, i) => i > 0 && (bytes += size(n)) + size(part[0]!) > 4_000_000);
          const now = part.slice(0, count < 0 ? part.length : count);
          part = part.slice(now.length);
          const total = now.reduce((sum, n) => sum + size(n), 0);
          for (const row of await timed(client.fetchAll(now, { source: true, uid: true }, uid), total)) {
            const item = byUid.get(row.uid);
            if (item) item.source = row.source;
          }
        }
      }
    }
    const items: Incoming[] = [];
    for (const g of wanted) {
      const category = categories.has(g.id);
      const item = await conversation(email, g.id, g.scope, g.rows, category);
      if (every && category) item.aside = true;
      items.push(item);
    }
    return items;
  }
  const allScopes = scopes.map((s) => s.id);
  return {
    async fetch(request: FetchRequest) {
      const selected = request.scopes ?? allScopes;
      const cursor: Cursor = request.cursor ? (JSON.parse(request.cursor) as Cursor) : {};
      const ids = new Set<string>();
      let more = false;
      for (const path of paths) {
        const box = await select(path);
        const validity = String(box.uidValidity);
        const prev = cursor[path];
        const mark = prev?.validity === validity ? prev : { validity, last: 0, since: request.since };
        cursor[path] = mark;
        // 「最後:*」は最後より小さい UID も返し得るため、上限を固定する
        const end = box.uidNext - 1;
        const matches =
          mark.last < end
            ? await search(client, {
                uid: mark.last + 1 + ":" + end,
                ...(mark.since === undefined ? {} : { gmailraw: "after:" + Math.floor(mark.since / 1000) })
              })
            : [];
        for (let i = 0; i < matches.length; i += 50) {
          if (ids.size >= 50) {
            more = true;
            break;
          }
          const batch = matches.slice(i, i + 50);
          const rows = await fetchRows(path, batch);
          for (const row of rows.sort((a, b) => a.uid - b.uid)) {
            if (mark.since !== undefined && date(row) <= mark.since) continue;
            if (ids.size === 50 && !ids.has(thread(row))) {
              more = true;
              break;
            }
            ids.add(thread(row));
            mark.last = row.uid;
          }
          if (more) break;
          mark.last = batch.at(-1)!;
        }
        if (more) break;
        mark.last = end;
        delete mark.since;
      }
      const groups = await threads([...new Set([...ids, ...request.open])]);
      const items = await load(
        new Map([...groups].filter(([id]) => ids.has(id))),
        selected,
        true,
        request.every
      );
      const closed = request.open.filter((id) => {
        const rows = groups.get(id) ?? [];
        const last = rows.at(-1);
        return (
          !scopeOf(rows, selected) ||
          !!last?.labels?.has("\\Sent") ||
          last?.envelope?.from?.[0]?.address?.toLowerCase() === email.toLowerCase()
        );
      });
      return { items, cursor: JSON.stringify(cursor), more, closed, wait: null };
    },
    async read(id: string) {
      const items = await load(await threads([id]), allScopes, false);
      return items[0] ?? fail("not_found");
    },
    async hits(query: string, limit: number) {
      if (limit <= 0) return [];
      const matches: Row[] = [];
      for (const path of paths) {
        await select(path);
        const ids = await search(client, { gmailraw: query });
        for (let end = ids.length; end > 0; end -= 50) {
          const rows = await fetchRows(path, ids.slice(Math.max(0, end - 50), end));
          matches.push(...rows);
          if (new Set(matches.filter((r) => r.path === path).map(thread)).size >= limit) break;
        }
      }
      const latest = new Map<string, Row[]>();
      for (const row of matches.sort((a, b) => date(b) - date(a))) {
        if (!latest.has(thread(row))) latest.set(thread(row), [row]);
        if (latest.size >= limit) break;
      }
      return (await load(latest, allScopes, false)).map(({ id, title, url, messages }) => {
        const m = messages[0]!;
        return { id, title, url, at: m.at, from: m.from.name, excerpt: m.body.slice(0, 200) };
      });
    }
  };
}
