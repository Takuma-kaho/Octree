import type { SQLOutputValue } from "node:sqlite";
import { services } from "./services";
import type { ItemSummary } from "@shared/model/item";
import { id as newId, insert, update, one, json, run, type Row } from "../db";
import { holds } from "../db/items";
import { setCount } from "../db/learning";
import { reindex } from "../db/search";
import { recent, rules } from "../db/world";
import { changed, fail, getItem, required, type Context } from "./context";
import type { Learning } from "./learning";

export interface Change extends Learning {
  item: Partial<ItemSummary> & { agent_id?: SQLOutputValue };
  proposal?: string;
  request?: string;
  run?: Row;
  new_run?: string;
  child?: string;
  message?: string;
  uploaded?: string[];
}
export function saveUndo(
  { db, opId, now }: Context,
  itemId: string,
  key: string,
  until: number,
  previous: Change
) {
  insert(db, "undo_changes", { id: key, item_id: itemId, op_id: opId, until, previous });
  return until > now ? { id: key, until } : null;
}
// 時計が戻っても、一度エンジンに渡した判断は取り消せない。
const handed =
  "SELECT 1 FROM effect_outbox WHERE kind IN ('prompt_engine','answer_request') AND status!='pending'";
// 直前の判断が、取り消しを待ってからエンジンか外へ渡すものなら true。続きを頼むと、2回はじまったり、
// あとから届いた送信の結果で、作業中の案件が戻されたりする。
// 完了にしただけなど、渡すもののない判断は、続きを頼んだところで取り消せなくする
export function pendingDecision({ db, now }: Context, item: string, runId: string) {
  const waits =
    one(
      db,
      `SELECT 1 FROM effect_outbox WHERE status='pending' AND kind IN ('prompt_engine','answer_request') AND available_at>?
       AND (run_id=? OR op_id IN (SELECT u.op_id FROM undo_changes u JOIN decisions d ON d.id=u.id WHERE u.item_id=? AND u.undone_at IS NULL))`,
      now,
      runId,
      item
    ) ?? one(db, "SELECT 1 FROM outbound WHERE item_id=? AND state IN ('waiting','sending')", item);
  if (waits) return true;
  run(
    db,
    `UPDATE undo_changes SET until=? WHERE item_id=? AND undone_at IS NULL AND until>? AND id IN (SELECT id FROM decisions)`,
    now,
    item,
    now
  );
  return false;
}
// 処理ロジック5-1。本人の取り消しと送信前の差し戻しは同じ復元を使う。
export function undo(ctx: Context, key: string, returning = false, failed = false) {
  const { db, now, events } = ctx;
  const entry = required(
    one(
      db,
      "SELECT * FROM undo_changes WHERE id=? OR id=(SELECT decision_id FROM outbound WHERE id=?)",
      key,
      key
    )
  );
  const id = String(entry.id),
    itemId = String(entry.item_id);
  const send = one(db, "SELECT * FROM outbound WHERE decision_id=?", id);
  if (
    entry.undone_at !== null ||
    (!returning && (Number(entry.until) <= now || one(db, `${handed} AND op_id=?`, entry.op_id!))) ||
    (send && send.state !== "waiting")
  )
    fail("timeout", "The undo period has ended. Open the item to review it.");
  const prev = json(entry.previous) as Change;
  if (
    !returning &&
    services(db).live &&
    prev.request &&
    prev.run &&
    one(db, "SELECT 1 FROM runs WHERE id=? AND state='stopped'", prev.run.id!)
  )
    fail("timeout");
  // 移したあとに作業が始まっていたら、フォルダだけを戻せない
  if (prev.item.project_id !== undefined && holds(db, itemId)) fail("timeout");
  // 判断・優先度・プロジェクトは別の列を戻す。新しい同種の変更や同じ学習回数だけを守る。
  if (
    !returning &&
    one(
      db,
      `SELECT 1 FROM undo_changes WHERE undone_at IS NULL
       AND rowid>(SELECT rowid FROM undo_changes WHERE id=?)
       AND ((item_id=? AND CASE WHEN json_type(previous,'$.item.priority') IS NOT NULL THEN 'priority'
         WHEN json_type(previous,'$.item.project_id') IS NOT NULL THEN 'project' ELSE 'decision' END=?)
         OR json_extract(previous,'$.counter')=?)`,
      id,
      itemId,
      prev.item.priority !== undefined
        ? "priority"
        : prev.item.project_id !== undefined
          ? "project"
          : "decision",
      prev.counter ?? null
    )
  )
    fail("timeout");
  update(db, "undo_changes", id, { undone_at: now });
  update(db, "decisions", id, { undone_at: now });
  run(
    db,
    "UPDATE effect_outbox SET status='cancelled',completed_at=? WHERE op_id=? AND status='pending'",
    now,
    entry.op_id!
  );
  if (send) {
    // 初回の受領照合は送信待ちのまま行う。遅れて届く答えも無効にする。
    run(
      db,
      "UPDATE effect_outbox SET status='cancelled',completed_at=? WHERE op_id=? AND kind='send_outbound' AND status='running'",
      now,
      entry.op_id!
    );
    update(db, "outbound", String(send.id), { state: "cancelled" });
    if (returning && !failed)
      insert(db, "logs", {
        id: newId("log"),
        actor: "system",
        op: "send_cancelled",
        target_kind: "outbound",
        target_id: send.id,
        at: now
      });
    if (!failed)
      events.push({ type: "send.ended", outbound_id: String(send.id), item_id: itemId, result: "returned" });
  }
  if (prev.new_run) {
    run(db, "UPDATE effect_outbox SET run_id=NULL WHERE run_id=? AND status='cancelled'", prev.new_run);
    run(db, "DELETE FROM runs WHERE id=?", prev.new_run);
  }
  for (const key of prev.uploaded ?? []) {
    const file = one(db, "DELETE FROM artifacts WHERE id=? AND item_id=? RETURNING file_path", key, itemId);
    if (typeof file?.file_path === "string") services(db).storage.remove(file.file_path);
  }
  if (prev.message) run(db, "DELETE FROM messages WHERE id=?", prev.message);
  if (prev.child) {
    update(db, "items", prev.child, { state: "hidden" });
    changed(ctx, prev.child);
    update(db, "items", prev.child, { deleted_at: now });
    reindex(db, prev.child);
  }
  if (prev.counter) setCount(db, prev.counter, prev.before ?? 0);
  if (prev.rule_id) {
    run(db, "DELETE FROM rules WHERE id=?", prev.rule_id);
    events.push({ type: "world.changed", lists: { rules: rules(db) } });
  }
  return restoreItem(ctx, itemId, prev, !failed);
}

