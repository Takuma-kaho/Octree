import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { notion } from "../../app/main/connectors/notion";
import {
  compact,
  type Page,
  type Block,
  type Comment,
  type Rich
} from "../../app/main/connectors/notion/api";
import { fakeNotion } from "../../app/main/connectors/testing/notion";
import type { Account, Incoming, Outgoing } from "../../app/main/connectors/types";

const start = Date.UTC(2026, 11, 25),
  pace = 900000;
const at = (time: number) => new Date(time).toISOString();
const author = randomUUID();
const text = (plain_text: string) => ({ plain_text });
let now: number,
  server: Awaited<ReturnType<typeof fakeNotion>>,
  api: ReturnType<typeof notion>,
  a: Account,
  page: Page;
function addPage(time = now - 60000) {
  const row: Page = {
    id: randomUUID(),
    url: "https://www.notion.so/example",
    last_edited_by: { id: author },
    last_edited_time: at(time),
    in_trash: false,
    properties: { Name: { type: "title", title: [text("題名")] } }
  };
  server.pages.push(row);
  return row;
}
function mention(): Rich {
  return { plain_text: "@", mention: { type: "user", user: { id: compact(server.user) } } };
}
function block(parts: Rich[], time = now - 180000) {
  const row: Block = {
    id: randomUUID(),
    parent: { page_id: page.id },
    last_edited_by: { id: author },
    last_edited_time: at(time),
    in_trash: false,
    has_children: false,
    type: "paragraph",
    paragraph: { rich_text: parts }
  };
  server.blocks.push(row);
  return row;
}
function comment(options: Partial<Comment> = {}, time = now - 60000) {
  return server.add({
    id: randomUUID(),
    parent: { page_id: page.id },
    discussion_id: randomUUID(),
    created_by: { id: author },
    display_name: { resolved_name: "表示" },
    created_time: at(time),
    last_edited_time: at(time),
    rich_text: [mention(), text("確認")],
    ...options
  });
}
function sync(cursor: string | null = null, open: string[] = []) {
  return api.fetch(a, { cursor, open, since: start, feed: "mentions", scopes: null });
}
function out(item: Incoming, body = "返信"): Outgoing {
  return {
    kind: "comment",
    thread: item.id,
    key: "key",
    body,
    action: null,
    rsvp: null,
    subject: null,
    files: [],
    ...item.reply!
  };
}
const talk = (c: Comment) =>
  [
    "discussion",
    c.discussion_id,
    c.parent.page_id ?? page.id,
    ...(c.parent.block_id ? [c.parent.block_id] : [])
  ]
    .map(compact)
    .join(":");
beforeEach(async () => {
  now = start + 300000;
  server = await fakeNotion(() => now);
  api = notion(server.url, () => now);
  a = await api.connect({ token: " token " });
  page = addPage();
});
afterEach(() => {
  server.close();
});

it("本人とボットを分けて接続し、ワークスペース所有の鍵は断る", async () => {
  expect(
    a.account === "workspace" && a.credential.user === server.user && a.credential.bot === server.bot
  ).toBe(true);
  server.self.bot!.owner = { type: "workspace" };
  await expect(api.connect({ token: "token" })).rejects.toMatchObject({ code: "auth_expired" });
  await expect(api.connect({ token: "invalid" })).rejects.toMatchObject({ code: "auth_expired" });
  await expect(notion("https://example.invalid").connect({ token: "token" })).rejects.toMatchObject({
    code: "not_connected"
  });
});
for (const includeInline of [false, true])
  for (const editOnComment of [false, true]) {
    it(`文中のコメントを一度だけ取り込む（ページにも含む ${includeInline}、更新あり ${editOnComment}）`, async () => {
      Object.assign(server.options, { includeInline, editOnComment });
      page.last_edited_time = at(start - 3600000);
      const first = await sync();
      now += pace;
      const source = block([text("元の文" + "あ".repeat(510))]);
      server.markdown.set(page.id, '<span discussion-urls="https://example.test/">元の文</span>');
      const c = comment({ parent: { block_id: compact(source.id) } });
      const second = await sync(first.cursor);
      expect(second.items.map((i) => i.id)).toEqual([talk(c)]);
      const item = second.items[0]!;
      expect(item.messages.length).toBe(1);
      const m = item.messages[0]!;
      expect(
        m.quote?.length === 500 &&
          m.quote.startsWith("元の文") &&
          m.from.name === "表示" &&
          m.from.address === "" &&
          m.body === "@確認"
      ).toBe(true);
      expect(item.kind).toBe("mention");
      expect(/題名|元の文|確認|表示|token/.test(second.cursor)).toBe(false);
      now += pace;
      expect((await sync(second.cursor, [item.id])).items.length).toBe(0);
    });
  }
