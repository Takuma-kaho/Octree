import { expect, it } from "vitest";
import { one } from "../../app/main/db";
import { saveDraft } from "../../app/main/db/items";
import { identify, itemTrust } from "../../app/main/db/access";
import { createBackend } from "../../app/main/ops/entry";
import { fixture } from "./fixture";

const agent = { actor: "agent", id: "run_P01" } as const;
const app = { actor: "other_app", id: "cli_01" } as const;
const item_id = "itm_D04";
const mine = { item_id, body: "本人が書いた返事" };
const replacement = { item_id, body: "エージェントの提案", attachments: [], choice: null };

it.each([agent, app])(
  "$actor が持ち込んだ外部の印を手元の案件でも保存し、書き直しても強くしない",
  (caller) => {
    const { db, call, invoke } = fixture();
    const item = call("get_item", { item_id: "itm_D01" }).item;
    expect(itemTrust(db, item.id)).toBe("local_workspace");
    if (caller.actor === "agent") expect(invoke("get_item", { item_id }, agent).ok).toBe(true);
    const source = identify(db, caller, 1)!;
    saveDraft(db, item, "外部からの文", 1, source);
    expect(itemTrust(db, item.id)).toBe("external_untrusted");
    saveDraft(db, item, "手元で修正", 2, { actor: "user" });
    expect(itemTrust(db, item.id)).toBe("external_untrusted");
  }
);

it("既存の下書きにも書き手と案件の弱い方の印を引き継ぐ", () => {
  const { db, invoke } = fixture();
  db.exec("UPDATE messages SET trust='local_workspace' WHERE item_id='itm_D04'");
  expect(invoke("save_draft", replacement, app).ok).toBe(true);
  const trust = () => one(db, "SELECT trust FROM messages WHERE item_id=? AND kind='draft'", item_id)?.trust;
  expect(trust()).toBe("external_untrusted");
  db.exec(
    "UPDATE messages SET trust='local_workspace' WHERE item_id='itm_D04' AND kind='draft'; UPDATE messages SET trust='external_untrusted' WHERE item_id='itm_D04' AND kind!='draft'"
  );
  expect(invoke("save_draft", mine).ok).toBe(true);
  expect(trust()).toBe("external_untrusted");
});

it.each(["itm_D01", "itm_D07"])("%s で返信先のない下書きを作らせない", (item_id) => {
  const { call, invoke } = fixture();
  const result = invoke("save_draft", { item_id, body: "確認" });
  expect(result).toMatchObject({ ok: false, error: { code: "invalid_request" } });
  if (!result.ok) expect(result.error.hint).toMatch(/recipient/i);
  expect(call("get_item", { item_id }).draft).toBeNull();
});

it("古い下書きの宛先が空でも返信先の名前を表示して送る", () => {
  const { call, db } = fixture();
  db.exec(`UPDATE messages SET "to"='' WHERE item_id='itm_D04' AND kind='draft'`);
  expect(call("reply", replacement).item.ai_line).toBe("Sent to 佐藤 美咲");
  expect(one(db, 'SELECT "to" FROM outbound WHERE item_id=?', item_id)?.to).toBe("佐藤 美咲");
});

it.each(["save_draft", "reply", "decide"] as const)("%s で本人の下書きを上書きせず理由を返す", (op) => {
  const { call, invoke, events } = fixture();
  call("save_draft", mine);
  const n = events.length;
  const input =
    op === "decide" ? { item_id, option_id: "opt_D04_1", draft_body: replacement.body } : replacement;
  const result = invoke(op, input, agent);
  expect(result).toMatchObject({ ok: false, error: { code: "not_allowed" } });
  if (!result.ok) expect(result.error.hint).toMatch(/user/i);
  expect(call("get_item", { item_id }).draft?.body).toBe(mine.body);
  expect(events).toHaveLength(n);
});

it("本人が新しく書いた下書きは自動送信でも上書きできない", () => {
  const backend = createBackend({ review: () => true });
  try {
    const { call, db } = backend;
    db.exec("DELETE FROM messages WHERE item_id='itm_D04' AND kind='draft'");
    expect(call("save_draft", mine).ok).toBe(true);
    expect(
      call("set_policy", { connector_id: "con_01", kind: "send_reply", target: "佐藤 美咲", level: "direct" })
        .ok
    ).toBe(true);
    expect(call("reply", replacement, agent)).toMatchObject({ ok: false, error: { code: "not_allowed" } });
    expect(call("get_item", { item_id })).toMatchObject({
      value: { draft: { body: mine.body }, decision: null }
    });
    expect(one(db, "SELECT 1 FROM outbound WHERE item_id=?", item_id)).toBeUndefined();
  } finally {
    backend.close();
  }
});

it("AIの提案同士は本人が編集するまで更新できる", () => {
  const { invoke, call } = fixture();
  expect(invoke("save_draft", replacement, agent).ok).toBe(true);
  expect(invoke("reply", { ...replacement, body: "提案を修正" }, agent)).toMatchObject({
    ok: true,
    value: { status: "waiting_for_user" }
  });
  expect(call("get_item", { item_id }).draft?.body).toBe("提案を修正");
});

it("名指し許可でも下書きの宛先が元の相手と違えば自動送信しない", () => {
  const backend = createBackend({ review: () => true });
  try {
    const { call, db } = backend;
    expect(
      call("set_policy", { connector_id: "con_01", kind: "send_reply", target: "佐藤 美咲", level: "direct" })
        .ok
    ).toBe(true);
    db.exec(`UPDATE messages SET "to"='other@example.org' WHERE kind='draft' AND item_id='itm_D04'`);
    expect(call("reply", replacement, agent)).toMatchObject({
      ok: true,
      value: { status: "waiting_for_user" }
    });
    expect(one(db, "SELECT 1 FROM outbound WHERE item_id=?", item_id)).toBeUndefined();
  } finally {
    backend.close();
  }
});