function restoreItem(ctx: Context, itemId: string, prev: Change, restored = true) {
  const { db, events } = ctx;
  const hidden = getItem(db, itemId).state === "hidden";
  if (prev.proposal) update(db, "proposals", prev.proposal, { state: "open" });
  if (prev.request)
    update(db, "requests", prev.request, { state: "pending", answer: null, answered_by: null });
  if (prev.run) update(db, "runs", String(prev.run.id), prev.run);
  update(db, "items", itemId, prev.item);
  if (hidden) events.push({ type: "world.changed", lists: { recent: recent(db) } });
  return { item: changed(ctx, itemId, true, restored) };
}

// 非表示を解くときは案件だけを戻し、理由から学習した決まりは残す（処理ロジック5-1）。
export function unhide(ctx: Context, itemId: string) {
  const { db, now } = ctx;
  if (getItem(db, itemId).state !== "hidden") fail("duplicate");
  const last = one(
    db,
    `SELECT d.id,d.at,u.previous,u.op_id FROM decisions d
    LEFT JOIN undo_changes u ON u.id=d.id AND u.undone_at IS NULL
    WHERE d.item_id=? AND d.kind='hide' AND d.undone_at IS NULL
    ORDER BY d.at DESC,d.rowid DESC LIMIT 1`,
    itemId
  );
  if (last) {
    update(db, "decisions", String(last.id), { undone_at: now });
    update(db, "undo_changes", String(last.id), { undone_at: now });
  }
  if (!last?.previous)
    return restoreItem(ctx, itemId, {
      item: {
        state: "needs_decision",
        work_state: null,
        outcome: null,
        unread: true,
        state_changed_at: now
      }
    });
  const prev = json(last.previous) as Change;
  if (services(db).live && prev.request && prev.run) {
    // まだ止めていなければ取り消す。閉じた確認は復活させない。
    const pending = run(
      db,
      "UPDATE effect_outbox SET status='cancelled',completed_at=? WHERE op_id=? AND status='pending' AND json_extract(payload,'$.cancel')=1",
      now,
      last.op_id!
    );
    if (!pending.changes) {
      delete prev.request;
      delete prev.proposal;
      prev.run = { id: prev.run.id!, state: "stopped", stopped_at: now, ended_at: null };
      prev.item = { ...prev.item, state: "in_progress", work_state: "stopped", ai_line: null, prep: "none" };
    }
  }
  // 取り消しとちがって、いつでも戻せる。隠しているあいだに届いたものは、前の値で上書きしない
  if (one(db, "SELECT 1 FROM proposals WHERE item_id=? AND state='open'", itemId)) delete prev.proposal;
  if (prev.request && !one(db, "SELECT 1 FROM requests WHERE id=? AND state='cancelled'", prev.request))
    delete prev.request;
  if (one(db, "SELECT 1 FROM messages WHERE item_id=? AND author_kind!='user' AND at>?", itemId, last.at!)) {
    prev.item.unread = true;
    delete prev.item.ai_line;
  }
  return restoreItem(ctx, itemId, prev);
}