it("同階層の前の文を付ける。別の編集で古いメンションは再通知しない", async () => {
  server.options.size = 1;
  server.users.set(author, "執筆者");
  const parent = block([text("親")]);
  parent.has_children = true;
  const prev = block([text("前")]),
    row = block([mention()]);
  prev.parent = row.parent = { block_id: parent.id };
  block([mention()], start);
  server.markdown.set(page.id, '<mention url="user://' + compact(server.user) + '"/>');
  const first = await sync();
  expect(first.items.map((i) => i.id)).toEqual([`block:${compact(row.id)}:${compact(page.id)}`]);
  const msg = first.items[0]!.messages[0]!;
  expect(msg.quote === "前" && msg.from.name === "執筆者" && msg.id === "block:" + compact(row.id)).toBe(
    true
  );
  now += pace;
  page.last_edited_time = at(now - 60000);
  expect((await sync(first.cursor)).items.length).toBe(0);
});
it("初回の古いメンションと本人だけのコメントは除き、参加後の返信を古い順で渡す", async () => {
  server.options.size = 1;
  comment({}, start);
  const own = comment({ created_by: { id: server.user } });
  comment({ created_by: { id: server.bot } });
  const first = await sync();
  expect(first.items.length).toBe(0);
  now += pace;
  const reply = comment({
    discussion_id: compact(own.discussion_id),
    rich_text: [text("続き")],
    display_name: undefined
  });
  const next = await sync(first.cursor);
  expect(next.items.map((i) => i.kind)).toEqual(["message"]);
  const messages = next.items[0]!.messages;
  expect(messages.map((m) => m.id)).toEqual([own.id, reply.id]);
  expect(messages.map((m) => m.mine)).toEqual([true, false]);
  expect(messages[1]!.from.name === "Notion" && messages[1]!.quote === null).toBe(true);
});
it("変更が続いても続けては読まず、本人が返した会話と解決した会話を閉じる", async () => {
  const c = comment(),
    resolved = comment();
  const first = await sync();
  const open = [c, resolved].map(talk);
  now += 60000;
  page.last_edited_time = at(now);
  server.comments.splice(1);
  comment({ discussion_id: c.discussion_id, created_by: { id: server.user }, rich_text: [text("済")] }, now);
  const second = await sync(first.cursor, open);
  expect(second.closed.length).toBe(0);
  expect(server.requests.filter((r) => r.path.endsWith("markdown")).length).toBe(1);
  now += pace - 60000;
  const third = await sync(second.cursor, open);
  expect(new Set(third.closed)).toEqual(new Set(open));
  expect(third.items.map((i) => i.messages.at(-1)?.mine)).toEqual([true]);
  expect(third.pace).toBe(pace);
  expect(third.wait).toBeNull();
});
it("削除したページとブロックを区別して片づける", async () => {
  const row = block([mention()]);
  server.markdown.set(page.id, "user://" + server.user);
  const other = addPage();
  comment({ parent: { page_id: other.id } });
  const first = await sync();
  const open = first.items.map((i) => i.id);
  expect(open.length).toBe(2);
  row.in_trash = true;
  other.in_trash = true;
  now += pace;
  expect(new Set((await sync(first.cursor, open)).gone)).toEqual(new Set(open));
});
it("上限を超えたページを次の番で読み、途中のページも落とさない", async () => {
  for (let n = 0; n < 103; n++) addPage();
  for (const p of server.pages.slice(55)) comment({ parent: { page_id: p.id } });
  server.requests.length = 0;
  const first = await sync();
  expect(server.requests.length).toBeLessThanOrEqual(120);
  expect(first.more).toBe(false);
  now += pace;
  const next = await sync(first.cursor);
  const ids = [...first.items, ...next.items].map((i) => i.id);
  expect(ids.length).toBe(49);
  expect(new Set(ids).size).toBe(49);
});
it("同じページの51件目も次の番で拾う", async () => {
  for (let n = 0; n < 51; n++) comment();
  const first = await sync();
  expect(first.items.length).toBe(50);
  now += pace;
  const second = await sync(first.cursor);
  expect(second.items.length).toBe(1);
  expect(new Set([...first.items, ...second.items].map((i) => i.id)).size).toBe(51);
});
it("やり取りとブロックに長い文を返し、最後の本人の文だけを照合する", async () => {
  comment();
  block([mention()]);
  server.markdown.set(page.id, "user://" + server.user);
  const first = await sync();
  expect(first.items.length).toBe(2);
  for (const item of first.items) {
    const outgoing = out(item, "あ".repeat(1999) + "🍀" + "い".repeat(2000));
    const id = await api.send(a, outgoing);
    expect(server.requests.at(-1)?.size).toEqual([1999, 2000, 2]);
    expect(await api.lookup(a, outgoing)).toBe(id);
    expect(await api.lookup(a, out(item))).toBeNull();
    const read = await api.read(a, item.id);
    expect(read.messages.at(-1)?.id).toBe(id);
    expect(read.messages.at(-1)?.body === outgoing.body).toBe(true);
  }
  now += pace;
  const open = first.items.map((i) => i.id);
  expect(new Set((await sync(first.cursor, open)).closed)).toEqual(new Set(open));
});
it("検索で見つけたページをMarkdownで読む", async () => {
  server.markdown.set(page.id, "# 見出し");
  const hits = await api.search(a, "題", 1);
  expect(hits.map((h) => h.id)).toEqual(["page:" + page.id]);
  const item = await api.read(a, hits[0]!.id);
  expect(item.messages.length === 1 && item.messages[0]!.body === "# 見出し" && item.title === "題名").toBe(
    true
  );
  expect((await api.search(a, "なし", 1)).length).toBe(0);
});
it("認証・権限・削除・待ち時間を区別し、送信後の切断は照合する", async () => {
  comment();
  const outgoing = out((await sync()).items[0]!);
  for (const status of [400, 403, 404]) {
    server.faults.set("POST /v1/comments", status);
    await expect(api.send(a, outgoing)).rejects.toMatchObject({ code: "send_failed" });
  }
  for (const status of [429, 529]) {
    server.faults.set("POST /v1/comments", status);
    await expect(api.send(a, outgoing)).rejects.toMatchObject({ code: "rate_limited", until: now + 12000 });
  }
  server.faults.set("POST /v1/comments", 401);
  await expect(api.send(a, outgoing)).rejects.toMatchObject({ code: "auth_expired" });
  server.faults.clear();
  server.options.loseResponse = true;
  await expect(api.send(a, outgoing)).rejects.toMatchObject({ code: "not_connected" });
  expect(await api.lookup(a, outgoing)).toBe(server.comments.at(-1)!.id);
  await expect(api.read(a, "page:" + randomUUID())).rejects.toMatchObject({ code: "not_found" });
});
it("同じ分の後から来たコメントは拾い、先に見たものは繰り返さない", async () => {
  const time = now;
  now += 10000;
  comment({}, time);
  const first = await sync();
  const later = comment({}, time);
  now += pace;
  expect((await sync(first.cursor)).items.map((i) => i.id)).toEqual([talk(later)]);
});
it("1ページのコメントだけで通信上限に達しても次の番で続きを読める", async () => {
  server.options.size = 1;
  const row = comment();
  for (let n = 0; n < 121; n++) comment({ discussion_id: row.discussion_id });
  server.requests.length = 0;
  const first = await sync();
  expect(first.more).toBe(false);
  expect(server.requests.length).toBe(120);
  now += pace;
  const second = await sync(first.cursor);
  expect(second.items.map((i) => i.messages.length)).toEqual([122]);
  expect(server.requests.filter((r) => r.path.endsWith("/markdown")).length).toBe(1);
});
it("起動し直しても、開いている会話のページだけを見て、解決したものを片づける", async () => {
  const kept = comment(),
    resolved = comment();
  const first = await sync();
  const open = first.items.map((i) => i.id);
  expect(new Set(open)).toEqual(new Set([kept, resolved].map(talk)));
  // 開いている会話のページが、最近のものから外れるくらい、ほかのページが動く
  now += pace;
  for (let n = 0; n < 30; n++) addPage(now - 120000 - n);
  const idle = await sync(first.cursor, open);
  now += pace;
  server.comments.splice(server.comments.indexOf(resolved), 1);
  api = notion(server.url, () => now);
  expect((await api.read(a, talk(kept))).messages.map((m) => m.id)).toEqual([kept.id]);
  server.requests.length = 0;
  const next = await sync(idle.cursor, open);
  expect(next.closed).toEqual([talk(resolved)]);
  expect(next.items).toEqual([]);
  // 検索1回と、見ている10ページと、開いている会話のページ
  expect(server.requests.length).toBeLessThanOrEqual(1 + 11 * 2 + 1);
});
it("書いている途中のメンションは、書き終わってから1度だけ出す", async () => {
  const row = block([mention(), text(" 合計の")], now);
  page.last_edited_time = at(now);
  server.markdown.set(page.id, "user://" + server.user);
  const first = await sync();
  expect(first.items).toEqual([]);
  now += pace;
  row.paragraph = { rich_text: [mention(), text(" 合計の金額を確認してください")] };
  const second = await sync(first.cursor);
  expect(second.items.map((i) => i.messages[0]!.body)).toEqual(["@ 合計の金額を確認してください"]);
  now += pace;
  expect((await sync(second.cursor)).items).toEqual([]);
});
it("200ページを越えても古い控えを捨てて最後まで進む", async () => {
  for (let n = 0; n < 209; n++) addPage();
  const row = comment({ parent: { page_id: server.pages.at(-1)!.id } });
  let result = await sync();
  for (let n = 0; n < 3; n++) {
    now += pace;
    result = await sync(result.cursor);
  }
  expect(result.items.map((i) => i.id)).toEqual([talk(row)]);
  expect((JSON.parse(result.cursor) as { pages: unknown[] }).pages.length).toBe(200);
});
it("送ったあとに人が返していても、自分の1通を見つける。相手の同じ文や、前に送った分とは間違えない", async () => {
  const c = comment();
  const item = (await sync()).items[0]!;
  const outgoing = out(item);
  const since = now;
  // 相手の同じ文
  comment({ discussion_id: c.discussion_id, rich_text: [text(outgoing.body)] }, now);
  expect(await api.lookup(a, { ...outgoing, since })).toBeNull();
  const sent = await api.send(a, outgoing);
  comment({ discussion_id: c.discussion_id }, now + 60000);
  expect(await api.lookup(a, { ...outgoing, since })).toBe(sent);
  // もう送れたと分かっている分と、ずっと前の分は、今回の1通ではない
  expect(await api.lookup(a, { ...outgoing, since, sent: [sent] })).toBeNull();
  expect(await api.lookup(a, { ...outgoing, since: since + 600000 })).toBeNull();
  for (const fields of [
    { body: " " },
    { meta: {} },
    { kind: "post" as const },
    { files: [{ name: "file", mime: "text/plain", data: Buffer.alloc(1) }] }
  ])
    await expect(api.send(a, { ...outgoing, ...fields })).rejects.toMatchObject({ code: "send_failed" });
});
