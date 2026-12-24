import { expect, it } from "vitest";
import { one } from "../../app/main/db";
import { fixture } from "./fixture";

const item_id = "itm_D04";
const draft = { item_id, option_id: "opt_D04_1", draft_body: null };
const agent = { actor: "agent", id: "run_P01" } as const;
const timeout = { ok: false, error: { code: "timeout" } };

it("本人の送信を取り消しても後からAIが変えた優先度は残る", () => {
  const { call, invoke, advance, db } = fixture();
  const sent = call("decide", draft);
  expect(invoke("set_priority", { item_id, priority: "urgent" }, agent).ok).toBe(true);
  advance(9999);
  expect(call("undo", { undo_id: sent.undo!.id }).item).toMatchObject({
    state: "needs_decision",
    priority: "urgent",
    priority_source: "ai"
  });
  advance(1);
  expect(one(db, "SELECT state FROM outbound WHERE item_id=?", item_id)?.state).toBe("cancelled");
  expect(one(db, "SELECT 1 FROM demo_deliveries")).toBeUndefined();
});

it("優先度を変えた後も任せた送信を30秒以内に取り消せる", () => {
  const { call, advance, db } = fixture();
  call("set_policy", { connector_id: "con_01", target: "佐藤 美咲", kind: "send_reply", level: "grace" });
  call("decide", draft);
  advance(12000);
  const send = call("get_overview", {}).waiting_sends[0]!;
  call("set_priority", { item_id: send.item_id, priority: "low" });
  advance(29999);
  expect(call("undo", { undo_id: send.outbound_id }).item).toMatchObject({
    state: "needs_decision",
    priority: "low"
  });
  advance(1);
  expect(one(db, "SELECT count(*) n FROM demo_deliveries")?.n).toBe(1);
});

it("優先度だけを取り消し、後で決めた送信は予定どおり行う", () => {
  const { call, advance, db } = fixture();
  const before = call("get_item", { item_id }).item;
  const first = call("set_priority", { item_id, priority: "urgent" });
  call("decide", draft);
  expect(call("undo", { undo_id: first.undo!.id }).item).toMatchObject({
    state: "done",
    priority: before.priority,
    priority_source: before.priority_source
  });
  advance(10000);
  expect(one(db, "SELECT state FROM outbound WHERE item_id=?", item_id)?.state).toBe("sent");
});

it("古い優先度変更と、ちょうど4秒経過した変更は取り消せない", () => {
  const { call, invoke, advance } = fixture();
  const first = call("set_priority", { item_id, priority: "urgent" });
  const second = call("set_priority", { item_id, priority: "low" });
  expect(invoke("undo", { undo_id: first.undo!.id })).toMatchObject(timeout);
  advance(4000);
  expect(invoke("undo", { undo_id: second.undo!.id })).toMatchObject(timeout);
});

it("期限内でも送信中のものは取り消せない", () => {
  const { call, invoke, db } = fixture();
  const sent = call("decide", draft);
  db.prepare("UPDATE outbound SET state='sending' WHERE item_id=?").run(item_id);
  expect(invoke("undo", { undo_id: sent.undo!.id })).toMatchObject(timeout);
  expect(call("get_item", { item_id }).item.state).toBe("done");
});

it("AIが報告だけの案件を閉じたら判断者はpolicyになる", () => {
  const { call, invoke } = fixture();
  const input = { item_id: "itm_W01" };
  expect(invoke("mark_done", input, agent).ok).toBe(true);
  expect(call("get_item", input).decision?.decided_by).toBe("policy");
});

it.each(["mark_done", "hide", "reply", "reply_by_voice"] as const)(
  "%s で未回答の確認を取り下げ、取り消すと戻る",
  (name) => {
    const { call, db } = fixture();
    const input = { item_id: "itm_D03" };
    const before = call("get_item", input);
    const result = call(name, { ...input, reason: null, body: "別の方法で", attachments: [], choice: null });
    expect(one(db, "SELECT state,answer,answered_by FROM requests WHERE id=?", before.request!.id)).toEqual({
      state: "cancelled",
      answer: null,
      answered_by: null
    });
    call("undo", { undo_id: result.undo!.id });
    expect(call("get_item", input)).toEqual(before);
  }
);

