import { Priority } from "@shared/codes";
import { all, id, insert, one, run, update, type Db } from "../db";
import { sourceName } from "../db/search";
import { rules } from "../db/world";
import { attachIncoming } from "../ops/attachments";
import { changed, getItem, type Context } from "../ops/context";
import { applySorted } from "../ops/sorting";
import type { Incoming, IncomingMessage, LiveService, Sorted } from "./types";

function color(name: string) {
  const colors = ["#C98A5B", "#5B8AC9", "#6B7280", "#52525B"];
  return colors[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0) % colors.length];
}
function append(db: Db, item: string, m: IncomingMessage) {
  const key = id("msg");
  const seq = Number(one(db, "SELECT coalesce(max(seq),0)+1 n FROM messages WHERE item_id=?", item)?.n);
  insert(db, "messages", {
    id: key,
    item_id: item,
    seq,
    external_id: m.id,
    author_kind: m.mine ? "user" : "person",
    author_name: m.from.name,
    author_address: m.from.address,
    author_color: color(m.from.name),
    kind: "message",
    body: m.body,
    at: m.at,
    failed: false,
    trust: "external_untrusted"
  });
  let size = 0;
  const attachments = [];
  for (const f of m.files) {
    if (f.data.length > 10 * 1024 * 1024 || size + f.data.length > 25 * 1024 * 1024) continue;
    size += f.data.length;
    attachments.push(attachIncoming(db, item, key, f.name, f.data));
  }
  if (attachments.length) update(db, "messages", key, { attachments });
  return { key, seq };
}

function existing(db: Db, key: string, x: Incoming) {
  return one(db, "SELECT * FROM items WHERE connector_id=? AND external_id=?", key, x.id);
}
function fresh(db: Db, item: string, m: IncomingMessage) {
  return !one(db, "SELECT 1 FROM messages WHERE item_id=? AND external_id=?", item, m.id);
}
function pending(db: Db, item: string) {
  return one(db, "SELECT 1 FROM outbound WHERE item_id=? AND state IN ('waiting','sending')", item);
}
function matching(db: Db, key: string, service: LiveService, x: Incoming) {
  return all(
    db,
    `SELECT id,kind,json_extract(effect,'$.priority') priority FROM rules
 WHERE state='active' AND kind IN ('hide','priority') AND json_extract(condition,'$.sender')=?
 AND coalesce(json_extract(condition,'$.source'),?)=?
 AND coalesce(json_extract(condition,'$.connector_id'),?)=?
 AND coalesce(json_extract(condition,'$.scope'),?) IS ? ORDER BY created_at DESC`,
    x.messages.at(-1)?.from.name ?? null,
    service,
    service,
    key,
    key,
    x.scope,
    x.scope
  );
}
export function needsSort(db: Db, key: string, service: LiveService, x: Incoming) {
  const old = existing(db, key, x);
  if (
    old &&
    (old.deleted_at !== null ||
      old.state === "hidden" ||
      pending(db, String(old.id)) ||
      !x.messages.some((m) => fresh(db, String(old.id), m)))
  )
    return false;
  return !x.messages.at(-1)?.mine && !matching(db, key, service, x).some((r) => r.kind === "hide");
}

export function resolved(ctx: Context, key: string, remote: string, archived: boolean) {
  const { db, now } = ctx;
  const row = one(
    db,
    "SELECT id FROM items WHERE connector_id=? AND external_id=? AND deleted_at IS NULL AND state='needs_decision'",
    key,
    remote
  );
  if (!row) return;
  const item = String(row.id);
  if (
    pending(db, item) ||
    one(db, "SELECT 1 FROM undo_changes WHERE item_id=? AND undone_at IS NULL AND until>?", item, now)
  )
    return;
  const label = sourceName(getItem(db, item));
  update(db, "items", item, {
    state: "done",
    work_state: null,
    state_changed_at: now,
    ai_line: (archived ? "Archived in " : "Replied in ") + label,
    outcome: archived ? "marked_done" : "replied",
    unread: false
  });
  if (archived) run(db, "UPDATE conversations SET archived=1 WHERE item_id=?", item);
  run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", item);
  changed(ctx, item, true);
}

