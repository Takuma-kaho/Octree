import { fail, Failure } from "../../ops/context";
import type {
  Account,
  Connector,
  Credential,
  Fetched,
  FetchRequest,
  Incoming,
  IncomingMessage,
  Outgoing
} from "../types";
import {
  Budget,
  compact,
  content,
  notionApi,
  plain,
  same,
  type Api,
  type Block,
  type Comment,
  type Page,
  type Rich
} from "./api";

const pace = 900000;
const minute = 60000;
const uuid = /^[\da-f]{8}-?[\da-f]{4}-?[\da-f]{4}-?[\da-f]{4}-?[\da-f]{12}$/i;
const title = (page: Page) =>
  plain(Object.values(page.properties).find((p) => p.type === "title")?.title ?? []) || "Notion";
const url = (page: Page) =>
  URL.canParse(page.url) && new URL(page.url).protocol === "https:" ? page.url : null;
const mine = (a: Credential, id: string) => same(id, a.user!) || same(id, a.bot!);
const mentions = (a: Credential, parts: Rich[]) =>
  parts.some((p) => p.mention?.type === "user" && p.mention.user && same(p.mention.user.id, a.user!));
const quote = (block?: Block) =>
  block
    ? Array.from(plain(content(block)))
        .slice(0, 500)
        .join("") || null
    : null;
const edited = (row: Block | Page) => Date.parse(row.last_edited_time);
const created = (row: Comment) => Date.parse(row.created_time);
const parent = (row: Comment) => row.parent.block_id ?? row.parent.page_id ?? fail("not_connected");
const key = (id: string) => id.split(":")[0] + ":" + compact(id.split(":")[1] ?? "");
type Location = { page: string; block?: string };
type Locations = Map<string, Location>;
interface Stamp {
  id: string;
  edited: number;
  read: number;
}
interface Cursor {
  since: number;
  pages: Stamp[];
  initial?: number;
  next?: string;
  until?: number;
}

