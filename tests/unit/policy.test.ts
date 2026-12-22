import { it, expect } from "vitest";
import { route, selectRule, type Context, type Rule, type Action } from "../../app/main/policy";
import { OPS } from "@shared/ops";
const action: Action = {
  op: "reply",
  kind: "send_reply",
  target: "A",
  connector_id: "01",
  project_id: "p",
  trust: "external_untrusted",
  original: { connector_id: "01", target: "A", unchanged: true }
};
const rule: Rule = { ...action, id: "pol", level: "direct", covers_untrusted: true };
const context: Context = {
  caller: { actor: "agent", id: "r", permission: "edits", trust: "user" },
  definition: OPS.reply,
  connector: { id: "01", state: "connected", enabled: true, agents_allowed: true },
  action,
  rules: [rule]
};
it("名指しの例外は宛先やアカウントが変わると使えない", () => {
  for (const change of [{ target: "B" }, { connector_id: "02" }, { unchanged: false }]) {
    expect(
      route({ ...context, action: { ...action, original: { ...action.original!, ...change } } }, () => true)
        .result
    ).toBe("human_first");
  }
  expect(route({ ...context, rules: [{ ...rule, connector_id: "02" }] }, () => true).result).toBe(
    "human_first"
  );
});
it("見立ての失敗、曖昧な設定、壊れた設定は人に戻す", () => {
  for (const review of [
    undefined,
    () => false,
    () => {
      throw Error();
    }
  ])
    expect(route(context, review).result).toBe("human_first");
  for (const rules of [
    [],
    [rule, rule],
    [{ ...rule, connector_id: null }],
    [{ ...rule, covers_untrusted: false }]
  ])
    expect(route({ ...context, rules }, () => true).result).toBe("human_first");
  expect(
    route(
      {
        ...context,
        rules: [
          rule,
          { ...rule, id: "second", level: "grace" },
          { ...rule, target: null, level: "human_first" }
        ]
      },
      () => true
    ).result
  ).toBe("grace");
});
it("権限を上げるスレッドと無効な接続を断る", () => {
  expect(route({ ...context, definition: OPS.reply_thread, thread_permission: "full" })).toMatchObject({
    code: "over_limit"
  });
  expect(
    route({
      ...context,
      definition: OPS.start_thread,
      caller: { actor: "other_app", level: "work", id: "cli" },
      permission: "auto",
      default_permission: "ask"
    })
  ).toMatchObject({ code: "over_limit" });
  expect(route({ ...context, connector: null })).toMatchObject({ code: "not_allowed" });
});

it("任せる行の選択時にアカウントと相手をそれぞれ照合する", () => {
  expect(selectRule(action, [rule])?.id).toBe(rule.id);
  expect(selectRule(action, [{ ...rule, connector_id: "02" }])).toBeNull();
  expect(selectRule(action, [{ ...rule, target: "B" }])).toBeNull();
});
