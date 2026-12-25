import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { linear } from "../../app/main/connectors/linear";
import type { Issue, Notice } from "../../app/main/connectors/linear/api";
import { fakeLinear } from "../../app/main/connectors/testing/linear";
import type { FetchRequest, Outgoing } from "../../app/main/connectors/types";

const start = Date.UTC(2026, 11, 25);
const at = (seconds: number) => new Date(start + seconds * 1000).toISOString();
const other = { id: "other", name: "Alice", email: "alice@example.test", app: false };
const account = { account: "octree", credential: { token: "token", user: "me" } };
const screen = { language: () => "ja" as const, open: () => {} };
const states = [
  { id: "late", name: "Review", position: 3, type: "started" },
  { id: "work", name: "Doing", position: 1, type: "started" },
  { id: "end", name: "Done", position: 2, type: "completed" }
];
function issue(): Issue {
  return {
    id: randomUUID(),
    identifier: "ENG-12",
    title: "題名",
    description: "説明",
    url: "https://linear.app/example",
    creator: other,
    assignee: null,
    team: { id: "eng", name: "開発", states: { nodes: states } },
    state: { id: "todo", type: "unstarted" },
    createdAt: at(0),
    updatedAt: at(0),
    completedAt: null,
    canceledAt: null,
    trashed: false,
    comments: { nodes: [] }
  };
}
let now: number, server: Awaited<ReturnType<typeof fakeLinear>>, api: ReturnType<typeof linear>, row: Issue;
beforeEach(async () => {
  now = start + 200000;
  row = issue();
  server = await fakeLinear([row], [], () => now);
  api = linear(screen, server.url, () => now);
});
afterEach(() => {
  server.close();
});
function notice(category: string, i = row, time = 180) {
  const n: Notice = {
    __typename: "IssueNotification",
    id: randomUUID(),
    issueId: i.id,
    category,
    type: "issue",
    createdAt: at(time),
    actor: other,
    comment: null
  };
  server.notifications.push(n);
  return n;
}
function sync(options: Partial<FetchRequest> = {}) {
  return api.fetch(account, {
    feed: "assigned",
    since: start,
    cursor: null,
    open: [],
    scopes: null,
    ...options
  });
}
function out(fields: Partial<Outgoing> = {}): Outgoing {
  return {
    kind: "comment",
    key: "stable",
    thread: row.id,
    action: null,
    rsvp: null,
    to: [],
    cc: [],
    subject: null,
    body: "返事",
    meta: {},
    files: [],
    ...fields
  };
}
it("接続し直すときも鍵の前後だけを取り、全チームを選ぶ", async () => {
  for (let n = 0; n < 50; n++) server.teams.push({ ...row.team, id: String(n) });
  const a = await api.connect({ token: " token ", user: "old" });
  expect(a).toMatchObject(account);
  expect(a.scopes).toHaveLength(51);
  expect(a.scopes[0]).toEqual({ id: "eng", name: "開発", selected: true });
  expect(await api.connect(a.credential)).toEqual(a);
  for (const token of [" ", "to ken", "wrong"])
    await expect(api.connect({ token })).rejects.toMatchObject({ code: "auth_expired" });
});
it("担当の知らせを優先し、重なって読んでも同じ印を使う", async () => {
  const n = notice("assignments");
  notice("mentions");
  const page = await sync();
  expect(page.items).toHaveLength(1);
  expect(page.items[0]).toMatchObject({
    kind: "assigned",
    automatic: false,
    title: "ENG-12 題名",
    scope: "eng"
  });
  expect(page.items[0]?.messages.at(-1)).toMatchObject({
    id: "assigned:" + n.id,
    mine: false,
    body: "この Issue の担当になりました",
    from: { name: "Alice", address: "alice@example.test" }
  });
  expect((await sync({ cursor: page.cursor })).items).toEqual(page.items);
  expect((await sync({ scopes: ["other"] })).items).toEqual([]);
});
it("直前の本人の返事で新しい担当の知らせを閉じない", async () => {
  row.comments.nodes.push({
    id: "old",
    body: "前の返信",
    parent: null,
    user: server.viewer,
    createdAt: at(170)
  });
  notice("assignments");
  const page = await sync({ open: [row.id] });
  expect(page.closed).toEqual([]);
  expect(page.items[0]?.messages.at(-1)?.mine).toBe(false);
});
it("担当になってすぐ返した件は、同じ通知を読み直しても戻さない", async () => {
  notice("assignments", row, 10);
  const first = await sync();
  expect(first.items[0]?.messages.map((m) => m.id)).toEqual(["issue:" + row.id]);
  row.comments.nodes.push({ id: "mine", body: "済", parent: null, user: server.viewer, createdAt: at(120) });
  const again = await sync({ cursor: first.cursor });
  expect(again.items[0]?.messages.at(-1)).toMatchObject({ id: "mine", mine: true });
});
it("担当解除と別種の通知を除き、メンションを取り込む", async () => {
  notice("assignments").type = "issueUnassignedFromYou";
  notice("assignments").__typename = "ProjectNotification";
  expect((await sync()).items).toEqual([]);
  notice("mentions");
  expect((await sync()).items[0]?.kind).toBe("mention");
});
it("無関係なコメントは every のときだけ。参加したスレッドは通常も拾う", async () => {
  const n = notice("commentsAndReplies");
  n.comment = { id: "reply", parent: { id: "root" } };
  row.comments.nodes.push({
    id: "mine",
    parent: { id: "different" },
    user: server.viewer,
    body: "別件",
    createdAt: at(1)
  });
  expect((await sync()).items).toEqual([]);
  expect((await sync({ every: true })).items[0]?.aside).toBe(true);
  row.comments.nodes[0]!.parent = { id: "root" };
  expect((await sync()).items[0]).toMatchObject({ id: row.id, kind: "message" });
});
it("ページの途中で増えた分は次の同期に回し、題や名前は保存しない", async () => {
  for (let n = 0; n < 51; n++) {
    const i = issue();
    server.issues.set(i.id, i);
    notice("mentions", i, n + 1);
  }
  const first = await sync();
  expect(first.items).toHaveLength(50);
  expect(first.more).toBe(true);
  expect(first.cursor).not.toMatch(/Alice|題名|token|説明/);
  now += 400000;
  notice("mentions", row, 500);
  const last = await sync({ cursor: first.cursor });
  expect(last.more).toBe(false);
  expect(new Set([...first.items, ...last.items].map((i) => i.id)).size).toBe(51);
  expect(last.items).toHaveLength(1);
  expect((await sync({ cursor: last.cursor })).items.some((i) => i.id === row.id)).toBe(true);
});
it("削除・完了・本人の返事を区別し、消えた通知で止まらない", async () => {
  const replied = issue(),
    trash = issue(),
    missing = issue();
  replied.comments.nodes.push({
    id: "mine",
    parent: null,
    user: server.viewer,
    body: "済",
    createdAt: at(1)
  });
  trash.trashed = true;
  for (const i of [replied, trash]) server.issues.set(i.id, i);
  row.state = states[2]!;
  row.completedAt = at(100);
  for (const i of [row, trash, missing]) notice("mentions", i);
  const page = await sync({ open: [row.id, trash.id, missing.id, replied.id] });
  expect(page.gone).toEqual([trash.id, missing.id]);
  expect(page.closed).toEqual([row.id, replied.id]);
  expect(page.items.map((i) => i.id)).toEqual([replied.id]);
  expect(page.items[0]?.messages.at(-1)?.mine).toBe(true);
});
it("完了後にメンションが来たら再び出す", async () => {
  row.state = states[2]!;
  row.completedAt = at(100);
  row.comments.nodes.push({ id: "late", parent: null, user: other, body: "続き", createdAt: at(150) });
  notice("mentions");
  expect(await sync({ open: [row.id] })).toMatchObject({
    closed: [],
    items: [{ id: row.id, kind: "mention" }]
  });
});
it("検索と読み出しではUUIDを使い、説明と最新20件を古い順で返す", async () => {
  row.url = "http://example.org";
  row.description = "";
  for (let n = 1; n <= 52; n++)
    row.comments.nodes.unshift({ id: String(n), parent: null, user: other, body: "文", createdAt: at(n) });
  expect(await api.search(account, "題", 1)).toMatchObject([
    { id: row.id, title: "ENG-12 題名", from: "Alice", url: null }
  ]);
  await expect(api.read(account, "ENG-12")).rejects.toMatchObject({ code: "not_found" });
  const item = await api.read(account, row.id);
  expect(item.messages).toHaveLength(21);
  expect(item.messages[0]).toMatchObject({ id: "issue:" + row.id, body: "題名" });
  expect(item.messages[1]?.id).toBe("33");
  expect(item.messages.at(-1)?.id).toBe("52");
});
it("本人の担当だけを着手、完了の順に進め、済んだものは開き直さない", async () => {
  const read = async () => (await api.read(account, row.id)).move;
  expect(await read()).toBeNull();
  row.assignee = server.viewer;
  expect(await read()).toEqual({ id: "work", name: "Doing" });
  const change = out({ move: "work", body: "" });
  expect(await api.lookup(account, change)).toBeNull();
  expect(await api.send(account, change)).toBe("state:work");
  expect(await api.lookup(account, change)).toBe("state:work");
  await api.send(account, change);
  expect(await read()).toEqual({ id: "end", name: "Done" });
  await api.send(account, out({ move: "end" }));
  expect(await read()).toBeNull();
  await expect(api.send(account, change)).rejects.toMatchObject({ code: "send_failed" });
  expect(server.writes).toHaveLength(2);
});
it("返信は根に付け、同じ鍵から同じUUIDを作り、書き込みを確認できる", async () => {
  const root = randomUUID();
  row.comments.nodes.push(
    { id: randomUUID(), parent: { id: root }, user: other, body: "返信", createdAt: at(2) },
    { id: root, parent: null, user: other, body: "元", createdAt: at(1) }
  );
  const { reply } = await api.read(account, row.id);
  const send = out({ kind: "send_reply", meta: reply!.meta });
  expect(await api.lookup(account, send)).toBeNull();
  const id = await api.send(account, send);
  expect(id).toMatch(/^[a-f0-9-]{14}4...-[89ab]...-[a-f0-9]{12}$/);
  expect(await api.lookup(account, send)).toBe(id);
  expect(await api.send(account, send)).toBe(id);
  expect(server.writes).toEqual([
    { method: "commentCreate", id, issueId: row.id, parentId: root, body: "返事" }
  ]);
  await expect(api.send(account, out({ meta: { parent: randomUUID() } }))).rejects.toMatchObject({
    code: "send_failed"
  });
});
it("上限の待ち時間と認証エラーはHTTP 200でも読み取る", async () => {
  server.faults.set("Viewer", { code: "AUTHENTICATION_ERROR" });
  await expect(api.connect(account.credential)).rejects.toMatchObject({ code: "auth_expired" });
  server.faults.set("Notices", { code: "RATELIMITED", headers: { "X-RateLimit-Requests-Reset": "1234" } });
  await expect(sync()).rejects.toMatchObject({ code: "rate_limited", until: 1234 });
  server.faults.set("Notices", { status: 429, headers: { "Retry-After": "10" } });
  await expect(sync()).rejects.toMatchObject({ code: "rate_limited", until: now + 10000 });
});
it("途中のエラーを削除や送信済み・未送信と取り違えない", async () => {
  server.faults.set("Open", { code: "INTERNAL_ERROR" });
  await expect(sync({ open: [row.id] })).rejects.toMatchObject({ code: "not_connected" });
  server.faults.set("Lookup", { invalid: true });
  await expect(api.lookup(account, out())).rejects.toMatchObject({ code: "not_connected" });
  server.faults.set("Create", { status: 502 });
  await expect(api.send(account, out())).rejects.toMatchObject({ code: "not_connected" });
});
it("通知の期間を過ぎても古い返信では閉じず、その後の本人の返信で閉じる", async () => {
  row.comments.nodes.push({ id: "old", body: "前", parent: null, user: server.viewer, createdAt: at(10) });
  notice("assignments");
  const first = await sync();
  const open = [row.id];
  now += 600000;
  const next = await sync({ open, cursor: first.cursor });
  now += 600000;
  const later = await sync({ open, cursor: next.cursor });
  expect(later.closed).toEqual([]);
  await api.send(account, out());
  expect((await sync({ open, cursor: later.cursor })).closed).toEqual(open);
});
it("本人が返した案件が51件あっても50件ずつ返す", async () => {
  const open = [];
  for (let n = 0; n < 51; n++) {
    const i = issue();
    open.push(i.id);
    i.comments.nodes.push({
      id: randomUUID(),
      body: "済",
      parent: null,
      user: server.viewer,
      createdAt: at(50)
    });
    server.issues.set(i.id, i);
  }
  const first = await sync({ open });
  expect(first.more).toBe(true);
  expect(first.items).toHaveLength(50);
  const last = await sync({ open, cursor: first.cursor });
  expect(last.more).toBe(false);
  expect(last.items).toHaveLength(1);
  expect(new Set([...first.closed, ...last.closed])).toEqual(new Set(open));
});
it("本文なし・添付・対象外の操作や宛先では送らない", async () => {
  for (const fields of [
    { body: " " },
    { files: [{ name: "file", mime: "text/plain", data: Buffer.alloc(1) }] },
    { kind: "post" as const },
    { thread: "ENG/12" }
  ])
    await expect(api.send(account, out(fields))).rejects.toMatchObject({ code: "send_failed" });
  expect(server.writes).toEqual([]);
});
it("別ページの担当通知も同じIssueのメンションとまとめる", async () => {
  notice("mentions");
  for (let n = 0; n < 49; n++) notice("mentions", issue(), 100);
  notice("assignments", row, 80);
  const page = await sync();
  expect(page.items.map((i) => i.kind)).toEqual(["assigned"]);
  expect(page.more).toBe(false);
});
