import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { OpInput } from "@shared/ops";
import { OPS } from "@shared/ops";
import { one, run } from "../../app/main/db";
import { createBackend } from "../../app/main/ops/entry";
import { handlers } from "../../app/main/ops/registry";
import { fixture } from "./fixture";

const choice = {
  engine: "claude_code",
  model: "Opus 5.5",
  permission: "auto",
  effort: "medium",
  speed: "standard"
} as const;
const start: OpInput<"start_thread"> = {
  text: "予約のエラーを直して！",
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
const repeat = { kind: "daily", days: [], time: "9:00", every: null, date: null } as const;
const job: OpInput<"save_automation"> = {
  text: " 毎日 ",
  choice,
  id: null,
  project_id: null,
  attachments: [],
  keep_attachments: [],
  repeat: { ...repeat, days: [] },
  match_text: null,
  mode: "ask_first",
  enabled: true
};
const follow = { body: " 続けて ", attachments: [], choice };
const invalid = { error: { code: "invalid_request" } },
  missing = { error: { code: "not_found" } },
  unavailable = { error: { code: "agent_unavailable" } };
it("定義した操作に実装漏れがない", () => {
  expect(Object.keys(handlers).sort()).toEqual(Object.keys(OPS).sort());
});
it("自動振り分け、見出し、作業ログ、コマンドを試作と同じ順と間隔で流す", () => {
  const { call, advance, events } = fixture();
  const { item } = call("start_thread", start);
  expect(item).toMatchObject({
    project_id: "prj_02",
    priority: "urgent",
    priority_source: "ai",
    title: "予約のエラーを直する",
    work_state: "working"
  });
  const key = { item_id: item.id },
    detail = () => call("get_item", key);
  expect(detail().run).toMatchObject({ folder_path: "~/Developer/kissa-minato", separate_copy: true });
  advance(499);
  expect(detail().messages).toHaveLength(1);
  advance(1);
  expect(detail().messages[1]).toMatchObject({ engine: "claude_code", body: null });
  advance(1499);
  expect(detail().messages).toHaveLength(2);
  advance(1);
  expect(detail().messages[2]?.body).toBe("頼まれたことを読んで、関係するところを探しています。");
  advance(6500);
  expect(
    detail()
      .messages.map((m) => m.body)
      .slice(3)
  ).toEqual([
    "Read 6 files",
    "直すところが分かりました。まず小さく変えて、動きを確かめます。",
    "Changed 2 files",
    "npm test",
    "変えたところを確かめています。終わったら、まとめて知らせます。"
  ]);
  expect(detail().messages[6]?.command).toMatchObject({
    summary: "20 passed",
    exit_code: 0
  });
  expect(detail().messages[6]?.command?.output).toContain("Duration  1.84s");
  expect(events.filter((e) => e.type === "thread.message")).toHaveLength(8);
  expect(call("start_thread", { ...start, text: "投稿の案を調べて" }).item).toMatchObject({
    project_id: "prj_03",
    priority: "low"
  });
  expect(call("start_thread", { ...start, text: "今日のメモ" }).item).toMatchObject({
    project_id: "prj_01",
    priority: "high"
  });
  expect(
    call("start_thread", { ...start, text: "追記", priority: "low", project_id: "prj_01", folder_id: "all" })
      .item
  ).toMatchObject({ priority: "low", priority_source: "user" });
});
it("停止と同じ書き込みで行列と送信待ちを取り消し、次の行から再開する", () => {
  const { call, advance, db, events } = fixture();
  const key = { item_id: call("start_thread", start).item.id },
    detail = () => call("get_item", key);
  advance(2000);
  const runId = detail().run!.id;
  run(db, "UPDATE outbound SET state='waiting',run_id=? WHERE id='out_01'", runId);
  run(
    db,
    `INSERT INTO effect_outbox(id,op_id,run_id,kind,payload,status,available_at,created_at) VALUES ('eff','op',?,'prompt_engine','{}','pending',0,0)`,
    runId
  );
  expect(call("stop_run", key).item.work_state).toBe("stopped");
  const n = events.length;
  advance(50000);
  expect(events.length).toBe(n);
  expect(one(db, "SELECT state FROM outbound WHERE id='out_01'")?.state).toBe("cancelled");
  expect(one(db, "SELECT status FROM effect_outbox WHERE id='eff'")?.status).toBe("cancelled");
  expect(detail().messages).toHaveLength(3);
  call("resume_run", key);
  advance(1300);
  expect(detail().messages.at(-1)?.work).toEqual({ kind: "read_files", count: 6 });
  call("stop_run", key);
  expect(call("reply_thread", { ...key, ...follow }).item.work_state).toBe("working");
  advance(10000);
  expect(detail().messages.at(-1)?.body).toBe("わかりました。いまの作業に入れて進めます。");
});
it("まとめて表示する設定と、完了・順番待ちへの返信", () => {
  const { call, advance } = fixture();
  call("set_setting", { changes: { show_work: "when_done" } });
  const key = { item_id: call("start_thread", start).item.id };
  advance(8499);
  expect(call("get_item", key).messages).toHaveLength(1);
  advance(1);
  expect(call("get_item", key).messages).toHaveLength(8);
  const queued = { item_id: "itm_P03" },
    done = { item_id: "itm_C02" };
  expect(call("reply_thread", { ...follow, ...queued }).item.work_state).toBe("queued");
  expect(call("reply_thread", { ...follow, ...done }).item).toMatchObject({
    state: "in_progress",
    outcome: null,
    work_state: "working"
  });
  advance(2399);
  expect(call("get_item", done).messages.at(-1)?.body).toBe("続けて");
  advance(1);
  expect(call("get_item", done).messages.at(-1)?.body).toContain("わかりました");
  expect(call("get_item", queued).messages.at(-1)?.body).toBe("続けて");
});
it("実DBを開き直しても重複せず、残った行だけを届ける", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-thread-"));
  let now = 1800000000000;
  let tick = () => {},
    stops = 0;
  const opts = {
    path: join(dir, "app.db"),
    clock: () => now,
    schedule: (fn: () => void) => {
      tick = fn;
      return () => {
        stops++;
      };
    }
  };
  let b = createBackend(opts);
  try {
    const reply = b.call("start_thread", start);
    if (!reply.ok) throw Error(reply.error.code);
    const key = { item_id: OPS.start_thread.output.parse(reply.value).item.id };
    now += 2000;
    tick();
    b.close();
    now += 9000;
    b = createBackend(opts);
    tick();
    tick();
    const d = b.call("get_item", key);
    if (!d.ok) throw Error(d.error.code);
    expect(OPS.get_item.output.parse(d.value).messages).toHaveLength(8);
    expect(stops).toBe(1);
    b.call("start_thread", start);
    expect(b.call("delete_all", {}).ok).toBe(true);
    now += 10000;
    tick();
    expect(b.call("get_item", key)).toMatchObject(missing);
  } finally {
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
it("繰り返しは新しい順、今すぐ実行しても次回は変えず、削除後もスレッドは残す", () => {
  const { call, advance, invoke, db } = fixture();
  const { automation: a, item } = call("start_thread", { ...start, repeat: job.repeat });
  expect(a).toMatchObject({ text: start.text, last_run_at: 1800000000000, project_id: "prj_02" });
  const { automation: b } = call("save_automation", job);
  expect(b).toMatchObject({ text: "毎日", last_run_at: null });
  expect(
    call("get_overview", {})
      .automations.slice(0, 2)
      .map((a) => a.id)
  ).toEqual([b.id, a!.id]);
  const key = { automation_id: b.id };
  const { automation, item: manual } = call("run_automation", key);
  expect(automation.next_run_at).toBe(b.next_run_at);
  expect(call("save_automation", { ...job, id: b.id, text: "変更" }).automation.next_run_at).toBe(
    b.next_run_at
  );
  advance(3 * 86400000);
  expect(one(db, "SELECT count(*) n FROM items WHERE automation_id=?", b.id)?.n).toBe(2);
  advance(60000);
  expect(one(db, "SELECT count(*) n FROM items WHERE automation_id=?", b.id)?.n).toBe(2);
  call("delete_automation", key);
  call("delete_automation", { automation_id: a!.id });
  for (const x of [item, manual]) expect(call("get_item", { item_id: x.id }).item.id).toBe(x.id);
  expect(invoke("save_automation", { ...job, id: b.id })).toMatchObject(missing);
  expect(invoke("save_automation", { ...job, text: " " })).toMatchObject(invalid);
  expect(invoke("save_automation", { ...job, repeat: { ...job.repeat, kind: "weekly" } })).toMatchObject(
    invalid
  );
  for (const op of ["delete_automation", "run_automation"]) expect(invoke(op, key)).toMatchObject(missing);
});
it("スレッドと自動実行の入力、権限、利用可否と使用量を検査する", () => {
  const { invoke, call, db } = fixture();
  const key = { item_id: "itm_P01" };
  for (const name of ["stop_run", "resume_run", "reply_thread"])
    expect(invoke(name, { item_id: "missing", ...follow })).toMatchObject(missing);
  expect(invoke("start_thread", { ...start, text: "" })).toMatchObject(invalid);
  expect(invoke("start_thread", { ...start, folder_id: "bad" })).toMatchObject(missing);
  expect(invoke("reply_thread", { ...key, ...follow, body: " " })).toMatchObject(invalid);
  const inputs = [
    ["start_thread", start],
    ["reply_thread", { ...follow, ...key }],
    ["run_automation", { automation_id: "aut_01" }]
  ] as const;
  for (const [op, i] of inputs.slice(0, 2))
    expect(invoke(op, i, { actor: "other_app", id: "cli_01" })).toMatchObject({
      error: { code: "over_limit" }
    });
  db.exec(`UPDATE agents SET usage=json_set(usage,'$[0].percent',100) WHERE id='agt_01'`);
  for (const [op, i] of inputs) expect(invoke(op, i)).toMatchObject({ error: { code: "usage_exhausted" } });
  call("stop_run", key);
  call("sign_out_engine", { engine_id: "agt_01" });
  for (const [op, i] of inputs) expect(invoke(op, i)).toMatchObject(unavailable);
  expect(invoke("resume_run", key)).toMatchObject(unavailable);
});
it("似たものが届いたときのデモは条件に合った作業だけを一度実行する", () => {
  const { db, call, advance } = fixture();
  const { automation } = call("save_automation", {
    ...job,
    text: "画像の要約を作る",
    match_text: "Gmail に写真が来たとき",
    repeat: { ...job.repeat, kind: "similar", time: null }
  });
  call("set_policy", { connector_id: "con_01", target: "佐藤 美咲", kind: "send_reply", level: "grace" });
  call("decide", { item_id: "itm_D04", option_id: "opt_D04_1", draft_body: null });
  advance(4000);
  advance(2000);
  advance(1000);
  expect(one(db, "SELECT count(*) n FROM items WHERE automation_id=?", automation.id)?.n).toBe(1);
  expect(
    one(
      db,
      "SELECT r.trust FROM runs r JOIN items i ON i.id=r.item_id WHERE i.automation_id=?",
      automation.id
    )?.trust
  ).toBe("external_untrusted");
  expect(one(db, "SELECT count(*) n FROM demo_matches")?.n).toBe(0);
});