function reader(api: Api, a: Credential) {
  const names = new Map<string, string>();
  async function person(id: string, display?: string) {
    let name = display || names.get(id);
    if (!name) {
      try {
        name = (await api.user(id)).name || "Notion";
      } catch (e) {
        if (!(e instanceof Failure) || !["not_found", "not_connected"].includes(e.code)) throw e;
        name = "Notion";
      }
      names.set(id, name);
    }
    return { name, address: "" };
  }
  function incoming(
    page: Page,
    id: string,
    messages: IncomingMessage[],
    kind: Incoming["kind"],
    meta: Record<string, string> | null
  ): Incoming {
    return {
      id,
      title: title(page),
      url: url(page),
      kind,
      scope: null,
      automatic: false,
      change: null,
      messages,
      reply: meta
        ? { to: [messages.findLast((m) => !m.mine)?.from ?? { name: "Notion", address: "" }], cc: [], meta }
        : null
    };
  }
  async function message(
    row: Block | Page,
    id: string,
    body: string,
    source?: Block
  ): Promise<IncomingMessage> {
    const author = row.last_edited_by.id;
    return {
      id,
      body,
      quote: quote(source),
      at: edited(row),
      mine: mine(a, author),
      from: await person(author),
      files: []
    };
  }
  async function comment(row: Comment, source?: Block): Promise<IncomingMessage> {
    const author = row.created_by.id;
    return {
      id: row.id,
      body: plain(row.rich_text),
      quote: quote(source),
      at: created(row),
      mine: mine(a, author),
      from: await person(author, row.display_name?.resolved_name),
      files: []
    };
  }
  async function discussion(page: Page, rows: Comment[], source?: Block, kind: Incoming["kind"] = "message") {
    const first = rows[0] ?? fail("not_found");
    const messages = [];
    for (const row of rows) messages.push(await comment(row, source));
    return incoming(page, "discussion:" + first.discussion_id, messages, kind, {
      discussion: first.discussion_id,
      parent: parent(first),
      page: page.id
    });
  }
  async function block(page: Page, row: Block, previous?: Block, comments: Comment[] = []) {
    const id = "block:" + row.id;
    const messages = [await message(row, id, plain(content(row)), previous)];
    for (const c of comments) messages.push(await comment(c, row));
    return incoming(page, id, messages, "mention", { block: row.id, page: page.id });
  }
  async function page(row: Page) {
    const id = "page:" + row.id;
    return incoming(row, id, [await message(row, id, await api.markdown(row.id))], "message", null);
  }
  return { discussion, block, page };
}
async function tree(api: Api, page: string) {
  const queue = [page],
    blocks = new Map<string, { row: Block; previous?: Block }>();
  let left = 10;
  for (const id of queue) {
    let previous: Block | undefined;
    for await (const rows of api.children(id)) {
      for (const row of rows) {
        if (row.in_trash) continue;
        blocks.set(compact(row.id), { row, previous });
        if (row.has_children && !["child_page", "child_database"].includes(row.type)) queue.push(row.id);
        previous = row;
      }
      if (!--left) return blocks;
    }
  }
  return blocks;
}
function discussions(rows: Comment[]) {
  const unique = new Map(rows.map((row) => [compact(row.id), row]));
  return Map.groupBy(
    [...unique.values()].sort((x, y) => created(x) - created(y)),
    (row) => compact(row.discussion_id)
  );
}
function inline(markdown: string) {
  return [...markdown.matchAll(/<span\b[^>]*discussion-urls="[^"]*"[^>]*>([\s\S]*?)<\/span>/g)].map((m) =>
    m[1]!.replace(/<[^>]*>/g, "").trim()
  );
}
function inlineTargets(markdown: string, blocks: Map<string, { row: Block }>) {
  const spans = inline(markdown);
  const targets = new Set<string>();
  // Markdown にブロック ID はない。引用文を特定できなければ候補を絞らない。
  if (markdown.includes("discussion-urls")) {
    for (const span of spans.length ? spans : [""]) {
      const matches = [...blocks.values()].filter(({ row }) => plain(content(row)).includes(span));
      for (const { row } of matches.length ? matches : blocks.values()) targets.add(compact(row.id));
    }
  }
  return targets;
}
function missing(e: unknown) {
  return e instanceof Failure && e.code === "not_found";
}
async function activeBlock(api: Api, id: string) {
  const row = await api.block(id);
  if (row.in_trash) fail("not_found");
  return row;
}
async function pageFor(api: Api, row: Block) {
  while (row.parent.block_id) row = await activeBlock(api, row.parent.block_id);
  return api.page(row.parent.page_id ?? fail("not_found"));
}

