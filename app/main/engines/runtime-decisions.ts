import { target, workflows } from "../connectors/github/publish";
import { changeKey, linkPull } from "../ops/code-change";
import { stopUntil } from "./resume";
import { failure, type Problem } from "./runtime-failure";
import type { RequestAnswer } from "@shared/codes";
import { all, id, insert, one, run, update, type Db } from "../db";
import { setDoing } from "../demo/engine";
import { getSettings } from "../db/settings";
import { attachLoose, hasRunOutput } from "../ops/ai";
import { finishIssue } from "../ops/issues";
import { firstSentence } from "../ops/sentence";
import { services } from "../ops/services";
import { changed, getItem, type Context } from "../ops/context";
import type { EngineEvent } from "./types";
import { unwrap } from "./events";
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
// 題は1行の文なので、Markdown の記号を外す
function plain(text: string) {
  return text
    .replace(/^\s*(?:#{1,6}|[-*+])\s+/, "")
    .replace(/\[([^[\]]+)\]\([^()]*\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}
// エンジンが渡すのは、コマンドや道具の名前だけのことがある。人やAIが書いた文と同じ場所に出るので、ここで問いの形にする
function wording(e: PermissionEvent, ja: boolean, title: string, command: string | null, paths: string[]) {
  const browser = e.tool?.browser;
  if (browser) {
    if (browser.action === "open" && browser.host)
      return ja ? `${browser.host} を開いていい？` : `Open ${browser.host}?`;
    return ja ? "ブラウザを操作していい？" : "Use the browser?";
  }
  const flat = (text: string) => unwrap(text.trim()).replace(/\s+/g, " ").trim();
  if (command && flat(title) === flat(command)) {
    const [first = "", ...rest] = command.trim().split("\n");
    const line = rest.length ? `${first} …` : first;
    return ja ? `${line} を実行していい？` : `Run ${line}?`;
  }
  // 説明のあるコマンドは、その説明が問いになる
  if (e.kind === "command" || e.kind === "question" || /[?？]$/.test(title)) return title;
  const path = e.kind === "file_change" && paths[0];
  if (!path) return ja ? `${title} を許可していい？` : `Allow ${title}?`;
  const more = paths.length - 1;
  if (ja) return `${path}${more ? ` ほか${more}件` : ""} を変更していい？`;
  return `Change ${path}${more ? ` and ${more} more` : ""}?`;
}
// 案件の画面では、ここから下が「いま決めること」。前のものは「前のやり取り」にたたむ
function focus({ db }: Context, item: string, message: string) {
  run(
    db,
    "UPDATE items SET current_from_seq=(SELECT seq FROM messages WHERE id=?) WHERE id=?",
    message,
    item
  );
}
export function permission(ctx: Context, s: Stream, e: PermissionEvent) {
  const { db, now } = ctx;
  const title = display(s.cwd, e.title),
    detail = e.detail && display(s.cwd, e.detail);
  const command = e.tool?.command ? display(s.cwd, e.tool.command.line) : null;
  const paths = (e.tool?.paths ?? []).map((path) => display(s.cwd, path));
  const text = e.tool?.browser?.host ?? (command || title);
  const question = wording(e, services(db).language === "ja", title, command, paths);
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
    detail: { text, temporary_high: true },
    engine_options,
    state: "pending",
    created_at: now
  });
  const message = s.write(ctx, {
    kind: "question",
    label: e.kind === "command" ? "wants to run a command" : null,
    headline: question,
    // コマンドは、下に成果物として出す。題にもう書いたことは、くり返さない
    body: detail === command || detail === title || detail === paths[0] ? null : detail
  });
  focus(ctx, s.item, message);
  if (command) s.save(ctx, { kind: "command", line: command }, message);
  s.asked(ctx, e.tool?.id);
  setDoing(ctx, s.run, s.item, null);
  update(db, "runs", s.run, { state: "waiting_user", doing: null });
  update(db, "items", s.item, {
    state: "needs_decision",
    work_state: null,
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
    `UPDATE effect_outbox SET status='cancelled',completed_at=?,
      last_error=CASE WHEN kind='prompt_engine' AND json_extract(payload,'$.handed') IS NULL
        AND json_extract(payload,'$.retry') IS NULL AND json_extract(payload,'$.cancel') IS NULL THEN 'interrupted' END
      WHERE run_id=? AND kind IN ('prompt_engine','answer_request') AND status='running'`,
    now,
    key
  );
}
export function finish(ctx: Context, s: Stream, error: Problem | null) {
  const { db, now } = ctx;
  const item = getItem(db, s.item);
  const pending = one(
    db,
    `SELECT EXISTS(SELECT 1 FROM options WHERE proposal_id=p.id AND event IS NOT NULL) event
     FROM proposals p WHERE item_id=? AND state='open'`,
    s.item
  );
  // 予定の案は、裏で進める作業でも、本人が選ぶまで待つ
  const background = item.mode === "background" && !error && !pending?.event;
  const reported = hasRunOutput(db, s.run, s.since);
  const notify = !error && !pending?.event && (item.mode === "act_and_notify" || (!pending && reported));
  const last = display(s.cwd, s.last).trim() || "Done";
  const issue = error && failure(ctx, s, error);
  const schedule = issue?.actions.find(({ recovery }) => recovery.kind === "schedule")?.recovery;
  if (
    schedule?.kind === "schedule" &&
    getSettings(db).auto_resume &&
    // 続けてすぐにまた止まったら、くり返さずに本人に聞く
    now - Number(one(db, "SELECT timer_resumed_at FROM runs WHERE id=?", s.run)?.timer_resumed_at) >= 600000
  ) {
    if (pending) run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", s.item);
    stopUntil(ctx, s.item, s.run, schedule.at);
    changed(ctx, s.item, true);
    return;
  }
  update(db, "runs", s.run, {
    timer_resumed_at: null,
    state: error ? "failed" : "succeeded",
    ended_at: now,
    doing: null
  });
  if (pending && !background && !notify && !error) {
    update(db, "items", s.item, { state: "needs_decision", work_state: null });
    const question = one(
      db,
      "SELECT id FROM messages WHERE item_id=? AND seq=(SELECT current_from_seq FROM items WHERE id=?) AND kind='proposal'",
      s.item,
      s.item
    );
    if (question) s.attachChange(db, String(question.id));
    // 頼んだあとの「どちらにしますか」のような一言は、問いの下に重ねず、作業の記録に入れる
    run(
      db,
      `UPDATE messages SET kind='work_log' WHERE item_id=? AND kind='report' AND author_kind='agent'
        AND seq>(SELECT current_from_seq FROM items WHERE id=?)`,
      s.item,
      s.item
    );
    changed(ctx, s.item, true);
    return;
  }
  if (pending) run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", s.item);
  const open = item.pull && !["merged", "closed"].includes(item.pull.state);
  linkPull(db, s.item);
  // 片づいた PR の差分には、その番号が残っている。また何かを変えると外れて、次の PR を出せる
  const change = one(
    db,
    "SELECT id,json_extract(data,'$.pull_request.number') number FROM artifacts WHERE id=?",
    changeKey(s.run)
  );
  const repo =
    change &&
    (open || change.number === null) &&
    !issue &&
    !background &&
    !notify &&
    services(db).hub &&
    target(db, s.run);
  // アカウントを切っていたら、待っても見に行けない。ふつうの答えとして見せる
  if (open && target(db, s.run) && !issue && !background && !notify && (s.published || !s.touched)) {
    update(db, "pulls", s.item, { checked_at: null, proposal_id: null, state: "checking" });
    // PR を作った回は、次の問いから読ませる。質問に答えただけの回は、その答えも問いの上に残す
    const from = one(
      db,
      "SELECT coalesce((SELECT seq FROM messages WHERE id=?),max(seq)+1) seq FROM messages WHERE item_id=?",
      (!s.published && s.report) || null,
      s.item
    );
    update(db, "items", s.item, {
      current_from_seq: from?.seq,
      state: "in_progress",
      work_state: "queued",
      unread: false,
      prep: "none",
      ai_line: null,
      state_changed_at: now
    });
    changed(ctx, s.item, true);
    return;
  }
  const first = firstSentence(last) || last;
  const question = plain(first) || first;
  if (issue) {
    const message = s.write(ctx, {
      kind: "question",
      failed: true,
      label: "stopped",
      headline: issue.title,
      body: null
    });
    focus(ctx, s.item, message);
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
    // 文の中で聞かれているときは、うっかり Enter で完了にしない
    const asked = /[?？]/.test(last);
    const proposal_id = proposal(ctx, s.item, question);
    const source = finishIssue(db, s.item);
    let seq = 0;
    if (source) insert(db, "options", { id: id("opt"), proposal_id, seq: ++seq, ...source });
    if (repo) {
      const offer = (label: string, pull_action: string, recommended: boolean) =>
        insert(db, "options", {
          id: id("opt"),
          proposal_id,
          seq: ++seq,
          label,
          pull_action,
          connector_id: repo.connector_id,
          result_text: "Working",
          next_kind: "continue_work",
          next_state: "in_progress",
          recommended
        });
      if (open) offer("Update pull request", "update", !asked);
      else {
        offer("Create pull request", "create", !asked);
        if (workflows(s.cwd)) offer("Merge when checks pass", "auto", false);
      }
    } else
      insert(db, "options", {
        id: id("opt"),
        proposal_id,
        seq: ++seq,
        label: "Looks good",
        result_text: "Marked done",
        next_kind: "other",
        next_state: "done",
        recommended: !asked && !source
      });
    insert(db, "options", {
      id: id("opt"),
      proposal_id,
      seq: seq + 1,
      label: "Write it myself",
      result_text: "",
      next_kind: "other",
      next_state: "needs_decision",
      recommended: asked
    });
    // 最後の文を、そのまま問いにする（はじめの一文が題、残りが本文）
    const rest = last.slice(first.length).trim();
    const message = s.write(
      ctx,
      { kind: "question", headline: question, body: rest || null },
      s.last ? s.report : undefined
    );
    attachLoose(db, s.run, message);
    // 前の回からの変更でも、PR にするかを聞くなら一緒に見せる
    if (repo) update(db, "artifacts", changeKey(s.run), { message_id: message });
    else s.attachChange(db, message);
    focus(ctx, s.item, message);
  }
  if (notify) {
    const report = one(
      db,
      "SELECT id FROM messages WHERE item_id=? AND kind='report' AND author_kind='agent' ORDER BY seq DESC LIMIT 1",
      s.item
    );
    if (report) {
      attachLoose(db, s.run, String(report.id));
      s.attachChange(db, String(report.id));
      focus(ctx, s.item, String(report.id));
    }
  }
  update(db, "items", s.item, {
    state: background ? "done" : "needs_decision",
    work_state: null,
    unread: !background,
    ai_line: issue?.title ?? (background ? "Ran in background" : question),
    outcome: background ? "ran_in_background" : null,
    reason: error ? "review_needed" : notify || background ? "fyi" : "decision_needed",
    prep: !notify && !background ? "proposed" : "none",
    ...(notify && !reported && item.priority_source === "ai" ? { priority: "low" } : {}),
    state_changed_at: now
  });
  changed(ctx, s.item, true);
}
