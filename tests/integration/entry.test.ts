import { OPS } from "@shared/ops";
import { expect, it } from "vitest";
import { fixture } from "./fixture";
import { createBackend } from "../../app/main/ops/entry";
import { one } from "../../app/main/db";

const item_id = "itm_D04";
const draft = { item_id, option_id: "opt_D04_1", draft_body: null };

it("入口は入力と呼び出し元を検査し、不正な操作を断る", () => {
  const { invoke, db } = fixture();
  const agent = { actor: "agent", id: "run_P01" } as const;
  const suggest = { actor: "other_app", id: "cli_01" } as const;
  expect(invoke("__proto__", {})).toMatchObject({ ok: false, error: { code: "invalid_request" } });
  expect(invoke("set_priority", { item_id, priority: "mid" })).toMatchObject({
    ok: false,
    error: { code: "invalid_request" }
  });
  expect(invoke("get_storage", {})).toMatchObject({ ok: true, value: { items: 0, logs: 0, settings: 0 } });
  expect(
    invoke(
      "set_policy",
      { connector_id: "con_01", target: "佐藤 美咲", kind: "send_reply", level: "direct", actor: "user" },
      agent
    )
  ).toMatchObject({ ok: false, error: { code: "human_only" } });
  expect(invoke("decide", draft, suggest)).toMatchObject({ ok: false, error: { code: "over_limit" } });
  expect(
    invoke("decide", { item_id: "itm_D03", option_id: "opt_D03_1", draft_body: null }, agent)
  ).toMatchObject({ ok: false, error: { code: "human_only" } });
  expect(invoke("get_item", { item_id: "itm_W02" }, agent)).toMatchObject({
    ok: false,
    error: { code: "not_allowed" }
  });
  expect(invoke("mark_done", { item_id }, agent)).toMatchObject({
    ok: false,
    error: { code: "not_allowed" }
  });
  expect(invoke("get_item", { item_id }, agent).ok).toBe(true);
  expect(one(db, "SELECT trust FROM runs WHERE id='run_P01'")?.trust).toBe("external_untrusted");
  expect(
    invoke("reply", { item_id, body: "確認してください", attachments: [], choice: null }, agent)
  ).toEqual({ ok: true, value: { status: "waiting_for_user", item_id } });
  expect(one(db, "SELECT 1 FROM outbound WHERE state='waiting'")).toBeUndefined();
});
it("同じ操作は一度だけ記録し、失敗時に変更も通知も残さない", () => {
  const { db, invoke, events } = fixture();
  const reply = { item_id, body: "秘密の内容 someone@example.org", attachments: [], choice: null };
  const a = invoke("reply", reply, undefined, "op_1");
  expect(a.ok).toBe(true);
  const n = events.length;
  expect(invoke("reply", reply, undefined, "op_1")).toEqual(a);
  expect(events).toHaveLength(n);
  expect(invoke("reply", reply)).toMatchObject({ ok: false, error: { code: "duplicate" } });
  const logs = db.prepare("SELECT * FROM logs").all();
  expect(logs).toHaveLength(1);
  expect(JSON.stringify(logs)).not.toMatch(/秘密|example|佐藤/);
  db.exec("CREATE TRIGGER reject_log BEFORE INSERT ON logs BEGIN SELECT RAISE(ABORT,'no'); END");
  expect(invoke("mark_done", { item_id: "itm_D01" }).ok).toBe(false);
  expect(events).toHaveLength(n);
  expect(one(db, "SELECT state FROM items WHERE id='itm_D01'")?.state).toBe("needs_decision");
});
it("通知中の再読み込みはコミット済みの値を見る", () => {
  const readings: boolean[] = [];
  const backend = createBackend({ emit: () => readings.push(!backend.db.isTransaction) });
  try {
    backend.call("mark_read", { item_id });
    expect(readings).toEqual([true]);
  } finally {
    backend.close();
  }
});
it("設定、移動、既読、検索、詳細、一覧、接続のお知らせ", () => {
  const { call, events } = fixture();
  expect(call("list_projects", {}).projects[0]?.folders).toHaveLength(2);
  expect(call("list_rules", {}).rules).toHaveLength(4);
  expect(call("set_view", { changes: { sort_to_decide: "oldest", show_fyi: false } }).settings.show_fyi).toBe(
    false
  );
  expect(call("set_setting", { changes: { language: "ja" } }).settings.language).toBe("ja");
  expect(call("move_to_project", { item_id, project_id: "prj_01" }).item.project_id).toBe("prj_01");
  expect(call("search", { query: "メモアプリ 佐藤" }).items[0]?.item.id).toBe(item_id);
  expect(call("mark_read", { item_id }).item.unread).toBe(false);
  expect(call("mark_unread", { item_id }).item.unread).toBe(true);
  expect(call("mark_project_read", { project_id: "prj_01" }).changed).toBeGreaterThan(0);
  expect(call("set_mode", { item_id: "itm_D01", mode: "background" }).item.mode).toBe("background");
  expect(call("get_artifact", { artifact_id: "art_D01_1" }).content.kind).toBe("code_change");
  expect(call("open_in_source", { item_id })).toEqual({});
  call("dismiss_notice", { notice_id: "con_04" });
  expect(call("get_overview", {}).notices).toEqual([]);
  const page = { state: null, project_id: null, cursor: null };
  const first = call("list_items", page);
  expect(first.items).toHaveLength(20);
  expect(call("list_items", { ...page, cursor: first.next_cursor }).items).toHaveLength(4);
  expect(events.some((e) => e.type === "settings.changed")).toBe(true);
});
it("送信の取り消しで10秒以内だけ元の値と経緯を復元する", () => {
  const { call, invoke, advance } = fixture();
  const before = call("get_item", { item_id });
  const sent = call("decide", draft);
  expect(call("get_item", { item_id }).sending?.streak).toBe(6);
  advance(9999);
  call("undo", { undo_id: sent.undo!.id });
  expect(call("get_item", { item_id })).toEqual(before);
  const edited = call("decide", { ...draft, draft_body: "修正しました" });
  expect(call("get_item", { item_id }).sending?.streak).toBe(0);
  expect(call("search", { query: "修正しました" }).items[0]?.item.id).toBe(item_id);
  advance(10000);
  expect(invoke("undo", { undo_id: edited.undo!.id })).toMatchObject({
    ok: false,
    error: { code: "timeout" }
  });
});
it("各提案の先頭の選択肢が本文どおり動き、取り消せる", () => {
  const { call } = fixture();
  for (const item of call("get_overview", {}).items.filter((i) => i.state === "needs_decision")) {
    const item_id = item.id;
    const before = call("get_item", { item_id });
    const first = before.proposal!.options[0]!;
    const option_id = first.id;
    const result =
      first.next_kind === "answer_request"
        ? call("answer_request", { item_id, request_id: before.request!.id, option_id })
        : call("decide", { item_id, option_id, draft_body: null });
    expect(result.item).toMatchObject({ state: first.next_state, ai_line: first.result_text });
    call("undo", { undo_id: result.undo!.id });
    expect(call("get_item", { item_id })).toEqual(before);
  }
});
it("エンジンを替えても同じ案件で続け、取り消すと前のエンジンに戻る", () => {
  const { call } = fixture();
  const before = call("get_item", { item_id: "itm_D01" });
  const result = call("reply", {
    item_id: "itm_D01",
    attachments: [],
    body: "続きをお願い",
    choice: { engine: "codex", model: "GPT-5.5", effort: "high", speed: "standard", permission: "auto" }
  });
  expect(result).toMatchObject({ route: "same_thread", new_item_id: null, item: { source: "codex" } });
  const after = call("get_item", { item_id: "itm_D01" });
  expect(after.run?.choice.engine).toBe("codex");
  expect(after.messages.map((m) => m.body)).toEqual([...before.messages.map((m) => m.body), "続きをお願い"]);
  call("undo", { undo_id: result.undo!.id });
  expect(call("get_item", { item_id: "itm_D01" })).toEqual(before);
  expect(call("get_overview", {}).items).toHaveLength(24);
  expect(call("reply_by_voice", { item_id: "itm_D01", body: "続きをお願い" }).item.state).toBe("in_progress");
});

