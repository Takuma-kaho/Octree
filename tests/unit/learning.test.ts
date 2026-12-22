import { expect, it } from "vitest";
import { fixture } from "../integration/fixture";

it("同じ人を同じ高さに2回変えると学習し、取り消すと回数も戻る", () => {
  const { call } = fixture();
  const a = { item_id: "itm_D04", priority: "urgent" } as const;
  const b = { ...a, item_id: "itm_C01" };
  expect(call("set_priority", a).learned).toBeNull();
  const second = call("set_priority", b);
  expect(second.learned?.text).toBe("佐藤 美咲 のものは Urgent にする");
  expect(call("list_rules", {}).rules).toHaveLength(5);
  call("undo", { undo_id: second.undo!.id });
  expect(call("list_rules", {}).rules).toHaveLength(4);
  expect(call("set_priority", b).learned?.source).toBe("priority_change");
});
it("隠した理由の学習と取り消し、学習オフでは決まりを増やさない", () => {
  const { call } = fixture();
  const item_id = "itm_D04";
  const hidden = call("hide", { item_id, reason: "  広告  " });
  expect(hidden.learned?.text).toBe("広告");
  expect(call("search", { query: "トップの写真" }).items).toEqual([]);
  call("undo", { undo_id: hidden.undo!.id });
  expect(call("list_rules", {}).rules).toHaveLength(4);
  call("set_setting", { changes: { learn: false } });
  for (const id of [item_id, "itm_C01"]) call("set_priority", { item_id: id, priority: "urgent" });
  expect(call("hide", { item_id, reason: "広告" }).learned).toBeNull();
  expect(call("list_rules", {}).rules).toHaveLength(4);
});
it("同じ確認に同じ答えが5回続くとおすすめを学習し、取り消しで戻す", () => {
  const { db, call } = fixture();
  for (let n = 0; n < 4; n++) {
    db.prepare(
      `INSERT INTO requests(id,item_id,run_id,kind,detail,engine_options,state,answer,answered_by,created_at)
 SELECT ?,item_id,run_id,kind,detail,engine_options,'answered','allow_once','user',created_at-? FROM requests WHERE id='req_01'`
    ).run("old_" + n, n + 1);
  }
  const answer = call("answer_request", { item_id: "itm_D03", request_id: "req_01", option_id: "opt_D03_1" });
  expect(call("list_rules", {}).rules[0]?.source).toBe("decision_history");
  call("undo", { undo_id: answer.undo!.id });
  expect(call("list_rules", {}).rules).toHaveLength(4);
});
