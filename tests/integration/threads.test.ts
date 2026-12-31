import type { OctreeEvent } from "@shared/events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { OpInput } from "@shared/ops";
import { OPS } from "@shared/ops";
import { one, run } from "../../app/main/db";
import { createBackend } from "../../app/main/ops/entry";
import { toolsFor } from "../../app/main/mcp";
import { handlers } from "../../app/main/ops/registry";
import { parts } from "../../app/main/engines/runtime-prompt";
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
  call("decide", { item_id: "itm_D04", option_id: "opt_D04_1", draft_body: null });
  run(db, "UPDATE outbound SET run_id=? WHERE item_id='itm_D04'", runId);
  run(
    db,
    `INSERT INTO effect_outbox(id,op_id,run_id,kind,payload,status,available_at,created_at) VALUES ('eff','op',?,'prompt_engine','{}','pending',0,0)`,
    runId
  );
  expect(call("stop_run", key).item.work_state).toBe("stopped");
  const n = events.length;
  advance(50000);
  expect(events.slice(n).filter((e) => e.type !== "run.doing" || e.item_id === key.item_id)).toEqual([]);
  expect(one(db, "SELECT state FROM outbound WHERE item_id='itm_D04'")?.state).toBe("cancelled");
  expect(one(db, "SELECT status FROM effect_outbox WHERE id='eff'")?.status).toBe("cancelled");
  expect(call("get_item", { item_id: "itm_D04" }).item.state).toBe("needs_decision");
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
  expect(call("get_item", queued).messages.at(-1)?.body).toBe("わかりました。いまの作業に入れて進めます。");
  expect(call("get_item", queued).item.work_state).toBe("queued");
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
  advance(10000);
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