it("読み取りはID付きでも本文・ログ・受け付け記録を残さず、再読時に最新の値を返す", () => {
  const { invoke, db } = fixture();
  const read = () => invoke("get_item", { item_id }, undefined, "op_read");
  expect(read().ok).toBe(true);
  expect(invoke("get_overview", {}).ok).toBe(true);
  expect(one(db, "SELECT 1 FROM logs")).toBeUndefined();
  expect(one(db, "SELECT 1 FROM op_receipts")).toBeUndefined();
  expect(invoke("save_draft", { item_id, body: "新しい文" }).ok).toBe(true);
  expect(read()).toMatchObject({ ok: true, value: { draft: { body: "新しい文" } } });
  expect(one(db, "SELECT 1 FROM op_receipts")).toBeUndefined();
});

it("引数が違う再試行は断り、照合用に本文を残さない", () => {
  const { invoke, db, call } = fixture();
  const body = "内容を記録しない";
  const first = invoke("save_draft", { item_id, body, op_id: "op_draft" });
  expect(first.ok).toBe(true);
  expect(invoke("save_draft", { body, item_id }, undefined, "op_draft")).toEqual(first);
  expect(invoke("save_draft", { item_id, body: "別の文" }, undefined, "op_draft")).toMatchObject({
    ok: false,
    error: { code: "duplicate" }
  });
  expect(call("get_item", { item_id }).draft?.body).toBe(body);
  expect(JSON.stringify(one(db, "SELECT * FROM op_receipts WHERE op_id='op_draft'"))).not.toContain(body);
});

