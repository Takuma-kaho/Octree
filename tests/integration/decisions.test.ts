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
  advance(3999);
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
  advance(6000);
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
  advance(4000);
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
