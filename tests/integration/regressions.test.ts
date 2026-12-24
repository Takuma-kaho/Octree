import { expect, it } from "vitest";
import { fixture } from "./fixture";

const person = { target: "佐藤 美咲", kind: "send_reply", connector_id: "con_01" } as const;

it("同じ相手でも別アカウントの許可は引き継がない", () => {
  const { db, call } = fixture();
  db.exec(
    "INSERT INTO connectors(id,service,account_label,state,enabled,feed,agents_allowed) VALUES ('con_alt','gmail','personal','connected',1,'reply',1)"
  );
  call("set_policy", { ...person, connector_id: "con_alt", level: "direct" });
  expect(call("get_item", { item_id: "itm_D04" }).sending).toMatchObject({ level: "human_first", streak: 5 });
});
it("先に聞くへ変更すると自動返信だけを下書きに戻す", () => {
  const { call, advance, events, db } = fixture();
  call("set_policy", { ...person, level: "grace" });
  call("decide", { item_id: "itm_D04", option_id: "opt_D04_1", draft_body: null });
  advance(12000);
  const [send] = call("get_overview", {}).waiting_sends;
  if (!send) throw Error("送信待ちがない");
  expect(call("set_policy", { ...person, level: "human_first" }).returned_item_ids).toEqual([send.item_id]);
  expect(call("get_item", { item_id: send.item_id })).toMatchObject({
    item: { state: "needs_decision" },
    draft: { body: send.body },
    decision: null
  });
  expect(events).toContainEqual({
    type: "send.ended",
    outbound_id: send.outbound_id,
    item_id: send.item_id,
    result: "returned"
  });
  expect(db.prepare("SELECT op FROM logs WHERE target_id=?").get(send.outbound_id)?.op).toBe(
    "send_cancelled"
  );
  advance(30000);
  expect(db.prepare("SELECT state FROM outbound WHERE item_id=?").get(send.item_id)?.state).toBe("cancelled");
  expect(db.prepare("SELECT count(*) n FROM demo_deliveries").get()?.n).toBe(1);
});
it("半角カナの濁点を合わせ、元の文字位置で返す", () => {
  const { call } = fixture();
  expect(call("search", { query: "ｱﾌﾟﾘ" }).items[0]).toMatchObject({
    item: { id: "itm_C02" },
    title_ranges: [[0, 3]]
  });
  call("save_draft", { item_id: "itm_D04", body: "例：ｱﾌﾟﾘ" });
  expect(call("search", { query: "あぷり" }).items.find((x) => x.item.id === "itm_D04")?.excerpt).toEqual({
    text: "例：ｱﾌﾟﾘ",
    ranges: [[2, 6]]
  });
});
it("段階変更の記録が失敗したら取り消しも通知も確定しない", () => {
  const { call, invoke, advance, db, events } = fixture();
  call("set_policy", { ...person, level: "grace" });
  call("decide", { item_id: "itm_D04", option_id: "opt_D04_1", draft_body: null });
  advance(12000);
  const send = call("get_overview", {}).waiting_sends[0]!;
  const size = events.length;
  db.exec(
    "CREATE TRIGGER fail_policy BEFORE INSERT ON logs WHEN NEW.op='set_policy' BEGIN SELECT RAISE(ABORT,'test'); END"
  );
  expect(invoke("set_policy", { ...person, level: "human_first" }).ok).toBe(false);
  expect(events).toHaveLength(size);
  expect(call("get_overview", {}).waiting_sends).toEqual([send]);
  expect(call("get_item", { item_id: send.item_id }).sending?.level).toBe("grace");
});

it("連続回数は同じ相手でもアカウントごとに数える", () => {
  const { db, call } = fixture();
  const item_id = "itm_D04";
  const streak = () => call("get_item", { item_id }).sending?.streak;
  expect(streak()).toBe(5);
  db.exec(`INSERT INTO connectors(id,service,account_label,state,enabled,feed,agents_allowed)
    VALUES ('con_alt','gmail','personal','connected',1,'reply',1);
    UPDATE items SET connector_id='con_alt' WHERE id='itm_D04';
    UPDATE options SET connector_id='con_alt' WHERE id='opt_D04_1'`);
  expect(streak()).toBe(0);
  call("decide", { item_id, option_id: "opt_D04_1", draft_body: null });
  expect(streak()).toBe(1);
  db.exec("UPDATE items SET connector_id='con_01' WHERE id='itm_D04'");
  expect(streak()).toBe(5);
});