it("同じ操作IDを別の作業や別の主体から再利用できない", () => {
  const { invoke } = fixture();
  const input = { item_id, priority: "high" };
  const agent = { actor: "agent", id: "run_P01" } as const;
  expect(invoke("set_priority", input, agent, "op_same").ok).toBe(true);
  expect(invoke("set_priority", input, { actor: "user" }, "op_user").ok).toBe(true);
  expect(invoke("set_priority", input, { actor: "system" }, "op_user")).toMatchObject({
    ok: false,
    error: { code: "duplicate" }
  });
  for (const caller of [{ actor: "agent", id: "run_D01" }, { actor: "user" }] as const) {
    expect(invoke("set_priority", input, caller, "op_same")).toMatchObject({
      ok: false,
      error: { code: "duplicate" }
    });
  }
});

it("ほかのアプリを許可しない設定は有効なアプリにも即時に効く", () => {
  const { call, invoke } = fixture();
  const read = () => invoke("get_item", { item_id }, { actor: "other_app", id: "cli_01" });
  expect(read().ok).toBe(true);
  call("set_setting", { changes: { allow_other_apps: false } });
  expect(read()).toMatchObject({ ok: false, error: { code: "not_allowed" } });
});

it.each(["list_items", "search"] as const)("%s はAI利用をオフにした接続を含めない", (op) => {
  const { invoke, db } = fixture();
  const input =
    op === "search" ? { query: "佐藤" } : { state: "needs_decision", project_id: null, cursor: null };
  const read = () => {
    const result = invoke(op, input, { actor: "agent", id: "run_P01" });
    if (!result.ok) throw Error(result.error.code);
    return op === "search"
      ? OPS.search.output.parse(result.value).items.map((hit) => hit.item.id)
      : OPS.list_items.output.parse(result.value).items.map((item) => item.id);
  };
  expect(read()).toContain(item_id);
  db.exec("UPDATE connectors SET agents_allowed=0 WHERE id='con_01'");
  expect(read()).not.toContain(item_id);
});

it("NULを含む検索語は入力エラーとして返す", () => {
  const { invoke } = fixture();
  expect(invoke("search", { query: "文字\0列" })).toMatchObject({
    ok: false,
    error: { code: "invalid_request" }
  });
});
