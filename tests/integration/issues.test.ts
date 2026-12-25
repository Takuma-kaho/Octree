import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { fakeConnector, fakeOutside, incoming } from "../../app/main/connectors/testing/fake";
import { linear as realLinear } from "../../app/main/connectors/linear";
import type { Issue } from "../../app/main/connectors/linear/api";
import { fakeLinear } from "../../app/main/connectors/testing/linear";
import type { Incoming } from "../../app/main/connectors/types";
import { one } from "../../app/main/db";
import { createBackend } from "../../app/main/ops/entry";

// 担当の Issue が判断待ちになり、状態を進めるかコメントするかを選ぶところ。Linear はまね
const T = 1800000000000;
async function fixture(server?: Awaited<ReturnType<typeof fakeLinear>>) {
  const dir = mkdtempSync(join(tmpdir(), "octree-issues-"));
  const linear = fakeConnector("memo-app", [{ id: "t1", name: "Mobile", selected: true }]),
    outside = fakeOutside(),
    secrets = new Map<string, string>();
  outside.connectors.linear = linear.connector;
  let now = T;
  if (server)
    outside.connectors.linear = realLinear({ language: () => "ja", open: () => {} }, server.url, () => now);
  const done = () => Promise.resolve();
  const b = createBackend({
    mode: "live",
    path: join(dir, "db"),
    clock: () => now,
    live: {
      outside,
      secrets: {
        put: (k, v) => secrets.set(k, v),
        get: (k) => secrets.get(k)!,
        remove: (k) => secrets.delete(k)
      },
      host: {
        listen: () => () => {},
        open: () => Promise.reject(Error()),
        prompt: done,
        answer: done,
        close: done,
        cancel: done,
        dispose: done,
        probe: () => Promise.reject(Error())
      },
      gateway: { url: "", issue: () => "key", revoke: () => {}, close: done },
      workspaces: {
        resolve: (p) => Promise.resolve(p),
        createCopy: () => Promise.resolve(null),
        removeCopy: () => Promise.resolve(false)
      }
    }
  });
  onTestFinished(async () => {
    await b.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function call<N extends OpName>(name: N, input: OpInput<N>) {
    const reply = await b.call(name, input);
    if (!reply.ok) throw Error(name + " " + reply.error.code);
    return reply.value as OpOutput<N>;
  }
  const { connector } = await call("connect", {
    service: "linear",
    method: "api_key",
    fields: { token: server ? "token" : "lin_api_458937" }
  });
  const check = () => call("check_connector", { connector_id: connector.id });
  await check();
  return {
    db: b.db,
    connector,
    linear,
    call,
    check,
    async deliver(x: Incoming) {
      linear.deliver(x);
      await check();
      const row = one(b.db, "SELECT id FROM items WHERE external_id=?", x.id);
      return call("get_item", { item_id: String(row?.id) });
    },
    async tick(ms: number) {
      now += ms;
      b.tick();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
}
const issue = (id: string, fields: Partial<Incoming> = {}) =>
  incoming(id, "起動に4秒かかる", {
    scope: "t1",
    title: "MEM-12 起動を速くする",
    kind: "assigned",
    move: { id: "s2", name: "In Progress" },
    reply: { to: [{ name: "MEM-12", address: "MEM-12" }], cc: [], meta: { issue: id, parent: "" } },
    ...fields
  });

it("担当の Issue を選ぶだけで次の状態に進める。10秒は取り消せる", async () => {
  const f = await fixture(),
    { connector, linear, call } = f;
  expect(connector).toMatchObject({ account: "memo-app", feed: "assigned", state: "connected" });
  const d = await f.deliver(issue("i1"));
  expect(d.item).toMatchObject({
    state: "needs_decision",
    source: "linear",
    reason: "decision_needed",
    ai_line: "Assigned to you",
    prep: "proposed"
  });
  const options = d.proposal!.options;
  expect(options.map((o) => [o.label, o.recommended])).toEqual([
    ["Move to In Progress", false],
    ["Write it myself", false]
  ]);
  const pick = () =>
    call("decide", { item_id: d.item.id, option_id: options[0]!.id, draft_body: "書きかけの文" });
  const { undo } = await pick();
  await call("undo", { undo_id: undo!.id });
  await f.tick(11000);
  expect(linear.sent).toEqual([]);
  await pick();
  await f.tick(11000);
  // 状態だけを進める。書きかけの文は付けない
  expect(linear.sent).toMatchObject([
    { kind: "comment", move: "s2", body: "", meta: { issue: "i1" }, action: null }
  ]);
  expect((await call("get_item", { item_id: d.item.id })).item).toMatchObject({
    state: "done",
    ai_line: "Moved to In Progress"
  });
});

it("担当ではないメンションには、返事だけを出す", async () => {
  const f = await fixture(),
    { linear, call } = f;
  const d = await f.deliver(issue("i2", { kind: "mention", move: null }));
  expect(d.item).toMatchObject({ reason: "reply_needed", ai_line: null });
  expect(d.proposal!.options.map((o) => o.label)).toEqual(["Write it myself"]);
  await call("reply", { item_id: d.item.id, body: "明日見ます", attachments: [], choice: null });
  await f.tick(11000);
  expect(linear.sent).toMatchObject([{ kind: "send_reply", move: null, body: "明日見ます", thread: "i2" }]);
});

it("よそで終わった Issue は片づき、鍵が切れたらつなぎ直しになる", async () => {
  const f = await fixture(),
    { connector, linear, call, check } = f;
  const d = await f.deliver(issue("i3"));
  linear.close("i3");
  await check();
  expect((await call("get_item", { item_id: d.item.id })).item).toMatchObject({
    state: "done",
    ai_line: "Closed in Linear"
  });
  const { Failure } = await import("../../app/main/ops/context");
  linear.fail(new Failure("auth_expired", ""));
  await expect(check()).rejects.toThrow("auth_expired");
  const { connectors } = await call("get_overview", {});
  expect(connectors.find((c) => c.id === connector.id)?.state).toBe("expired");
});

it("本物の部品と、まねの Linear で通す：届く → 進める → 返信が来る → 返す → 二重にならない", async () => {
  const id = "11111111-1111-4111-8111-111111111111",
    root = "22222222-2222-4222-8222-222222222222";
  const at = (minutes: number) => new Date(T + minutes * 60000).toISOString();
  const misaki = { id: "u2", name: "佐藤 美咲", email: "misaki@example.test", app: false };
  const states = [
    { id: "s1", name: "Todo", type: "unstarted", position: 1 },
    { id: "s2", name: "In Progress", type: "started", position: 2 },
    { id: "s3", name: "Done", type: "completed", position: 3 }
  ];
  const row: Issue = {
    id,
    identifier: "MEM-12",
    title: "起動を速くする",
    description: "起動に4秒かかる",
    url: "https://linear.app/memo-app/issue/MEM-12",
    creator: misaki,
    assignee: { id: "me" },
    team: { id: "t1", name: "Mobile", states: { nodes: states } },
    state: states[0]!,
    createdAt: at(-60),
    updatedAt: at(-60),
    completedAt: null,
    canceledAt: null,
    trashed: false,
    comments: { nodes: [] }
  };
  let now = T;
  const server = await fakeLinear([row], [], () => now);
  onTestFinished(() => void server.close());
  const base = { __typename: "IssueNotification", issueId: id, actor: misaki };
  server.notifications.push({
    ...base,
    id: "n1",
    category: "assignments",
    type: "issueAssignedToYou",
    createdAt: at(-1),
    comment: null
  });
  const f = await fixture(server);
  const pass = async (minutes: number) => {
    now += minutes * 60000;
    await f.tick(minutes * 60000);
  };
  const list = async () => (await f.call("get_overview", {})).items.filter((x) => x.source === "linear");
  const [first] = await list();
  const d = await f.call("get_item", { item_id: first!.id });
  expect(d.item).toMatchObject({
    title: "MEM-12 起動を速くする",
    sender: "佐藤 美咲",
    state: "needs_decision"
  });
  expect(d.messages.map((m) => m.body)).toEqual(["起動に4秒かかる", "この Issue の担当になりました"]);
  await f.call("decide", {
    item_id: d.item.id,
    option_id: d.proposal!.options.find((o) => o.label === "Move to In Progress")!.id,
    draft_body: null
  });
  await pass(1);
  await expect.poll(() => server.writes).toEqual([{ method: "issueUpdate", id, stateId: "s2" }]);
  // Linear の受信箱でも、もう1度見なくて済むように既読にする。1回だけ
  await pass(1);
  await expect
    .poll(async () => {
      await f.tick(0);
      return server.read;
    })
    .toEqual([id]);
  await pass(1);
  expect(server.read).toEqual([id]);
  // すぐに見直せる。同じ通知を読み直しても、戻ってこない
  await f.check();
  expect((await list())[0]!.state).toBe("done");

  row.comments.nodes.unshift({
    id: root,
    body: "いつ終わりそう？",
    user: misaki,
    parent: null,
    createdAt: at(5)
  });
  server.notifications.push({
    ...base,
    id: "n2",
    category: "commentsAndReplies",
    type: "issueNewComment",
    createdAt: at(5),
    comment: { id: root, parent: null }
  });
  await pass(6);
  await f.check();
  const again = await f.call("get_item", { item_id: d.item.id });
  expect(again.item).toMatchObject({ state: "needs_decision", reason: "reply_needed" });
  expect(again.proposal!.options.map((o) => o.label)).toEqual([
    "Ask an agent",
    "Move to Done",
    "Write it myself"
  ]);
  // 新しい返信は、返すまで未読のまま
  await pass(0);
  expect(server.read).toEqual([id]);
  await f.call("reply", { item_id: d.item.id, body: "明日です", attachments: [], choice: null });
  await pass(1);
  await expect
    .poll(() => server.writes[1])
    .toMatchObject({ method: "commentCreate", issueId: id, parentId: root, body: "明日です" });
  await pass(6);
  await f.check();
  const last = await f.call("get_item", { item_id: d.item.id });
  expect(last.item.state).toBe("done");
  await pass(1);
  await expect
    .poll(async () => {
      await f.tick(0);
      return server.read;
    })
    .toEqual([id, id]);
  expect(last.messages.filter((m) => m.body === "明日です")).toHaveLength(1);
  expect(await list()).toHaveLength(1);
  // 進み具合の記録に、鍵や中身を残さない
  expect(JSON.stringify(f.db.prepare("SELECT * FROM sync_state").all())).not.toMatch(/起動|佐藤|token|明日/);
});
