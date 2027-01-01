import { OPS } from "@shared/ops";
import { it, expect, onTestFinished } from "vitest";
import { incoming } from "../../app/main/connectors/testing/fake";
import type { Sorted } from "../../app/main/connectors/types";
import { createBackend } from "../../app/main/ops/entry";
import { applySorted, matchRules, readsWithAi } from "../../app/main/ops/sorting";
import { getItem, type Context } from "../../app/main/ops/context";
import { all, id, insert, one, run, transaction, update } from "../../app/main/db";
import { setPolicy } from "../../app/main/db/policies";
import { changeSettings } from "../../app/main/db/settings";
import { reviewWaiting } from "../../app/main/ops/outbox";

const item = "itm_D04";
const sorted: Sorted = {
  need: "reply",
  line: "Confirm receipt",
  priority: "medium",
  draft: "Thank you!",
  routine: true,
  rule_ids: [],
  project_id: null
};
function fixture(level: "grace" | "direct" | "human_first" = "grace") {
  let now = 1800000000000;
  const b = createBackend({ clock: () => now });
  onTestFinished(() => b.close());
  const { db } = b;
  const ctx: Context = {
    db,
    now,
    opId: id("op"),
    caller: { actor: "system" },
    route: { result: "allow" },
    events: []
  };
  const x = incoming("a", "Hello");
  x.reply!.to[0]!.address = x.messages[0]!.from.address = "misaki@minato.example";
  update(db, "items", item, { external_id: x.id, priority_source: "ai", project_id: null });
  insert(db, "conversations", { item_id: item, connector_id: "con_01", external_id: x.id, reply: x.reply });
  setPolicy(db, { connector_id: "con_01", target: "佐藤 美咲", kind: "send_reply", level }, now);
  function apply(result: Sorted | null = sorted) {
    transaction(db, () => applySorted(ctx, item, x, result));
    return getItem(db, item);
  }
  const draft = () => one(db, "SELECT * FROM messages WHERE item_id=? AND kind='draft'", item);
  const send = () => one(db, "SELECT * FROM outbound WHERE item_id=?", item);
  return {
    apply,
    db,
    x,
    ctx,
    b,
    draft,
    send,
    tick: () => {
      now += 30001;
      b.tick();
    }
  };
}
it.each(["grace", "direct"] as const)("任せた返信を%sで送る", (level) => {
  const { apply, db, send, tick, ctx } = fixture(level);
  expect(apply().state).toBe("in_progress");
  expect(send()).toMatchObject({
    state: "waiting",
    level,
    send_after: ctx.now + (level === "direct" ? 0 : 30000)
  });
  expect(one(db, "SELECT * FROM runs WHERE id=?", send()!.run_id!)).toMatchObject({
    started_by: "automation",
    trust: "external_untrusted"
  });
  tick();
  expect(send()?.state).toBe("sent");
  expect(one(db, "SELECT state FROM runs WHERE id=?", send()!.run_id!)?.state).toBe("succeeded");
});
it.each(["to", "cc", "reply-to", "account", "body", "draft", "agents"] as const)(
  "S9、S13 待つ間の変更で下書きに戻す %s",
  (change) => {
    const { db, x, apply, ctx, draft, send } = fixture();
    apply();
    const reply = x.reply!;
    if (change === "to") reply.to[0]!.address = "other@example.org";
    if (change === "cc") reply.cc.push({ address: "other@example.org", name: "Another" });
    if (change === "reply-to") reply.meta["Reply-To"] = "other@example.org";
    if (change === "account") update(db, "connectors", "con_01", { account_label: "another" });
    if (change === "agents") update(db, "connectors", "con_01", { agents_allowed: false });
    if (change === "draft") update(db, "messages", String(draft()!.id), { body: "Changed" });
    run(
      db,
      "UPDATE conversations SET reply=?,routine_body=?",
      JSON.stringify(reply),
      change === "body" ? "changed" : sorted.draft
    );
    expect(transaction(db, () => reviewWaiting(ctx))).toEqual([item]);
    expect(send()?.state).toBe("cancelled");
    expect(getItem(db, item).state).toBe("needs_decision");
    expect(draft()?.body).toBe(change === "draft" ? "Changed" : sorted.draft);
  }
);
it.each(["human_first", "recipient", "routine", "edited", "cc", "off"] as const)(
  "自動返信の対象外は下書きのまま %s",
  (reason) => {
    const { db, x, apply, send, draft, b } = fixture(reason === "human_first" ? reason : "grace");
    if (reason === "recipient") x.reply!.to[0]!.address = "new@example.org";
    if (reason === "cc") x.reply!.cc.push({ name: "new", address: "new@example.org" });
    if (reason === "edited") expect(b.call("save_draft", { item_id: item, body: "My text" }).ok).toBe(true);
    if (reason === "off") update(db, "connectors", "con_01", { agents_allowed: false });
    run(db, "UPDATE conversations SET reply=?", JSON.stringify(x.reply));
    expect(apply({ ...sorted, routine: reason !== "routine" }).state).toBe("needs_decision");
    expect(send()).toBeUndefined();
    expect(draft()?.body).toBe(reason === "edited" ? "My text" : sorted.draft);
  }
);
it("送り主だけの優先度を先に当て、理由つきの非表示は回答を待つ", () => {
  const { db, x, apply, b } = fixture();
  for (const kind of ["hide", "priority"]) {
    insert(db, "rules", {
      id: "rule_" + kind,
      kind,
      source: kind === "hide" ? "hide_reason" : "priority_change",
      state: "active",
      condition: { sender: "佐藤 美咲", ...(kind === "hide" ? { reason: "ads" } : {}) },
      effect: { priority: "low" },
      text: "test",
      origin: "test",
      created_at: 1800000000000,
      hits: 0
    });
  }
  expect(matchRules(db, x)).toEqual({ hide: false, rule_ids: ["rule_priority"], priority: "low" });
  expect(apply(null)).toMatchObject({
    priority: "low",
    priority_source: "learned",
    reason: "reply_needed",
    ai_line: null
  });
  expect(apply({ ...sorted, need: "none", rule_ids: ["rule_hide", "rule_hide"] })).toMatchObject({
    state: "hidden",
    priority: "low",
    reason: "maybe"
  });
  expect(one(db, "SELECT hits FROM rules WHERE id='rule_hide'")?.hits).toBe(1);
  const result = b.call("list_hidden", {});
  expect(
    result.ok && OPS.list_hidden.output.parse(result.value).items.find((r) => r.item.id === item)?.by
  ).toBe("rule");
});
it("手動の優先度を維持し、振り分けの設定に従う", () => {
  const { db, apply } = fixture("human_first");
  update(db, "items", item, { priority: "high", priority_source: "user" });
  changeSettings(db, { auto_sort: false }, 1);
  expect(apply({ ...sorted, project_id: "prj_01" })).toMatchObject({ priority: "high", project_id: null });
  changeSettings(db, { auto_sort: true }, 2);
  expect(apply({ ...sorted, project_id: "prj_01" }).project_id).toBe("prj_01");
});
it("GitHubの下書きを送る操作と承認を分ける。返信不可なら完了のみ", () => {
  const { db, apply, x } = fixture();
  update(db, "items", item, { source: "github" });
  x.kind = "review";
  apply();
  const options = () =>
    all(
      db,
      "SELECT o.* FROM proposals p JOIN options o ON p.id=o.proposal_id WHERE p.item_id=? AND p.state='open' ORDER BY seq",
      item
    );
  expect(options()).toMatchObject([
    { next_kind: "send_reply" },
    { action: "approve", next_kind: "comment", result_text: "Approved" },
    { label: "Write it myself" }
  ]);
  x.reply = null;
  apply(null);
  expect(options()).toMatchObject([{ label: "Mark done" }]);
});
it("英語の非表示ルールも取り込み前に区別できる", () => {
  const { db, b, x, apply } = fixture("human_first");
  run(db, "UPDATE rules SET state='paused'");
  const saved = b.call("save_rule", { id: null, text: "Hide newsletters", enabled: true });
  if (!saved.ok) throw Error(saved.error.code);
  const rule = OPS.save_rule.output.parse(saved.value).rule;
  const answer = { ...sorted, need: "none" as const, draft: null, rule_ids: [rule.id] };
  expect(matchRules(db, x, "con_01", "gmail", answer).hide).toBe(true);
  expect(apply(answer).state).toBe("hidden");
});
it("Slackは本人とのDMだけに自動返信し、チャンネルには下書きだけを用意する", () => {
  const { db, x, apply, send, draft } = fixture("direct");
  update(db, "items", item, { source: "slack" });
  update(db, "connectors", "con_01", { service: "slack" });
  const reply = x.reply!;
  reply.meta = { channel: "C123", thread_ts: "12.3" };
  reply.to[0]!.name = "#release";
  run(db, "UPDATE conversations SET reply=?,external_id='C123:12.3'", JSON.stringify(reply));
  expect(apply().state).toBe("needs_decision");
  expect(draft()?.send_label).toBe("Reply in #release");
  reply.meta = { channel: "D123", thread_ts: "" };
  reply.to[0]!.name = "佐藤 美咲";
  run(db, "UPDATE conversations SET reply=?,external_id='D123:dm'", JSON.stringify(reply));
  apply();
  expect(send()?.state).toBe("waiting");
});

it("中身の決まりは仕分けで選んだメールにだけ当て、編集後は回答の高さを使う。CIの失敗は読まない", () => {
  const { db, x, apply, b } = fixture();
  run(db, "UPDATE rules SET state='paused'");
  update(db, "rules", "lrn_03", {
    state: "active",
    condition: { topic: "本番の不具合", items: ["a", "b"] },
    text: "「本番の不具合」は「高」"
  });
  expect(readsWithAi(db, { ...x, kind: "ci" }, "con_01", "gmail")).toBe(false);
  expect(matchRules(db, x).priority).toBeNull();
  const result = { ...sorted, priority: "low" as const, rule_ids: ["lrn_03"], routine: false };
  expect(apply(result)).toMatchObject({ priority: "high", priority_source: "learned" });
  expect(
    b.call("save_rule", { id: "lrn_03", text: "「本番の不具合」は「低」", enabled: true })
  ).toMatchObject({ value: { rule: { kind: "priority" } } });
  expect(matchRules(db, x, undefined, undefined, result).priority).toBe("low");
});