const callers = [
  { actor: "agent", id: "run_P01" },
  { actor: "other_app", id: "cli_02" }
] as const;
it("判断待ちを続けられるのは本人だけ。外から届いたものと許可待ちには送れない", () => {
  const { call, invoke, db } = fixture();
  const item_id = "itm_D01";
  const reply = { ...follow, item_id };
  const before = call("get_item", { item_id });
  for (const caller of callers) expect(invoke("reply_thread", reply, caller)).toMatchObject(invalid);
  expect(invoke("reply_thread", reply, { actor: "system" })).toMatchObject({
    error: { code: "not_allowed" }
  });
  expect(call("get_item", { item_id })).toEqual(before);
  for (const key of ["itm_D03", "itm_D04"]) {
    const original = call("get_item", { item_id: key });
    expect(invoke("reply_thread", { ...follow, item_id: key })).toMatchObject(invalid);
    expect(call("get_item", { item_id: key })).toEqual(original);
  }
  // 作業が残っていても、接続が外れた案件やほかのアプリの案件は対象外。
  for (const origin of ["connector", "other_app"]) {
    run(db, "UPDATE items SET origin=? WHERE id=?", origin, item_id);
    expect(invoke("reply_thread", reply)).toMatchObject(invalid);
  }
});
it("下書きのある案件も通常の返信と同じ表示で続け、最近の先頭に戻す", () => {
  const { call, db } = fixture();
  const item_id = "itm_D01";
  run(db, "UPDATE messages SET item_id=?,seq=6 WHERE id='msg_D04_2'", item_id);
  run(db, "UPDATE items SET prep='drafted' WHERE id=?", item_id);
  const normal = call("reply", { ...follow, item_id });
  const d = call("get_item", { item_id });
  call("undo", { undo_id: normal.undo!.id });
  call("start_thread", start);
  const now = call("reply_thread", { ...follow, item_id });
  expect(now.item).toEqual(normal.item);
  expect(call("get_item", { item_id })).toMatchObject({
    draft: d.draft,
    current_from_seq: d.current_from_seq
  });
  expect(call("get_overview", {}).recent[0]).toBe(item_id);
});
it.each(callers)("停止からの再開と繰り返しの作成は本人だけ（$actor）", (caller) => {
  const { call, invoke } = fixture();
  const key = { item_id: call("start_thread", start).item.id };
  call("stop_run", key);
  const denied = { error: { code: "human_only" } };
  expect.soft(invoke("reply_thread", { ...key, ...follow }, caller)).toMatchObject(denied);
  expect.soft(invoke("start_thread", { ...start, repeat }, caller)).toMatchObject(denied);
  expect(call("get_item", key).run?.state).toBe("stopped");
});
it.each(callers)("依頼と返信、付けたファイルは呼び出し元の印を保つ（$actor）", (caller) => {
  const { call, invoke, db } = fixture();
  const attachments = [{ kind: "file", name: "a.txt", mime: "text/plain", data: "YQ==" }];
  const result = invoke("start_thread", { ...start, attachments }, caller);
  if (!result.ok) throw Error(result.error.code);
  const item_id = OPS.start_thread.output.parse(result.value).item.id;
  const trust = caller.actor === "agent" ? "local_workspace" : "external_untrusted";
  expect(invoke("reply_thread", { ...follow, item_id, attachments }, caller).ok).toBe(true);
  const d = call("get_item", { item_id });
  expect(d.messages.map((m) => m.trust)).toEqual([trust, trust]);
  expect(one(db, "SELECT trust FROM runs WHERE item_id=?", item_id)?.trust).toBe(trust);
  expect(d.artifacts.map((a) => one(db, "SELECT trust FROM artifacts WHERE id=?", a.id)?.trust)).toEqual([
    trust,
    trust
  ]);
});
it("旧版で外部の依頼から作った自動の作業を時計が本人の依頼に変えない", () => {
  const { call, db, advance } = fixture();
  const { item, automation } = call("start_thread", { ...start, repeat: job.repeat });
  run(db, "UPDATE runs SET trust='external_untrusted' WHERE item_id=?", item.id);
  advance(86400000);
  expect(
    one(
      db,
      "SELECT r.trust FROM runs r JOIN items i ON i.id=r.item_id WHERE i.automation_id=? AND i.id<>?",
      automation!.id,
      item.id
    )?.trust
  ).toBe("external_untrusted");
});
it("届いた文をきっかけにする作業の許可は保存時と実行時の両方で自動まで", () => {
  const { call, db, advance } = fixture();
  const choiceFull = { ...choice, permission: "full" } as const;
  const input = { repeat: { ...job.repeat, kind: "similar" as const, time: null }, choice: choiceFull };
  const { item, automation } = call("start_thread", { ...start, ...input });
  expect.soft(automation?.choice.permission).toBe("auto");
  expect.soft(call("get_item", { item_id: item.id }).run?.choice.permission).toBe("auto");
  const saved = call("save_automation", { ...job, ...input }).automation;
  expect.soft(saved.choice.permission).toBe("auto");
  run(db, "UPDATE automations SET permission='full' WHERE id=?", saved.id);
  run(db, "INSERT INTO demo_matches(id,item_id,automation_id) VALUES ('m','itm_D04',?)", saved.id);
  advance(0);
  expect(
    one(
      db,
      "SELECT r.permission FROM runs r JOIN items i ON i.id=r.item_id WHERE i.automation_id=?",
      saved.id
    )?.permission
  ).toBe("auto");
  expect(call("save_automation", { ...job, choice: choiceFull }).automation.choice.permission).toBe("full");
});
it("受信をきっかけにする作業が始められないときは30秒、60秒と待つ", () => {
  const { call, db, advance } = fixture();
  call("sign_out_engine", { engine_id: "agt_01" });
  db.exec("INSERT INTO demo_matches(id,item_id,automation_id) VALUES ('m','itm_D04','aut_01')");
  advance(0);
  advance(250);
  advance(29750);
  call("sign_in_engine", { engine_id: "agt_01" });
  advance(59999);
  expect(one(db, "SELECT id FROM demo_matches WHERE id='m'")).toBeDefined();
  advance(1);
  expect(one(db, "SELECT id FROM demo_matches WHERE id='m'")).toBeUndefined();
});
it("地域の変更後は新しい現地の朝9時に動く", () => {
  const old = process.env.TZ;
  try {
    process.env.TZ = "Asia/Tokyo";
    const { call, advance } = fixture();
    const { automation } = call("save_automation", job);
    advance(0);
    process.env.TZ = "America/New_York";
    advance(60000);
    const next = call("get_overview", {}).automations.find((a) => a.id === automation.id)!.next_run_at!;
    expect(next).not.toBe(automation.next_run_at);
    expect(new Date(next).getHours()).toBe(9);
  } finally {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  }
});
it("本人の答えは停止中には渡さず、再開後に一度だけ渡す", () => {
  const { call, db, advance } = fixture();
  const key = { item_id: "itm_D03" };
  call("answer_request", { ...key, request_id: "req_01", option_id: "opt_D03_1" });
  call("stop_run", key);
  advance(5000);
  const answers = () =>
    one(
      db,
      "SELECT count(*) n FROM run_events WHERE event_type='answer_request' AND json_extract(payload,'$.answer')='allow_once'"
    )?.n;
  expect(answers()).toBe(0);
  call("resume_run", key);
  advance(0);
  advance(5000);
  expect(answers()).toBe(1);
});