function collector(api: Api, a: Credential, locations: Locations, open: Map<string, string>) {
  const read = reader(api, a);
  async function scan(page: Page, since: number, body: boolean, first: boolean) {
    const items: Incoming[] = [],
      closed: string[] = [],
      gone: string[] = [];
    const markdown = await api.markdown(page.id);
    const hasMention = body && compact(markdown).includes("user://" + compact(a.user!));

    const blocks =
      hasMention || markdown.includes("discussion-urls")
        ? await tree(api, page.id)
        : new Map<string, { row: Block; previous?: Block }>();
    const rows = await api.comments(page.id);
    const targets = inlineTargets(markdown, blocks);
    if (hasMention)
      for (const { row, previous } of blocks.values()) {
        if (edited(row) <= since || mine(a, row.last_edited_by.id) || !mentions(a, content(row))) continue;
        items.push(await read.block(page, row, previous));
      }
    const known = [...open].filter(([id]) => same(locations.get(id)?.page ?? "", page.id));
    for (const [id] of known) {
      const block = locations.get(id)?.block;
      if (block) targets.add(compact(block));
    }
    for (const c of rows) if (c.parent.block_id) targets.add(compact(c.parent.block_id));
    const missingBlocks = new Set<string>();
    for (const id of targets) {
      try {
        if (!blocks.has(id)) blocks.set(id, { row: await activeBlock(api, id) });
        rows.push(...(await api.comments(id)));
      } catch (e) {
        if (!missing(e)) throw e;
        missingBlocks.add(id);
      }
    }
    const groups = discussions(rows);
    for (const [discussion, list] of groups) {
      const id = "discussion:" + discussion,
        remote = open.get(id);
      const last = list.at(-1)!;
      const block = last.parent.block_id;
      if (block && missingBlocks.has(compact(block))) continue;
      if (remote) locations.set(id, { page: page.id, block });
      const own = mine(a, last.created_by.id);
      const mention = list.some(
        (c) => !mine(a, c.created_by.id) && mentions(a, c.rich_text) && Date.parse(c.last_edited_time) > since
      );
      const involved = list.some((c) => mine(a, c.created_by.id) || mentions(a, c.rich_text));
      if (!remote && (!involved || own || (first && !mention))) continue;
      if (remote && own) closed.push(remote);
      if (!own && !mention && created(last) <= since) continue;

      const item = await read.discussion(
        page,
        list,
        block ? blocks.get(compact(block))?.row : undefined,
        mention ? "mention" : "message"
      );
      if (remote) item.id = remote;
      items.push(item);
    }
    for (const [id, remote] of known) {
      const block = locations.get(id)?.block;
      if (block && missingBlocks.has(compact(block))) gone.push(remote);
      else if (id.startsWith("discussion:")) {
        if (!groups.has(id.slice(11))) closed.push(remote);
      } else if (block) {
        const row = blocks.get(compact(block))!.row;
        const last = rows
          .filter((c) => same(parent(c), block))
          .sort((x, y) => created(x) - created(y))
          .at(-1);
        if (last && created(last) >= edited(row) && mine(a, last.created_by.id)) closed.push(remote);
      }
    }
    return { items, closed, gone };
  }
  return scan;
}

