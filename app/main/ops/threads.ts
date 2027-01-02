import { automaticProject, sourceName } from "../db/search";
import { scheduleResume } from "../engines/resume";
import { scratchPath } from "../files/scratch";
import type { threadOps } from "@shared/ops/threads";
import type { OpParsed } from "@shared/ops";
import { Engine } from "@shared/codes";
import type { ItemSummary, ModelChoice } from "@shared/model/item";
import { pendingDecision, undo } from "./undo";
import type { Automation } from "@shared/model/world";
import { all, id, insert, one, run, update } from "../db";
import { itemTrust } from "../db/access";
import { currentDraft, currentRun, itemRow, summary } from "../db/items";
import { engines, projects, automations } from "../db/world";
import { guessPriority, guessProject, titleOf } from "../demo/content";
import { weakest, callerTrust, automationChoice } from "../policy";
import { attach } from "./attachments";
import { changed, fail, getItem, required, type Context } from "./context";
import { withFiles, writeMessage } from "./messages";
import { available } from "./providers";
import { services, type Operations } from "./services";
import { notifyJobs, removeJob, saveJob } from "./automations";
import { nextRun } from "./schedule";
import { firstSentence } from "./sentence";

// 題は、頼んだ文のはじめの一文。長ければ切る（全文は、すぐ下に出ている）
function titleFrom(text: string) {
  const chars = Array.from(firstSentence(text).replace(/[。！？.!?]+$/u, ""));
  return chars.length > 40 ? chars.slice(0, 40).join("") + "…" : chars.join("") || "New thread";
}
function runValues(ctx: Context, choice: ModelChoice) {
  const { engine, ...config } = choice;
  const provider = services(ctx.db).live
    ? required(engines(ctx.db).find((a) => a.engine === engine))
    : available(ctx.db, engine);
  return { ...config, agent_id: provider.id };
}
export function replyLine(item: ItemSummary, choice: ModelChoice | null, to?: string) {
  return choice && choice.engine !== item.source
    ? "Started in " + sourceName({ ...item, source: choice.engine })
    : "Sent to " + (to?.trim() || item.sender?.trim() || sourceName(item));
}
function start(ctx: Context, input: OpParsed<"start_thread">, job?: Automation) {
  const { db, now, caller } = ctx;
  const { repeat, mode } = input;
  const choice = automationChoice(input.choice, job?.repeat ?? repeat);
  const text = input.text.trim(),
    config = runValues(ctx, choice);
  const live = services(db).live;
  const choices = projects(db);
  function automatic() {
    const active = choices.filter((p) => !p.archived);
    if (!live) return active.find((p) => p.id === guessProject(text)) ?? active[0];
    return automaticProject(db, active, text);
  }
  const project =
    input.project_id === "none"
      ? undefined
      : input.project_id === null
        ? automatic()
        : required(choices.find((p) => p.id === input.project_id));
  const project_id = project?.id ?? null;
  const folder =
    input.folder_id === null
      ? project?.folders[0]
      : input.folder_id === "all"
        ? null
        : required(project?.folders.find((f) => f.id === input.folder_id));
  const key = id("itm"),
    runId = id("run");
  const files = job?.attachments ?? input.attachments;
  const first = files[0];
  const subject = text || (first && "name" in first ? (first.name.split(/[/\\]/).at(-1) ?? "") : "");
  const arrival =
    job && caller.actor === "system" && live && job.repeat.kind === "similar"
      ? required(
          one(
            db,
            `SELECT q.item_id,m.author_name,i.title FROM arrivals q JOIN messages m ON m.id=q.message_id
       JOIN items i ON i.id=q.item_id JOIN connectors c ON c.id=i.connector_id
       WHERE q.id=? AND q.automation_id=? AND q.started_at IS NULL AND i.deleted_at IS NULL
       AND c.enabled AND c.agents_allowed AND c.state='connected'`,
            ctx.opId,
            job.id
          )
        )
      : null;
  const title = arrival
    ? titleFrom([arrival.author_name, arrival.title].filter(Boolean).join("："))
    : live
      ? titleFrom(subject)
      : titleOf(subject);
  const match =
    job && !live && caller.actor === "system"
      ? one(db, "SELECT item_id FROM demo_matches WHERE id=? AND automation_id=?", ctx.opId, job.id)
      : null;
  if (arrival) update(db, "arrivals", ctx.opId, { started_at: now });
  const trust =
    arrival || match
      ? "external_untrusted"
      : weakest(callerTrust(caller), job?.first_item_id ? itemTrust(db, job.first_item_id) : "user");
  if (match) run(db, "DELETE FROM demo_matches WHERE id=?", ctx.opId);
  insert(db, "items", {
    id: key,
    origin: caller.actor === "other_app" ? "other_app" : caller.actor === "agent" ? "agent" : "user",
    parent_item_id: arrival?.item_id ?? match?.item_id ?? null,
    client_app_id: caller.actor === "other_app" ? caller.id : null,
    source: choice.engine,
    agent_id: config.agent_id,
    project_id,
    automation_id: job?.id ?? null,
    title,
    state: "in_progress",
    work_state: "working",
    mode,
    reason: "decision_needed",
    prep: "none",
    priority: input.priority ?? (live ? "medium" : guessPriority(text)),
    priority_source: input.priority ? "user" : "ai",
    unread: false,
    arrived_at: now,
    state_changed_at: now,
    ask_reads: live ? null : "提案と、これまでのやり取り",
    ask_suggestions: live ? [] : ["くわしく説明して", "前提は合ってる？", "あなたならどうする？"]
  });
  insert(db, "runs", {
    id: runId,
    item_id: key,
    ...config,
    trust,
    started_at: now,
    state: "working",
    started_by:
      job || caller.actor === "system"
        ? "automation"
        : caller.actor === "agent"
          ? "run"
          : caller.actor === "other_app"
            ? "client_app"
            : "user",
    parent_id: "id" in caller ? caller.id : null,
    folder_id: folder?.id ?? null,
    scratch_path: project ? null : scratchPath(ctx, key, title),
    copy_path: project && input.separate_copy ? "copies/" + key : null
  });
  const written = writeMessage(ctx, key, { kind: "message", body: text, author_kind: "user", trust });
  const refs = files.map((a) => attach(db, key, a, written.id, trust));
  const message = withFiles(ctx, written, refs);
  let automation: Automation | null = null;
  if (repeat) {
    const saved = refs.map((a) => {
      if ((a.kind !== "image" && a.kind !== "file") || !a.src) fail("invalid_request");
      return { kind: a.kind, src: a.src, name: a.name };
    });
    automation = saveJob(
      ctx,
      {
        id: null,
        choice,
        project_id: live || input.project_id === "none" ? input.project_id : project_id,
        repeat,
        text: text || title,
        mode,
        match_text: input.match_text,
        attachments: [],
        keep_attachments: [],
        enabled: true
      },
      { item: key, files: saved }
    ).automation;
    update(db, "items", key, { automation_id: automation.id });
  }
  services(db).engine.start({ runId, choice, message, now, context: ctx });
  if (live && caller.actor === "user" && !job && !input.priority)
    services(db).priorities?.thread(key, title, text);
  return { item: changed(ctx, key, true), automation };
}
export function resume(ctx: Context, key: string, runId: string, byTimer = false) {
  const { db, now } = ctx;
  if (one(db, "SELECT 1 FROM runs WHERE id=? AND waiting_for='pull'", runId)) {
    update(db, "runs", runId, { state: "succeeded", waiting_for: null, stopped_at: null, resume_at: null });
    update(db, "items", key, { work_state: "queued", state_changed_at: now });
    update(db, "pulls", key, { checked_at: null });
    return;
  }
  update(db, "runs", runId, {
    state: "working",
    stopped_at: null,
    waiting_for: null,
    timer_resumed_at: byTimer ? ctx.now : null
  });
  update(db, "items", key, { state: "in_progress", work_state: "working", state_changed_at: now });
  services(db).engine.resume(runId, now);
  const doing = currentRun(db, key)?.doing;
  if (doing) ctx.events.push({ type: "run.doing", item_id: key, doing });
}
export function stopSends(ctx: Context, runId: string, item_id: string) {
  const { db } = ctx;
  for (const send of all(
    db,
    "SELECT id FROM outbound WHERE state='waiting' AND (run_id=? OR item_id=?)",
    runId,
    item_id
  ))
    undo(ctx, String(send.id), true);
  // 受領が不明なものは照合だけ残す。再開しても送り直さない。
  run(
    db,
    `UPDATE effect_outbox SET payload=json_set(payload,'$.stopped',1)
      WHERE kind='send_outbound' AND json_extract(payload,'$.outbound_id') IN
        (SELECT id FROM outbound WHERE state='sending' AND (run_id=? OR item_id=?))`,
    runId,
    item_id
  );
}
export const threadHandlers: Operations<keyof typeof threadOps> = {
  start_thread: start,
  reply_thread(ctx, { item_id, body, choice, attachments }) {
    const { db, now } = ctx;
    const row = required(itemRow(db, item_id));
    const item = summary(row),
      session = currentRun(db, item_id);
    const waiting = item.state === "needs_decision";
    if (
      !session ||
      item.connector_id ||
      item.state === "hidden" ||
      row.asking ||
      (waiting &&
        (ctx.caller.actor !== "user" ||
          item.origin === "connector" ||
          item.origin === "other_app" ||
          !Engine.safeParse(item.source).success)) ||
      (!body.trim() && !attachments.length)
    )
      fail("invalid_request", "Reply to an agent thread with text or a file.");
    // 判断直後はすでに進行中か完了。別の案件から頼んだ作業も、取り消すと消える。
    if (pendingDecision(ctx, item_id, session.id)) fail("busy", "Wait for the previous operation to finish.");
    const config = runValues(ctx, choice);
    if (waiting) run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", item_id);
    if (session.state === "stopped" && !services(db).live) resume(ctx, item_id, session.id);
    // 次の返信の許可を、今の作業には適用しない。
    const deferred = services(db).live && session.state === "working";
    const queued = item.work_state === "queued" && !item.pull;
    if (item.pull) update(db, "pulls", item.id, { auto_merge: false });
    const trust = weakest(callerTrust(ctx.caller), itemTrust(db, item_id));
    update(db, "runs", session.id, {
      ...(deferred ? {} : config),
      ...(!deferred && services(db).live && choice.engine !== session.choice.engine
        ? { session_id: null }
        : {}),
      state: queued ? "queued" : "working",
      ended_at: null,
      stopped_at: null,
      ...(session.waiting_for === "pull" ? { waiting_for: null, resume_at: null } : {}),
      trust
    });
    update(db, "items", item_id, {
      ...(deferred ? {} : { agent_id: config.agent_id }),
      state: "in_progress",
      work_state: queued ? "queued" : "working",
      outcome: null,
      ...((services(db).live || waiting) && !deferred ? { source: choice.engine } : {}),
      ...(waiting
        ? {
            state_changed_at: now,
            unread: false,
            ai_line: replyLine(item, choice, String(currentDraft(db, item_id)?.to ?? ""))
          }
        : {}),
      ...(item.state === "done"
        ? { state_changed_at: now, ai_line: body.trim().slice(0, 40) || item.ai_line }
        : {})
    });
    const written = writeMessage(ctx, item_id, {
      kind: "message",
      body: body.trim(),
      author_kind: "user",
      trust: callerTrust(ctx.caller)
    });
    const message = withFiles(
      ctx,
      written,
      attachments.map((a) => attach(db, item_id, a, written.id, callerTrust(ctx.caller)))
    );
    services(db).engine.prompt({ runId: session.id, choice, message, now, context: ctx });
    return { item: changed(ctx, item_id, true), message };
  },
  stop_run(ctx, { item_id }) {
    const { db, now } = ctx;
    const item = getItem(db, item_id),
      session = required(currentRun(db, item_id));
    if (session.state === "stopped") {
      if (item.resume_at === null) return { item };
      update(db, "runs", session.id, { resume_at: null });
      return { item: changed(ctx, item_id, true) };
    }
    if (item.pull && item.work_state === "queued" && session.state === "succeeded") {
      update(db, "items", item_id, { work_state: "stopped", state_changed_at: now });
      update(db, "runs", session.id, { state: "stopped", stopped_at: now, waiting_for: "pull" });
      return { item: changed(ctx, item_id, true) };
    }
    if (!["working", "queued", "waiting_user"].includes(session.state)) fail("not_found");
    // 処理ロジック3-3。送信担当が拾えない状態にしてからエンジンを止める。
    update(db, "runs", session.id, { state: "stopped", stopped_at: now });
    stopSends(ctx, session.id, item_id);
    // 本人の答えと返信は、送る前に止めても、続けたときに渡す（処理ロジック3-3）。
    run(
      db,
      `UPDATE effect_outbox SET status='cancelled',completed_at=? WHERE status='pending'
      AND kind NOT IN ('answer_request','send_outbound')
      AND json_extract(payload,'$.message_id') IS NULL
      AND (run_id=? OR json_extract(payload,'$.item_id')=?)`,
      now,
      session.id,
      item_id
    );
    // 送る前だったものは、上で判断待ちに戻っている。作業の状態を持つのは進行中だけ（コード定義書 3章）
    const waiting = getItem(db, item_id).state !== "in_progress";
    update(db, "items", item_id, { work_state: waiting ? null : "stopped", state_changed_at: now });
    services(db).engine.cancel(session.id, now);
    if (session.doing) ctx.events.push({ type: "run.doing", item_id, doing: null });
    return { item: changed(ctx, item_id, true) };
  },
  resume_run(ctx, { item_id, resume_at }) {
    const item = getItem(ctx.db, item_id),
      session = required(currentRun(ctx.db, item_id));
    if (resume_at !== undefined) return scheduleResume(ctx, item_id, resume_at);
    if (session.state !== "stopped" || (session.waiting_for === "pull" && item.state !== "in_progress"))
      return { item };
    if (!services(ctx.db).live) available(ctx.db, session.choice.engine, false);
    resume(ctx, item_id, session.id);
    return { item: changed(ctx, item_id, true) };
  },
  save_automation: saveJob,
  delete_automation: (ctx, { automation_id }) => removeJob(ctx, automation_id),
  run_automation(ctx, { automation_id }) {
    const job = required(automations(ctx.db).find((a) => a.id === automation_id));
    const { item } = start(
      ctx,
      {
        text: job.text,
        attachments: [],
        project_id: job.project_id,
        mode: job.mode,
        choice: job.choice,
        separate_copy: true,
        priority: null,
        repeat: null,
        match_text: null,
        folder_id: null
      },
      job
    );
    const due = ctx.caller.actor === "system" && job.next_run_at !== null && job.next_run_at <= ctx.now;
    update(ctx.db, "automations", job.id, {
      last_run_at: ctx.now,
      ...(due ? { next_run_at: nextRun(job.repeat, ctx.now) } : {})
    });
    return { item, automation: required(notifyJobs(ctx).find((a) => a.id === job.id)) };
  }
};