it("別の確認IDに同じ選択肢で答えることはできない", () => {
  const { call, invoke } = fixture();
  const input = { item_id: "itm_D03" };
  expect(invoke("answer_request", { ...input, request_id: "req_02", option_id: "opt_D03_1" })).toMatchObject({
    ok: false,
    error: { code: "invalid_request" }
  });
  expect(call("get_item", input).request?.id).toBe("req_01");
});

const line = {
  artifact_id: "art_D01_1",
  path: "src/sync/queue.ts",
  side: "old",
  line: 13,
  body: "重複を避けて"
} as const;
const feedback = {
  item_id: "itm_D01",
  body: "",
  attachments: [],
  choice: null,
  comments: [line, { ...line, side: "new" as const, line: 14, body: "順番を確認" }]
};
it("本文と差分の複数の指摘を一通で渡し、取り消すと検索からも消える", () => {
  const { call, db } = fixture();
  const key = { item_id: feedback.item_id };
  const before = call("get_item", key);
  const reply = { ...feedback, body: "修正をお願い" };
  const sent = call("reply", reply);
  const after = call("get_item", key);
  expect(after.messages).toHaveLength(before.messages.length + 1);
  expect(after.messages.at(-1)).toMatchObject({ body: reply.body, comments: reply.comments });
  expect(
    JSON.parse(String(one(db, "SELECT payload FROM effect_outbox WHERE kind='prompt_engine'")?.payload))
  ).toMatchObject({ body: reply.body, comments: reply.comments });
  const search = () => call("search", { query: line.body }).items;
  expect(search()[0]?.excerpt?.text).toBe(line.body);
  call("undo", { undo_id: sent.undo!.id });
  expect(call("get_item", key)).toEqual(before);
  expect(search()).toEqual([]);
});
it("本文だけの返信を渡す前に止めても、続けたら一度だけ渡す", () => {
  const { call, db, advance } = fixture();
  const key = { item_id: feedback.item_id };
  call("reply", { ...feedback, comments: [], body: "修正をお願い" });
  call("stop_run", key);
  advance(5000);
  expect(one(db, "SELECT 1 FROM run_events")).toBeUndefined();
  call("resume_run", key);
  advance(0);
  advance(1000);
  expect(one(db, "SELECT count(*) n FROM run_events")?.n).toBe(1);
});
it("別のエンジンへ渡す要約に、差分へのコメントも入れ、中身のない1通は数えない", () => {
  const { call, db } = fixture();
  const comments = JSON.stringify([line]);
  const add = db.prepare(
    `INSERT INTO messages(id,item_id,seq,author_kind,kind,body,comments,attachments,trust,failed,at)
    VALUES (?,'itm_D01',?,'user','message','',?,'[]','user',0,1)`
  );
  add.run("msg_old_1", 101, comments);
  for (const n of [2, 3, 4]) add.run("msg_old_" + n, 100 + n, "[]");
  const choice = call("get_item", { item_id: "itm_P02" }).run!.choice;
  const sent = call("reply", { ...feedback, comments: [], body: "続きを", choice });
  const summary = call("get_item", { item_id: sent.new_item_id! }).messages[0]!.body!;
  expect(summary).toContain("src/sync/queue.ts:13 重複を避けて");
  // 題のほかに、中身のある3通
  expect(summary.split("\n\n").length).toBeGreaterThan(3);
});
it("コメントだけで別のエンジンに頼み、停止中は渡さず再開後に一度渡す", () => {
  const { call, db, advance } = fixture();
  const choice = call("get_item", { item_id: "itm_P02" }).run!.choice;
  const sent = call("reply", { ...feedback, choice });
  const key = { item_id: sent.new_item_id! };
  expect(call("get_item", key).messages.at(-1)).toMatchObject({ body: "", comments: feedback.comments });
  expect(call("search", { query: line.body }).items.map((h) => h.item.id)).toEqual([key.item_id]);
  call("stop_run", key);
  advance(5000);
  expect(one(db, "SELECT 1 FROM run_events")).toBeUndefined();
  call("resume_run", key);
  advance(0);
  expect(
    one(db, "SELECT count(*) n FROM run_events WHERE json_array_length(payload,'$.comments')=2")?.n
  ).toBe(1);
});
it("人宛て、別のパス、空の返信を断り、添付だけの返信は残す", () => {
  const { call, invoke } = fixture();
  for (const changes of [
    { item_id },
    { comments: [] },
    ...[{ path: "missing" }, { artifact_id: "art_D05_1" }, { line: 999 }, { line: 11 }].map((c) => ({
      comments: [{ ...line, ...c }]
    }))
  ])
    expect(invoke("reply", { ...feedback, ...changes })).toMatchObject({
      error: { code: "invalid_request" }
    });
  call("reply", { ...feedback, comments: [], attachments: [{ kind: "artifact", artifact_id: "art_D01_1" }] });
  expect(call("get_item", { item_id: feedback.item_id }).messages.at(-1)?.attachments).toHaveLength(1);
});

