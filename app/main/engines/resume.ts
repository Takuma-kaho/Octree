import { one, run, update } from "../db";
import { currentRun } from "../db/items";
import { changed, fail, getItem, required, type Context } from "../ops/context";
import { services } from "../ops/services";

export function stopUntil({ db, now }: Context, itemId: string, runId: string, at: number) {
  update(db, "items", itemId, {
    state: "in_progress",
    work_state: "stopped",
    ai_line: null,
    prep: "none",
    unread: false,
    state_changed_at: now
  });
  update(db, "runs", runId, {
    state: "stopped",
    doing: null,
    stopped_at: now,
    ended_at: null,
    resume_at: at,
    waiting_for: "usage_exhausted"
  });
}

// 本人が選んだとき。null は予約だけを取り消す。
export function scheduleResume(ctx: Context, itemId: string, at: number | null) {
  const { db, now } = ctx;
  if (ctx.caller.actor !== "user" || (at !== null && !services(db).live)) fail("not_allowed");
  const item = getItem(db, itemId);
  const session = required(currentRun(db, itemId));
  if (at !== null && (!Number.isSafeInteger(at) || at <= now || at > 8640000000000000))
    fail("invalid_request");
  if (session.state === "failed" && at !== null && item.state === "needs_decision") {
    const ended = one(
      db,
      "SELECT json_extract(payload,'$.error') error FROM run_events WHERE run_id=? AND event_type='ended' ORDER BY seq DESC LIMIT 1",
      session.id
    );
    if (ended?.error !== "usage_exhausted" && ended?.error !== "rate_limited") fail("not_allowed");
    run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", itemId);
    stopUntil(ctx, itemId, session.id, at);
  } else if (session.state !== "stopped" || item.state !== "in_progress") fail("not_allowed");
  else update(db, "runs", session.id, { resume_at: at });
  return { item: changed(ctx, itemId, true) };
}
