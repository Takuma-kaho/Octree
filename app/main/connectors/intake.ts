import { id, insert, one, run, update, type Db } from "../db";
import { sourceName } from "../db/search";
import { attachIncoming } from "../ops/attachments";
import { changed, getItem, type Context } from "../ops/context";
import { applySorted, matchRules } from "../ops/sorting";
import type { EventInfo } from "@shared/model/item";
import type { Incoming, IncomingMessage, LiveService, Settled, Sorted } from "./types";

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
    quote: m.quote?.trim() || null,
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
export function needsSort(db: Db, key: string, service: LiveService, x: Incoming, every = false) {
  const old = existing(db, key, x);
  const last = x.messages.at(-1);
  if (every && last && !last.mine)
    return !old || (old.deleted_at === null && fresh(db, String(old.id), last));
  if (
    old &&
    (old.deleted_at !== null ||
      (old.state === "hidden" && !x.broke) ||
      pending(db, String(old.id)) ||
      !x.messages.some((m) => fresh(db, String(old.id), m)))
  )
    return false;
  return !x.messages.at(-1)?.mine && !matchRules(db, x, key, service).hide;
}

// その日のほかの予定が動いただけのとき。並べ直したり、知らせたりはしない
export function refreshEvent(ctx: Context, key: string, remote: string, event: EventInfo) {
  const { db } = ctx,
    value = JSON.stringify(event);
  const row = one(
    db,
    `SELECT i.id FROM items i JOIN conversations t ON t.item_id=i.id
    WHERE i.connector_id=? AND i.external_id=? AND i.deleted_at IS NULL AND i.state='needs_decision' AND t.event IS NOT ?`,
    key,
    remote,
    value
  );
  if (!row) return;
  run(db, "UPDATE conversations SET event=? WHERE item_id=?", value, String(row.id));
  changed(ctx, String(row.id), true);
}

// PR にコミットが足されただけのとき。見せている変更と、決めるときの版をそろえる
export function refreshChange(ctx: Context, key: string, x: Incoming) {
  const { db } = ctx,
    head = x.reply?.meta.head;
  const old = existing(db, key, x);
  if (!old || !head || !x.change || old.deleted_at !== null || old.state !== "needs_decision") return;
  const item = String(old.id);
  if (
    !run(
      db,
      "UPDATE conversations SET reply=? WHERE item_id=? AND json_extract(reply,'$.meta.head') IS NOT ?",
      JSON.stringify(x.reply),
      item,
      head
    ).changes
  )
    return;
  const art = one(
    db,
    "SELECT id FROM artifacts WHERE item_id=? AND kind='code_change' ORDER BY rowid DESC LIMIT 1",
    item
  );
  if (art) update(db, "artifacts", String(art.id), { data: x.change });
  changed(ctx, item, true);
}

const HOW = {
  replied: "Replied in ",
  archived: "Archived in ",
  closed: "Closed in ",
  passed: "Closed: a later check passed",
  merged: "Closed: the PR was merged",
  dropped: "Closed: the PR was closed"
};
export function resolved(
  ctx: Context,
  key: string,
  remote: string,
  how: "replied" | "archived" | "closed" | Settled
) {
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
  const line = HOW[how];
  update(db, "items", item, {
    state: "done",
    work_state: null,
    state_changed_at: now,
    ai_line: line.endsWith(" ") ? line + sourceName(getItem(db, item)) : line,
    outcome: how === "replied" ? "replied" : "marked_done",
    unread: false
  });
  if (how === "archived") run(db, "UPDATE conversations SET archived=1 WHERE item_id=?", item);
  run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", item);
  changed(ctx, item, true);
}

export function intake(
  ctx: Context,
  key: string,
  service: LiveService,
  x: Incoming,
  sorted: Sorted | null,
  matches: string[] = [],
  handoff = false
) {
  const { db, now } = ctx,
    old = existing(db, key, x),
    last = x.messages.at(-1);
  if (!last || (old && old.deleted_at !== null) || (!old && last.mine)) return;
  const item = old ? String(old.id) : id("itm");
  // 中止された予定は、相手のところに題が残っていないことがある
  const keep = old && x.event?.cancelled && x.title !== old.title && !x.messages.some((m) => m.body);
  const base = {
    sender_name: keep ? old.sender_name : last.from.name,
    title: keep ? old.title : x.title,
    arrived_at: last.at,
    unread: true
  };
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
  const trigger = !last.mine && matches.length > 0 && fresh(db, item, last);
  const added: (ReturnType<typeof append> & { mine: boolean })[] = [];
  for (const m of x.messages) if (fresh(db, item, m)) added.push({ ...append(db, item, m), mine: m.mine });
  // はじめて入る長い会話は、本人が最後に書いたあとの、新しい3通までを開いておく（前のやり取りはたたむ）
  if (!old && added.length) {
    const shown = x.kind === "ci" ? 1 : 3;
    const from = Math.max(added.findLastIndex((m) => m.mine) + 1, added.length - shown);
    update(db, "items", item, { current_from_seq: added[from]?.seq ?? 1 });
  }
  if (last.mine) {
    if (added.length) {
      resolved(ctx, key, x.id, "replied");
      changed(ctx, item, true);
    }
    return;
  }
  if (!added.length) return;
  if (trigger)
    for (const automation_id of new Set(matches))
      insert(db, "arrivals", {
        id: id("arr"),
        automation_id,
        item_id: item,
        message_id: added.at(-1)!.key,
        at: last.at
      });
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
    "UPDATE conversations SET url=?,subject=?,reply=?,event=?,attempts=0,retry_at=0 WHERE item_id=?",
    x.url,
    x.title,
    x.reply ? JSON.stringify(x.reply) : null,
    x.event ? JSON.stringify({ ...x.event, free: undefined }) : null,
    item
  );
  if (pending(db, item)) {
    update(db, "items", item, base);
    changed(ctx, item, true);
    return;
  }
  // 隠した CI も、main が新しく落ちたら、もう一度出す（隠す決まりに当たるものは、下でまた隠れる）
  const hidden = old?.state === "hidden" && !x.broke;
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
    state: hidden ? "hidden" : handoff ? "done" : "needs_decision",
    work_state: null,
    outcome: null,
    ai_line: handoff ? "Handed to an automation" : null,
    ...(handoff ? { unread: false } : {}),
    prep: draft ? "drafted" : "none",
    state_changed_at: now,
    ...(old?.state === "done" || (old && x.kind === "ci")
      ? { current_from_seq: (x.kind === "ci" ? added.at(-1)! : added[0]!).seq }
      : {})
  });
  if (!hidden && !handoff) applySorted(ctx, item, x, sorted);
  changed(ctx, item, true);
}