it("非表示を期限後に戻すときも、提案と確認、未読、最近の順を戻し、決まりは残す", () => {
  const { call, advance, invoke, events } = fixture();
  const key = { item_id: "itm_D03" };
  call("mark_read", key);
  call("mark_unread", key);
  const before = call("get_item", key);
  const recent = call("get_overview", {}).recent;
  const hidden = call("hide", { ...key, reason: "  この作業は不要  " });
  expect(events).toContainEqual({
    type: "world.changed",
    lists: { recent: call("get_overview", {}).recent }
  });
  expect(call("get_overview", {}).recent).not.toContain(key.item_id);
  advance(5000);
  expect(invoke("undo", { undo_id: hidden.undo!.id })).toMatchObject(timeout);
  call("hide", { item_id, reason: " " });
  expect(call("list_hidden", {}).items).toMatchObject([
    { item: { id: item_id }, reason: null, by: "user" },
    { item: { id: key.item_id }, reason: "この作業は不要", by: "user" }
  ]);
  call("unhide", key);
  expect(call("get_item", key)).toEqual(before);
  call("unhide", { item_id });
  expect(call("get_overview", {}).recent).toEqual(recent);
  expect(events).toContainEqual({ type: "world.changed", lists: { recent } });
  expect(call("list_rules", {}).rules).toContainEqual(hidden.learned);
  expect(call("search", { query: before.item.title }).items[0]?.item.id).toBe(key.item_id);
  expect(invoke("unhide", key)).toMatchObject({ error: { code: "duplicate" } });
  expect(invoke("unhide", { item_id: "bad" })).toMatchObject({ error: { code: "not_found" } });
});
it("隠しているあいだに届いた提案・1通・確認の期限切れを、戻すときに前の値で消さない", () => {
  const { call, db } = fixture();
  const key = { item_id: "itm_D03" };
  call("mark_read", key);
  call("hide", { ...key, reason: null });
  db.exec(`UPDATE requests SET state='expired' WHERE item_id='itm_D03';
    INSERT INTO proposals(id,item_id,question,state,created_at) VALUES ('prp_new','itm_D03','新しい問い','open',2);
    INSERT INTO messages(id,item_id,seq,author_kind,kind,body,comments,attachments,trust,failed,at)
    VALUES ('msg_new','itm_D03',99,'agent','report','続きです','[]','[]','local_workspace',0,1900000000000);
    UPDATE items SET ai_line='新しい一言' WHERE id='itm_D03'`);
  expect(call("unhide", key).item).toMatchObject({
    state: "needs_decision",
    unread: true,
    ai_line: "新しい一言"
  });
  expect(call("get_item", key)).toMatchObject({ proposal: { id: "prp_new" }, request: null });
});
it("決まりが隠した案件は理由を出さず、復元記録がなくても判断待ちに戻す", () => {
  const { call, db, invoke } = fixture();
  const key = { item_id };
  const sent = call("reply", { ...feedback, choice: call("get_item", { item_id: "itm_P02" }).run!.choice });
  call("undo", { undo_id: sent.undo!.id });
  db.exec(`UPDATE items SET state='hidden' WHERE id='itm_D04';
    INSERT INTO decisions(id,item_id,kind,decided_by,reply_text,at,commit_at)
    VALUES ('dec_auto','itm_D04','hide','policy','自動',1,1)`);
  expect(call("list_hidden", {}).items).toMatchObject([{ item: { id: item_id }, by: "rule", reason: null }]);
  expect(call("unhide", key).item.state).toBe("needs_decision");
  expect(call("get_item", key).decision).toBeNull();
  expect(invoke("unhide", { item_id: sent.new_item_id })).toMatchObject({ error: { code: "not_found" } });
  const hidden = call("hide", { ...key, reason: "非表示" });
  call("unhide", key);
  expect(invoke("undo", { undo_id: hidden.undo!.id })).toMatchObject(timeout);
  expect(call("list_hidden", {}).items).toEqual([]);
});