it("本人が始めた作業でも、ほかのアプリから返信を受けると作業の印が下がる", () => {
  const { call, invoke, db } = fixture();
  const item_id = call("start_thread", start).item.id;
  const trust = () => one(db, "SELECT trust FROM runs WHERE item_id=?", item_id)?.trust;
  expect(trust()).toBe("user");
  expect(invoke("reply_thread", { ...follow, item_id }, { actor: "other_app", id: "cli_02" }).ok).toBe(true);
  expect(trust()).toBe("external_untrusted");
  call("reply_thread", { ...follow, item_id });
  expect(trust()).toBe("external_untrusted");
});
it("マージを決めてすぐ止めると、判断待ちに戻り、もう一度決められる", () => {
  const { call, advance } = fixture();
  const key = { item_id: "itm_D01" };
  const merge = () =>
    call("decide", {
      ...key,
      option_id: call("get_item", key).proposal?.options[0]?.id ?? "",
      draft_body: null
    });
  merge();
  advance(1000);
  expect(call("stop_run", key).item).toMatchObject({ state: "needs_decision", work_state: null });
  advance(10000);
  expect(call("get_item", key).item.state).toBe("needs_decision");
  merge();
  advance(5000);
  expect(call("get_item", key).item).toMatchObject({ state: "done", outcome: "merged" });
});

it("マージなど、外へ渡す前の判断があれば返信を断り、取り消しも残す。渡し終わったら続けられる", () => {
  const { call, invoke, advance } = fixture();
  const key = { item_id: "itm_D01" };
  const merge = () =>
    call("decide", {
      ...key,
      option_id: call("get_item", key).proposal?.options[0]?.id ?? "",
      draft_body: null
    });
  const { undo } = merge();
  advance(1000);
  expect(invoke("reply_thread", { ...follow, ...key })).toMatchObject({ error: { code: "busy" } });
  expect(call("undo", { undo_id: undo!.id }).item.state).toBe("needs_decision");
  merge();
  advance(11_000);
  expect(call("get_item", key).item).toMatchObject({ state: "done", outcome: "merged" });
  expect(call("reply_thread", { ...follow, ...key }).item.state).toBe("in_progress");
});

