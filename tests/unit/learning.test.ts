import { expect, it } from "vitest";
import { all, insert, run } from "../../app/main/db";
import { prioritySenders } from "../../app/main/db/migrations/027-priority-senders";
import { fixture } from "../integration/fixture";

it("同じ人を同じ高さに2回変えると学習し、取り消すと回数も戻る", () => {
  const { call } = fixture();
  const a = { item_id: "itm_D04", priority: "urgent" } as const;
  const b = { ...a, item_id: "itm_C01" };
  expect(call("set_priority", a).learned).toBeNull();
  const second = call("set_priority", b);
  expect(second.learned).toMatchObject({
    text: "佐藤 美咲 arrives as Urgent",
    origin: "Changed to Urgent twice"
  });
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
  call("set_setting", { changes: { language: "ja" } });
  for (let n = 0; n < 4; n++) {
    db.prepare(
      `INSERT INTO requests(id,item_id,run_id,kind,detail,engine_options,state,answer,answered_by,created_at)
 SELECT ?,item_id,run_id,kind,detail,engine_options,'answered','allow_once','user',created_at-? FROM requests WHERE id='req_01'`
    ).run("old_" + n, n + 1);
  }
  const answer = call("answer_request", { item_id: "itm_D03", request_id: "req_01", option_id: "opt_D03_1" });
  expect(call("list_rules", {}).rules[0]).toMatchObject({
    source: "decision_history",
    text: "npm install sharpの確認には「今回だけ許可」をすすめる",
    origin: "5回中5回「今回だけ許可」"
  });
  call("undo", { undo_id: answer.undo!.id });
  expect(call("list_rules", {}).rules).toHaveLength(4);
});

it.each([
  ["ja", "佐藤 美咲さんは「高」で届く", "2回「高」に変えた"],
  ["en", "佐藤 美咲 arrives as High", "Changed to High twice"],
  ["fr", "佐藤 美咲 arrives as High", "Changed to High twice"]
] as const)("学習時の言語（%s）で優先度と理由を書き、書き直しても種類を保つ", (language, text, origin) => {
  const { call } = fixture();
  const key = { item_id: "itm_D04" };
  call("set_priority", { ...key, priority: "low" });
  call("set_priority", { ...key, priority: "high" });
  call("set_priority", { ...key, priority: "low" });
  call("set_setting", { changes: { language } });
  const { learned } = call("set_priority", { ...key, priority: "high" });
  expect(learned).toMatchObject({ text, origin });
  expect(call("save_rule", { id: null, text, enabled: true }).rule.kind).toBe("priority");
  expect(call("hide", { ...key, reason: "自分の言葉" }).learned).toMatchObject({
    text: "自分の言葉",
    origin:
      language === "ja"
        ? "「トップの写真を差し替えたい」を非表示にしたときの理由"
        : "Your reason for hiding “トップの写真を差し替えたい”"
  });
});

it("27版で送り主のないアプリ名の決まりと回数だけを外す", () => {
  const { db } = fixture();
  run(db, "UPDATE items SET sender_name='Codex' WHERE id='itm_D04'");
  for (const [id, name, origin] of [
    ["old", "Antigravity", "itm_D01"],
    ["app", "Gmail", "itm_D01"],
    ["gone", "Grok", null],
    ["notice", "GitHub", null],
    ["real", "Codex", "itm_D04"],
    ["same", "Codex", "itm_D01"],
    ["edited", "OpenCode", null],
    ["written", "X", null]
  ] as const) {
    insert(db, "rules", {
      id,
      kind: "priority",
      source: id === "written" ? "written" : "priority_change",
      state: "active",
      text: name,
      origin: name,
      origin_item_id: origin,
      condition: id === "edited" ? { text: name } : { sender: name },
      effect: { priority: "high" },
      created_at: 1,
      hits: 0
    });
    run(db, "INSERT OR IGNORE INTO learning_counts VALUES(?,2)", JSON.stringify(["priority", name, "high"]));
  }
  db.exec(prioritySenders);
  expect(all(db, "SELECT id FROM rules WHERE state='deleted' ORDER BY id").map((r) => r.id)).toEqual([
    "app",
    "gone",
    "old",
    "same"
  ]);
  expect(
    all(
      db,
      "SELECT json_extract(key,'$[1]') name FROM learning_counts WHERE json_extract(key,'$[0]')='priority' ORDER BY name"
    ).map((r) => r.name)
  ).toEqual(["Codex", "GitHub", "OpenCode", "X"]);
});