interface State {
  locations: Locations;
  delivered: Map<string, number>;
  partial?: { id: string; started: number; cache: Map<string, unknown> };
}
function remember(state: State, item: Incoming) {
  const meta = item.reply!.meta;
  state.locations.set(key(item.id), {
    page: meta.page!,
    block: meta.block ?? (meta.parent && !same(meta.parent, meta.page!) ? meta.parent : undefined)
  });
}
async function sync(api: Api, a: Credential, state: State, r: FetchRequest, now: number): Promise<Fetched> {
  const cursor: Cursor = r.cursor
    ? (JSON.parse(r.cursor) as Cursor)
    : { since: r.since, pages: [], initial: now };
  if (!r.cursor) {
    state.delivered.clear();
    state.partial = undefined;
  }
  const stamps = new Map(cursor.pages.map((p) => [compact(p.id), p]));
  const open = new Map(r.open.map((id) => [key(id), id]));
  const pages = new Map<string, Page>();
  const items: Incoming[] = [],
    closed: string[] = [],
    gone: string[] = [];
  const delivered = new Map(state.delivered);
  const scan = collector(api, a, state.locations, open);
  const unknown = [...open.keys()].filter((id) => !state.locations.has(id));
  let complete = true;
  const until = cursor.until ?? now;
  let next: string | undefined;
  try {
    for await (const batch of api.search()) {
      for (const page of batch) {
        if (pages.size >= 20 && edited(page) < cursor.since - minute) break;
        if (!page.in_trash) pages.set(compact(page.id), page);
      }
      if (pages.size >= 20 && batch.length && edited(batch.at(-1)!) < cursor.since - minute) break;
    }
    for (const id of unknown) {
      if (!id.startsWith("block:")) continue;
      try {
        const block = await activeBlock(api, id.slice(6));
        const page = await pageFor(api, block);
        state.locations.set(id, { page: page.id, block: block.id });
        pages.set(compact(page.id), page);
      } catch (e) {
        if (!missing(e)) throw e;
        gone.push(open.get(id)!);
      }
    }
    const needed = new Set<string>();
    for (const id of open.keys()) {
      const loc = state.locations.get(id);
      if (loc) needed.add(compact(loc.page));
    }
    if (unknown.some((id) => id.startsWith("discussion:"))) for (const id of stamps.keys()) needed.add(id);
    if (state.partial) needed.add(state.partial.id);
    const recent = new Set([...pages.keys()].slice(0, 20));
    // 未読の先頭はページ ID で控え、検索の一時的なカーソルは保存しない。
    const ids = [...new Set([...pages.keys(), ...needed])];
    const start = cursor.next ? ids.indexOf(cursor.next) : -1;
    if (start >= 0) ids.splice(0, start);
    if (state.partial && ids.includes(state.partial.id)) {
      ids.splice(ids.indexOf(state.partial.id), 1);
      ids.unshift(state.partial.id);
    }
    let count = 0;
    for (const id of ids) {
      const stamp = stamps.get(id);
      let page = pages.get(id);
      const changed = !stamp || !page || edited(page) > stamp.edited || edited(page) >= stamp.read - minute;
      if (stamp && now - stamp.read < pace) {
        if (changed && !recent.has(id)) complete = false;
        continue;
      }
      if (!changed && !recent.has(id) && !needed.has(id)) continue;
      next = id;
      if (count++ >= 100 || items.length >= 50) {
        complete = false;
        break;
      }
      const partial: NonNullable<State["partial"]> =
        state.partial?.id === id ? state.partial : { id, started: now, cache: new Map() };
      try {
        page ??= await api.page(id);
        if (page.in_trash) fail("not_found");
        // 分の途中で読んだ後、同じ分に書かれたものも拾う。初回は since を厳守する。
        const since = stamp ? Math.floor(stamp.read / minute) * minute - 1 : cursor.since;
        api.resume(partial.cache);
        const result = await scan(page, since, changed, !stamp && cursor.initial !== undefined);
        let overflow = false;
        for (const item of result.items) {
          const last = item.messages.at(-1)!;
          const event = key(item.id) + ":" + compact(last.id);
          if (delivered.get(event) === last.at) continue;
          if (items.length === 50) {
            overflow = true;
            break;
          }
          remember(state, item);
          delivered.set(event, last.at);
          items.push(item);
        }
        if (overflow) {
          state.partial = partial;
          complete = false;
          break;
        }
        state.partial = undefined;
        closed.push(...result.closed);
        gone.push(...result.gone);
        stamps.set(id, { id: page.id, edited: edited(page), read: partial.started });
      } catch (e) {
        if (e instanceof Budget && page) state.partial = partial;
        else state.partial = undefined;
        if (!missing(e)) throw e;
        for (const [remote, original] of open)
          if (same(state.locations.get(remote)?.page ?? "", id)) gone.push(original);
        stamps.delete(id);
      } finally {
        api.resume();
      }
      next = undefined;
    }
  } catch (e) {
    if (!(e instanceof Budget)) throw e;
    complete = false;
  }
  if (complete) {
    cursor.since = until;
    delete cursor.next;
    delete cursor.until;
    delete cursor.initial;
    for (const [id, time] of delivered) if (time < until - minute) delivered.delete(id);
  }
  if (!complete) {
    cursor.next = next;
    cursor.until = until;
  }
  state.delivered = delivered;
  cursor.pages = [...stamps.values()].sort((x, y) => y.read - x.read || y.edited - x.edited).slice(0, 200);
  for (const [id, loc] of state.locations)
    if (
      !open.has(id) &&
      compact(loc.page) !== state.partial?.id &&
      !cursor.pages.some((p) => same(p.id, loc.page))
    )
      state.locations.delete(id);
  return { items, closed, gone, pace, wait: null, more: false, cursor: JSON.stringify(cursor) };
}
// 再起動直後は親 ID がまだないため、最近のページから探す。
async function findDiscussion(api: Api, a: Credential, ref: string) {
  const read = reader(api, a);
  let count = 0;
  for await (const batch of api.search(undefined, 20)) {
    for (const page of batch) {
      if (count++ === 20) fail("not_found");
      const rows = await api.comments(page.id);
      const markdown = await api.markdown(page.id);
      if (markdown.includes("discussion-urls")) {
        const blocks = await tree(api, page.id);
        for (const id of inlineTargets(markdown, blocks)) rows.push(...(await api.comments(id)));
      }
      const list = discussions(rows).get(compact(ref));
      if (!list) continue;
      const block = list[0]!.parent.block_id;
      return read.discussion(page, list, block ? await activeBlock(api, block) : undefined);
    }
  }
  fail("not_found");
}
function target(out: Outgoing) {
  const { discussion, block } = out.meta;
  if (discussion && uuid.test(discussion) && !block) return { discussion_id: discussion };
  if (block && uuid.test(block) && !discussion) return { parent: { block_id: block } };
  fail("send_failed");
}
export function notion(base = "https://api.notion.com", clock = Date.now): Connector {
  const sessions = new Map<string, State>();
  function session(a: Account) {
    const id = a.credential.bot!;
    let state = sessions.get(id);
    if (!state) {
      state = { locations: new Map(), delivered: new Map() };
      sessions.set(id, state);
    }
    return state;
  }
  const apiFor = (a: Account, limit?: number) => notionApi(base, a.credential.token!, clock, limit);
  return {
    async connect(fields) {
      const token = fields.token?.trim();
      if (!token || /\s/.test(token)) fail("auth_expired");
      const self = await notionApi(base, token, clock).self();
      const owner = self.bot?.owner;
      if (self.type !== "bot" || !self.id || owner?.type !== "user" || !owner.user?.id) fail("auth_expired");
      sessions.delete(self.id);
      return {
        account: self.bot?.workspace_name || "Notion",
        credential: { token, user: owner.user.id, bot: self.id },
        scopes: []
      };
    },
    scopes: () => Promise.resolve([]),
    fetch: (a, r) => sync(apiFor(a, 120), a.credential, session(a), r, clock()),
    async search(a, query, limit) {
      const hits = [];
      if (limit <= 0) return [];
      for await (const batch of apiFor(a).search(query, Math.min(limit, 100))) {
        for (const page of batch) {
          if (!page.in_trash)
            hits.push({
              id: "page:" + page.id,
              title: title(page),
              from: "Notion",
              excerpt: "",
              at: edited(page),
              url: url(page)
            });
          if (hits.length >= limit) return hits;
        }
      }
      return hits;
    },
    async read(a, id) {
      const [type, ref, extra] = id.split(":");
      if (!ref || extra !== undefined || !uuid.test(ref)) fail("not_found");
      const api = apiFor(a),
        read = reader(api, a.credential);
      if (type === "page") return read.page(await api.page(ref));
      if (type === "block") {
        const block = await activeBlock(api, ref);
        return read.block(await pageFor(api, block), block, undefined, await api.comments(ref));
      }
      if (type !== "discussion") fail("not_found");
      const loc = session(a).locations.get(key(id));
      if (!loc) return findDiscussion(api, a.credential, ref);
      const rows =
        discussions(await api.comments(loc.block ?? loc.page)).get(compact(ref)) ?? fail("not_found");
      return read.discussion(
        await api.page(loc.page),
        rows,
        loc.block ? await activeBlock(api, loc.block) : undefined
      );
    },
    async send(a, out) {
      if (!["comment", "send_reply"].includes(out.kind) || !out.body.trim() || out.files.length)
        fail("send_failed");
      return apiFor(a).send(target(out), out.body);
    },
    async lookup(a, out) {
      const t = target(out);
      const id = t.parent?.block_id ?? out.meta.parent;
      if (!id || !uuid.test(id)) fail("not_connected");
      const rows = await apiFor(a).comments(id);
      const last = rows
        .filter((c) => (t.discussion_id ? same(c.discussion_id, t.discussion_id) : same(parent(c), id)))
        .at(-1);
      return last && mine(a.credential, last.created_by.id) && plain(last.rich_text) === out.body
        ? last.id
        : null;
    },
    close(a) {
      if (a) sessions.delete(a.credential.bot!);
      else sessions.clear();
      return Promise.resolve();
    }
  };
}