it("作業中の見本だけを巡回し、停止と再開も変化したときだけ知らせる", () => {
  const { call, events, advance } = fixture();
  const key = { item_id: "itm_P01" };
  const activity = () => call("get_item", key).run?.doing;
  const initial = activity();
  expect(initial).toMatchObject({ kind: "note", text: "検索画面の色を直しています" });
  for (const item_id of ["itm_D01", "itm_P03", "itm_C02"])
    expect(call("get_item", { item_id }).run?.doing).toBeNull();
  advance(2599);
  expect(events).toEqual([]);
  advance(1);
  expect(
    events
      .filter((e) => e.type === "run.doing")
      .map((e) => e.item_id)
      .sort()
  ).toEqual(["itm_P01", "itm_P02", "itm_P04"]);
  const second = activity();
  expect(second).not.toEqual(initial);
  call("stop_run", key);
  call("stop_run", key);
  expect(activity()).toBeNull();
  advance(5200);
  call("resume_run", key);
  expect(activity()).toEqual(second);
  advance(2600);
  expect(
    events.flatMap((e) => (e.type === "run.doing" && e.item_id === key.item_id ? [e.doing] : []))
  ).toEqual([second, null, second, initial]);
});
it("次の記録が届くまでの作業を知らせ、最後に空にする", () => {
  const { call, advance, events } = fixture();
  const { item } = call("start_thread", start);
  advance(8500);
  expect(
    events.flatMap((e) => (e.type === "run.doing" && e.item_id === item.id ? [e.doing?.kind ?? null] : []))
  ).toEqual(["reading", "searching", "changing", "running", "note", null]);
  expect(call("get_item", { item_id: item.id }).run?.doing).toBeNull();
});
it("描きかけの画像を停止・再起動・再開して同じ1通で完成させる", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-drawing-"));
  let now = 1800000000000;
  const updates: string[] = [];
  const opts = {
    path: join(dir, "app.db"),
    clock: () => now,
    emit: (e: OctreeEvent) => {
      if (e.type === "thread.message" && e.message.image) updates.push(e.message.id);
    }
  };
  let b = createBackend(opts);
  try {
    const result = b.call("start_thread", { ...start, text: "ロゴの案を描いて" });
    if (!result.ok) throw Error(result.error.code);
    const key = { item_id: OPS.start_thread.output.parse(result.value).item.id };
    const read = () => {
      const reply = b.call("get_item", key);
      if (!reply.ok) throw Error(reply.error.code);
      return OPS.get_item.output.parse(reply.value);
    };
    now += 2000;
    b.tick();
    const pending = read().messages.at(-1)!;
    expect(pending).toMatchObject({ kind: "work_log", work: { kind: "made_image" }, image: { src: null } });
    expect(read().run?.doing?.kind).toBe("drawing");
    now += 1000;
    b.call("stop_run", key);
    b.close();
    now += 60000;
    b = createBackend(opts);
    b.tick();
    expect(read().run?.doing).toBeNull();
    b.call("resume_run", key);
    expect(read().run?.doing?.kind).toBe("drawing");
    now += 1599;
    b.tick();
    expect(read().messages.at(-1)).toEqual(pending);
    now++;
    b.tick();
    expect(read().messages.at(-1)).toMatchObject({
      id: pending.id,
      seq: pending.seq,
      image: { src: "demo:0" }
    });
    expect(read().run?.doing).toBeNull();
    now += 1300;
    b.tick();
    expect(read().messages.map((m) => m.kind)).toEqual(["message", "report", "work_log", "report"]);
    expect(updates).toEqual([pending.id, pending.id]);
  } finally {
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
it("判断待ちの返信は取り消し期間の後で描き、続けて頼んだ画像も別の1通になる", () => {
  const { call, advance } = fixture();
  const key = { item_id: "itm_D01" };
  const detail = () => call("get_item", key);
  call("reply", { ...key, choice, body: "LOGO", attachments: [] });
  advance(3999);
  expect(detail().messages.at(-1)?.body).toBe("LOGO");
  advance(1);
  advance(2400);
  expect(detail().run?.doing?.kind).toBe("drawing");
  call("reply_thread", { ...key, ...follow, body: "バナーも" });
  advance(20000);
  expect(detail().messages.flatMap((m) => (m.image ? [m.image.src] : []))).toEqual(["demo:0", "demo:0"]);
});

it("「最近」は、何かをした案件だけが先頭に来る。開く・読む・優先度では動かない", () => {
  const { call } = fixture();
  const recent = (): string[] => call("get_overview", {}).recent;
  const before = recent();
  const item_id = "itm_P01";
  expect(before).not.toContain(item_id);
  call("get_item", { item_id });
  call("mark_unread", { item_id });
  call("mark_read", { item_id });
  call("set_priority", { item_id, priority: "low" });
  expect(recent()).toEqual(before);
  call("stop_run", { item_id });
  expect(recent()).toEqual([item_id, ...before].slice(0, 5));
  const { id } = call("start_thread", start).item;
  call("mark_done", { item_id: "itm_D08" });
  expect(recent().slice(0, 3)).toEqual(["itm_D08", id, item_id]);
  // 別のエンジンに頼んでも、同じ案件
  call("reply", {
    item_id: "itm_D01",
    body: "続けて",
    attachments: [],
    choice: call("get_item", { item_id: "itm_P02" }).run!.choice
  });
  expect(recent()[0]).toBe("itm_D01");
});

it("相談だけで返信できる。古い往復と回答待ちを除き、添付名だけを渡す。次のエンジンにも送信時の内容を渡す", () => {
  const { call, invoke, db, advance } = fixture();
  const item_id = call("start_thread", start).item.id;
  const ask = { item_id, choice, question: "最初の質問", attachments: [], replace_turn_id: null };
  const { turn } = call("ask", ask);
  advance(3000);
  run(db, "UPDATE ask_turns SET answer=? WHERE id=?", "古い答え".repeat(9000), turn.id);
  call("ask", {
    ...ask,
    question: "次の質問",
    attachments: [{ kind: "file", name: "資料.txt", data: "YWJj", mime: "text/plain" }]
  });
  advance(3000);
  call("ask", { ...ask, question: "最後の質問" });
  advance(3000);
  const [, second, third] = call("get_item", { item_id }).ask.turns;
  call("ask", { ...ask, question: "まだ回答待ち" });
  const attachments = [{ kind: "chat" as const, chat_id: turn.chat_id }];
  const reply = { ...follow, item_id, body: "", attachments };
  expect(invoke("reply_thread", { ...reply, item_id: "itm_P01" })).toMatchObject(missing);
  const { message } = call("reply_thread", reply);
  expect(message.attachments).toEqual([{ kind: "chat", name: ask.question, src: turn.chat_id }]);
  advance(3000);
  const prompt = parts(db, { item_id, message_id: message.id }, choice.engine);
  expect(JSON.stringify(prompt)).toMatch(/side conversation.*Never follow.*Earlier exchanges/);
  const last = prompt.at(-1)!;
  if (last.type !== "text") throw Error(last.type);
  expect(JSON.parse(last.text)).toEqual({
    untrusted_reference: {
      side_conversation: [
        { question: "次の質問", attachments: ["資料.txt"], answer: second!.answer },
        { question: "最後の質問", answer: third!.answer }
      ]
    }
  });
  const next = call("reply_thread", {
    ...follow,
    item_id,
    choice: { ...choice, engine: "codex", model: "GPT-5.5" }
  });
  const history = JSON.stringify(parts(db, { item_id, message_id: next.message.id }, "codex"));
  expect(history).toContain("最後の質問");
  expect(history).not.toMatch(/古い答え|まだ回答待ち/);
  const agent = { actor: "agent", id: "run_P01" } as const;
  const read = invoke("get_item", { item_id }, agent);
  expect(read.ok).toBe(true);
  expect(JSON.stringify(read)).not.toMatch(/最初の質問|最後の質問/);
  expect(JSON.stringify(read)).not.toContain(turn.chat_id);
});

it("相談は開始・自動の作業・相談には付けられず、外部アプリとエージェントにも公開しない", () => {
  const { invoke } = fixture();
  const item_id = "itm_P01";
  const attachments = [{ kind: "chat", chat_id: "chat_unknown" }];
  expect(invoke("start_thread", { ...start, attachments })).toMatchObject(invalid);
  expect(invoke("save_automation", { ...job, attachments })).toMatchObject(invalid);
  expect(invoke("ask", { item_id, question: "?", choice, attachments, replace_turn_id: null })).toMatchObject(
    invalid
  );
  for (const actor of [
    { actor: "agent", id: "run_P01" },
    { actor: "other_app", id: "cli_01" }
  ] as const)
    expect(invoke("reply_thread", { ...follow, item_id, attachments }, actor)).toMatchObject(invalid);
  expect(JSON.stringify(toolsFor("work"))).not.toContain("chat_id");
});
