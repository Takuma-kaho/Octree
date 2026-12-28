import { expect, it } from "vitest";
import type { Repeat } from "@shared/model/world";
import type { OpInput } from "@shared/ops";
import { all, one } from "../../app/main/db";
import { inputHash } from "../../app/main/db/receipts";
import { fixture } from "./fixture";

const choice = {
  engine: "claude_code",
  model: "Opus 5.5",
  permission: "auto",
  effort: "medium",
  speed: "standard"
} as const;
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const image = { kind: "image", name: "画面.png", mime: "image/png", data: png } as const;
const thread: OpInput<"start_thread"> = {
  text: "予約のエラーを直して",
  choice,
  folder_id: null,
  project_id: null,
  separate_copy: true,
  priority: null,
  repeat: null,
  match_text: null,
  mode: "ask_first",
  attachments: []
};

it("頼んだ文と返信に付けたものが、その1通と、流れてくるできごとの両方に入る", () => {
  const { call, events } = fixture();
  const { item } = call("start_thread", { ...thread, attachments: [image] });
  const view = { kind: "image", name: "画面.png", src: expect.stringMatching(/^file:.+\.png$/) as string };
  expect(call("get_item", { item_id: item.id }).messages[0]?.attachments).toEqual([view]);
  const reply = call("reply_thread", { item_id: item.id, body: "これも", attachments: [image], choice });
  expect(reply.message.attachments).toEqual([view]);
  const sent = events.flatMap((e) => (e.type === "thread.message" ? [e.message] : []));
  expect(sent.map((m) => m.attachments.length)).toEqual([1, 1]);

  // 判断待ちの案件への返信は、ファイルを成果物として持つ
  call("reply", { item_id: "itm_D01", body: "この画面で", attachments: [image], choice });
  expect(call("get_item", { item_id: "itm_D01" }).messages.at(-1)?.attachments).toEqual([view]);
});

it("くり返しを付けて始めると、案件と自動の作業がつながり、条件の文も残る", () => {
  const { call } = fixture();
  const repeat: Repeat = { kind: "similar", days: [], date: null, every: null, time: null };
  const { item, automation } = call("start_thread", {
    ...thread,
    repeat,
    match_text: "予約のメールが来たとき"
  });
  expect(automation).toMatchObject({ first_item_id: item.id, match_text: "予約のメールが来たとき" });
  expect(call("get_item", { item_id: item.id }).automation_id).toBe(automation?.id);
});

it("待っている送信は、知らせに付いた undo_id で止められる", () => {
  const { call, events, advance } = fixture();
  const { sending, proposal } = call("get_item", { item_id: "itm_D04" });
  call("set_policy", {
    connector_id: "con_01",
    target: sending?.target ?? null,
    kind: "send_reply",
    level: "grace"
  });
  call("decide", { item_id: "itm_D04", option_id: proposal?.options[0]?.id ?? "", draft_body: null });
  advance(4000);
  advance(12000);
  const waiting = events.find((e) => e.type === "send.waiting");
  if (!waiting) throw Error("次のメールが届いていない");
  expect(call("get_overview", {}).waiting_sends).toEqual([waiting.send]);
  expect(call("undo", { undo_id: waiting.send.undo_id }).item).toMatchObject({
    id: waiting.send.item_id,
    state: "needs_decision"
  });
  expect(call("get_overview", {}).waiting_sends).toEqual([]);
});

it("設定は変えたものだけを残し、ほかは今のはじめの値で補う", () => {
  const { call, db } = fixture();
  const model = { engine: "codex", model: "GPT-5.5", effort: "high", speed: "fast" } as const;
  expect(call("get_overview", {}).settings.default_model.engine).toBe("claude_code");
  expect(call("set_setting", { changes: { default_model: model } }).settings.default_model).toEqual(model);
  expect(all(db, "SELECT key FROM settings ORDER BY key").map((r) => r.key)).toEqual([
    "default_model",
    // 見本だけは、束ねずに始める
    "group_by",
    "language"
  ]);
});

it("鍵の欄は、くらべるための目印にも残さない", () => {
  const { invoke, db } = fixture();
  const input = { service: "slack", method: "api_key", fields: { token: "token-aaaa" } };
  expect(invoke("connect", input, { actor: "user" }, "op_key").ok).toBe(true);
  const saved = one(db, "SELECT input_hash FROM op_receipts WHERE op_id='op_key'")?.input_hash;
  expect(saved).toBe(inputHash({ ...input, fields: { token: "token-bbbb" } }));
  expect(saved).not.toBe(inputHash({ ...input, service: "x" }));
});

it("エンジンを調べると、調べた時刻が変わる。アプリの版と受け付け口の住所も返る", () => {
  const { call, advance } = fixture();
  // 見本では、開く1分前に調べたことにする（画面の「Checked 1m ago」）
  const { engines, now } = call("get_overview", {});
  expect(now - (engines[0]?.checked_at ?? 0)).toBe(60000);
  advance(60000);
  expect(call("check_engines", {}).engines[0]?.checked_at).toBe(now + 60000);
  const { version, latest } = call("check_app_update", {});
  expect(latest).toBe(version);
  expect(call("connect_app", { kind: "cursor" }).endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
});

it.each([1, 28, "last"] as const)("毎月 %s 日の自動の作業を作れて、同じ日にちが返る", (date) => {
  const { call } = fixture();
  const repeat: Repeat = { kind: "monthly", days: [], date, every: null, time: "9:00" };
  const { automation } = call("save_automation", {
    id: null,
    text: "請求書を作る",
    attachments: [],
    keep_attachments: [],
    repeat,
    match_text: null,
    mode: "ask_first",
    choice,
    project_id: null,
    enabled: true
  });
  expect(automation.repeat).toEqual(repeat);
});

it("取り込み待ち・返信の下書き・報告だけを、まとめて決められる印つきで返す", () => {
  const { call, db } = fixture();
  const batch = (item_id: string) => call("get_item", { item_id }).item.batch;
  expect(batch("itm_D01")).toEqual({ kind: "merge", option_id: "opt_D01_1" });
  expect(batch("itm_D04")).toMatchObject({ kind: "draft" });
  expect(batch("itm_W01")).toEqual({ kind: "report", option_id: null });
  // 選ぶもの、許可を聞いているもの、もう決めたものは束ねない
  expect([batch("itm_D02"), batch("itm_D03"), batch("itm_P01")]).toEqual([null, null, null]);
  db.exec(
    "UPDATE options SET rsvp='accepted' WHERE proposal_id IN (SELECT id FROM proposals WHERE item_id='itm_D04')"
  );
  expect(batch("itm_D04")).toBeNull();
  call("decide", { item_id: "itm_D01", option_id: "opt_D01_1", draft_body: null });
  expect(batch("itm_D01")).toBeNull();
  expect(call("get_item", { item_id: "itm_D01" }).picks).toMatchObject([{ label: "Merge it" }]);
});