export function intake(ctx: Context, key: string, service: LiveService, x: Incoming, sorted: Sorted | null) {
  const { db, now } = ctx,
    old = existing(db, key, x),
    last = x.messages.at(-1);
  if (!last || (old && old.deleted_at !== null) || (!old && last.mine)) return;
  const item = old ? String(old.id) : id("itm");
  const base = { sender_name: last.from.name, title: x.title, arrived_at: last.at, unread: true };
  if (!old) {
    insert(db, "items", {
      id: item,
      connector_id: key,
      external_id: x.id,
      origin: "connector",
      source: service,
      state: "needs_decision",
      priority: "medium",
      priority_source: "ai",
      reason: "reply_needed",
      prep: "none",
      state_changed_at: now,
      ...base
    });
    insert(db, "conversations", { item_id: item, connector_id: key, external_id: x.id });
  }
  const added: (ReturnType<typeof append> & { mine: boolean })[] = [];
  for (const m of x.messages) if (fresh(db, item, m)) added.push({ ...append(db, item, m), mine: m.mine });
  // はじめて入る長い会話は、本人が最後に書いたあとの、新しい3通までを開いておく（前のやり取りはたたむ）
  if (!old && added.length) {
    const from = Math.max(added.findLastIndex((m) => m.mine) + 1, added.length - 3);
    update(db, "items", item, { current_from_seq: added[from]?.seq ?? 1 });
  }
  if (last.mine) {
    if (added.length) {
      resolved(ctx, key, x.id, false);
      changed(ctx, item, true);
    }
    return;
  }
  if (!added.length) return;
  if (x.change)
    insert(db, "artifacts", {
      id: id("art"),
      item_id: item,
      message_id: added.at(-1)!.key,
      trust: "external_untrusted",
      name: x.title,
      kind: "code_change",
      data: x.change
    });
  run(
    db,
    "UPDATE conversations SET url=?,subject=?,reply=?,attempts=0,retry_at=0 WHERE item_id=?",
    x.url,
    x.title,
    x.reply ? JSON.stringify(x.reply) : null,
    item
  );
  if (pending(db, item)) {
    update(db, "items", item, base);
    changed(ctx, item, true);
    return;
  }
  const matches = matching(db, key, service, x);
  const hidden = old?.state === "hidden" || matches.some((r) => r.kind === "hide");
  const priority = Priority.safeParse(matches.find((r) => r.kind === "priority")?.priority);
  run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", item);
  run(db, "UPDATE conversations SET routine_body=NULL WHERE item_id=?", item);
  if (old?.state === "done") {
    run(
      db,
      "DELETE FROM messages WHERE item_id=? AND kind='draft' AND author_kind!='user' AND body=original_body",
      item
    );
    run(
      db,
      "UPDATE undo_changes SET undone_at=? WHERE item_id=? AND undone_at IS NULL AND until>? AND json_extract(previous,'$.item.state')='needs_decision'",
      now,
      item,
      now
    );
  }
  const draft = one(db, "SELECT 1 FROM messages WHERE item_id=? AND kind='draft'", item);
  update(db, "items", item, {
    ...base,
    state: hidden ? "hidden" : "needs_decision",
    work_state: null,
    outcome: null,
    ai_line: null,
    prep: draft ? "drafted" : "none",
    state_changed_at: now,
    ...(old?.state === "done" ? { current_from_seq: added[0]!.seq } : {}),
    ...(priority.success && old?.priority_source !== "user"
      ? { priority: priority.data, priority_source: "learned" }
      : {})
  });
  for (const rule of matches) run(db, "UPDATE rules SET hits=hits+1,last_hit_at=? WHERE id=?", now, rule.id!);
  if (matches.length) ctx.events.push({ type: "world.changed", lists: { rules: rules(db) } });
  if (!hidden)
    applySorted(
      ctx,
      item,
      x,
      sorted ? { ...sorted, rule_ids: sorted.rule_ids.filter((k) => !matches.some((r) => r.id === k)) } : null
    );
  changed(ctx, item, true);
}
