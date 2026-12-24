import { failure, type Problem } from "./runtime-failure";
import type { RequestAnswer } from "@shared/codes";
import { all, id, insert, one, run, update, type Db } from "../db";
import { setDoing } from "../demo/engine";
import { getSettings } from "../db/settings";
import { hasRunOutput } from "../ops/ai";
import { services } from "../ops/services";
import { changed, getItem, type Context } from "../ops/context";
import type { EngineEvent } from "./types";
import { display, type Stream } from "./runtime-stream";

export type PermissionEvent = Extract<EngineEvent, { type: "permission" }>;
const labels = { allow_once: "Allow once", allow_session: "Allow for this task", deny: "Deny" };
const results = { allow_once: "Allowed once", allow_session: "Allowed for this task", deny: "Denied" };
function recommendation(db: Db, event: PermissionEvent, text: string) {
  const { kind, options } = event;
  const history = all(
    db,
    `SELECT answer FROM requests WHERE kind=? AND json_extract(detail,'$.text')=? AND state='answered' AND answered_by='user' ORDER BY rowid DESC LIMIT 5`,
    kind,
    text
  );
  const rule = one(
    db,
    `SELECT json_extract(effect,'$.answer') answer FROM rules WHERE state='active' AND kind='recommendation'
    AND json_extract(condition,'$.kind')=? AND (json_extract(condition,'$.detail.text')=? OR
    instr(?||' ',json_extract(condition,'$.command')||' ')=1) ORDER BY rowid DESC LIMIT 1`,
    kind,
    text,
    text
  );
  const streak =
    getSettings(db).learn && history.length >= 2 && history[0]?.answer === history[1]?.answer
      ? history[0]?.answer
      : null;
  const destructive = /\b(rm|rmdir|del|delete|unlink|remove|drop|erase|reset --hard)\b|削除/i.test(text);
  for (const value of [rule?.answer, streak]) {
    const answer = options.find((o) => o === value);
    if (!answer) continue;
    if (answer !== "allow_once" && !history.some((h) => h.answer === answer)) continue;
    if (answer === "deny" && !destructive) continue;
    return { answer, reason: "Based on your previous choices" };
  }
  return { answer: options.find((o) => o === "allow_once"), reason: null };
}
function proposal(ctx: Context, item_id: string, question: string) {
  const key = id("prp");
  run(ctx.db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", item_id);
  insert(ctx.db, "proposals", { id: key, item_id, question, created_at: ctx.now, state: "open" });
  return key;
}
export function permission(ctx: Context, s: Stream, e: PermissionEvent) {
  const { db, now } = ctx;
  const title = display(s.cwd, e.title),
    detail = e.detail && display(s.cwd, e.detail);
  const command = e.tool?.command && display(s.cwd, e.tool.command.line);
  const text = command || title;
  // 説明のないコマンドは、コマンドそのものを問いにする。人やAIが書いた文と同じ場所に出るので、ここで言葉を合わせる
  const line = command?.split("\n")[0] ?? "";
  const question =
    command && title === command
      ? services(db).language === "ja"
        ? `${line} を実行していい？`
        : `Run ${line}?`
      : title;
  const rec = recommendation(db, e, text);
  const key = id("req"),
    proposal_id = proposal(ctx, s.item, question);
  const engine_options = e.options.map((answer: RequestAnswer, i) => {
    const option_id = id("opt"),
      recommended = rec.answer === answer;
    insert(db, "options", {
      id: option_id,
      proposal_id,
      seq: i + 1,
      label: labels[answer],
      next_kind: "answer_request",
      next_state: "in_progress",
      result_text: results[answer],
      recommended,
      recommend_reason: recommended ? rec.reason : null
    });
    return { option_id, answer };
  });
  insert(db, "requests", {
    id: key,
    item_id: s.item,
    run_id: s.run,
    kind: e.kind,
    detail: { text },
    engine_options,
    state: "pending",
    created_at: now
  });
  const message = s.write(ctx, {
    kind: "question",
    label: e.kind === "command" ? "wants to run a command" : null,
    headline: question,
    // コマンドは、下に成果物として出す
    body: detail === command ? null : detail
  });
  if (command) s.save(ctx, { kind: "command", line: command }, message);
  setDoing(ctx, s.run, s.item, null);
  update(db, "runs", s.run, { state: "waiting_user", doing: null });
  update(db, "items", s.item, {
    state: "needs_decision",
    work_state: null,
    priority: getItem(db, s.item).priority === "urgent" ? "urgent" : "high",
    unread: true,
    prep: "proposed",
    reason: "decision_needed",
    ai_line: question,
    state_changed_at: now
  });
  changed(ctx, s.item, true);
  return key;
}
export function withdraw(ctx: Context, s: Stream, key: string) {
  const { db, now } = ctx;
  run(db, "UPDATE requests SET state='cancelled' WHERE id=?", key);
  run(
    db,
    "UPDATE effect_outbox SET status='cancelled',completed_at=? WHERE run_id=? AND kind='answer_request' AND status='pending' AND json_extract(payload,'$.request_id')=?",
    now,
    s.run,
    key
  );
  run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", s.item);
  update(db, "runs", s.run, { state: "working" });
  update(db, "items", s.item, {
    state: "in_progress",
    work_state: "working",
    prep: "none",
    ai_line: null,
    state_changed_at: now
  });
  changed(ctx, s.item, true);
}
export function pause(ctx: Context, key: string) {
  const { db, now } = ctx;
  const row = one(db, "SELECT item_id FROM runs WHERE id=?", key);
  if (!row) return;
  const item = String(row.item_id);
  if (run(db, "UPDATE requests SET state='cancelled' WHERE run_id=? AND state='pending'", key).changes) {
    run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", item);
    update(db, "items", item, { state: "in_progress", prep: "none", ai_line: null });
  }
  update(db, "runs", key, { state: "stopped", doing: null, stopped_at: now });
  run(
    db,
    "UPDATE items SET work_state='stopped',state_changed_at=? WHERE id=? AND state='in_progress'",
    now,
    item
  );
  run(
    db,
    "UPDATE effect_outbox SET status='cancelled',completed_at=? WHERE run_id=? AND kind IN ('prompt_engine','answer_request') AND status='running'",
    now,
    key
  );
}
export function finish(ctx: Context, s: Stream, error: Problem | null) {
  const { db, now } = ctx;
  const item = getItem(db, s.item);
  const pending = one(db, "SELECT 1 FROM proposals WHERE item_id=? AND state='open'", s.item);
  const background = item.mode === "background" && !error;
  const notify = !error && (item.mode === "act_and_notify" || (!pending && hasRunOutput(db, s.run, s.since)));
  const last = display(s.cwd, s.last).trim() || "Done";
  update(db, "runs", s.run, { state: error ? "failed" : "succeeded", ended_at: now, doing: null });
  if (pending && !background && !notify && !error) {
    update(db, "items", s.item, { state: "needs_decision", work_state: null });
    changed(ctx, s.item, true);
    return;
  }
  if (pending) run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", s.item);
  const question = last.match(/^[^。！？!?\n]*?(?:[。！？!?]|\.(?=\s|$)|\n|$)/u)?.[0]?.trim() || last;
  const issue = error && failure(ctx, s, error);
  if (issue) {
    const message = s.write(ctx, {
      kind: "question",
      failed: true,
      label: "stopped",
      headline: issue.title,
      body: null
    });
    s.save(ctx, { kind: "error", line: issue.line, note: "" }, message);
    const proposal_id = proposal(ctx, s.item, issue.title);
    issue.actions.forEach(({ label, recovery }, i) =>
      insert(db, "options", {
        id: id("opt"),
        proposal_id,
        seq: i + 1,
        label,
        recovery,
        result_text: "Working",
        next_kind: "continue_work",
        next_state: "in_progress",
        recommended: i === 0
      })
    );
    insert(db, "options", {
      id: id("opt"),
      proposal_id,
      seq: issue.actions.length + 1,
      label: "Reply myself",
      result_text: "",
      next_kind: "other",
      next_state: "needs_decision",
      recommended: false
    });
  } else if (background) {
    s.write(ctx, { kind: "outcome", body: "Ran in background" });
  } else if (!notify) {
    const proposal_id = proposal(ctx, s.item, question);
    insert(db, "options", {
      id: id("opt"),
      proposal_id,
      seq: 1,
      label: "Looks good",
      result_text: "Marked done",
      next_kind: "other",
      next_state: "done",
      recommended: true
    });
    insert(db, "options", {
      id: id("opt"),
      proposal_id,
      seq: 2,
      label: "Write it myself",
      result_text: "",
      next_kind: "other",
      next_state: "needs_decision",
      recommended: false
    });
    s.write(ctx, { kind: "question", headline: question, body: null });
  }
  update(db, "items", s.item, {
    state: background ? "done" : "needs_decision",
    work_state: null,
    unread: !background,
    ai_line: issue?.title ?? (background ? "Ran in background" : question),
    outcome: background ? "ran_in_background" : null,
    reason: error ? "review_needed" : notify || background ? "fyi" : "decision_needed",
    prep: !notify && !background ? "proposed" : "none",
    priority: notify ? "low" : item.priority,
    state_changed_at: now
  });
  changed(ctx, s.item, true);
}
