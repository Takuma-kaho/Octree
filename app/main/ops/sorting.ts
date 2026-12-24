import { Priority, type Engine } from "@shared/codes";
import { OPS } from "@shared/ops";
import type { Incoming, Sorted } from "../connectors/types";
import { all, id, insert, one, run, update, type Db } from "../db";
import { authorize } from "../db/access";
import { saveDraft } from "../db/items";
import { record } from "../db/receipts";
import { automaticProject } from "../db/search";
import { getSettings } from "../db/settings";
import { projects, rules } from "../db/world";
import { routineReview, routineTarget } from "../policy/routine";
import { changed, getItem, type Context } from "./context";
import { decide } from "./decisions";

// 理由や別の条件もあるものは、同じ人というだけで当てない。
export function matchRules(db: Db, incoming: Incoming) {
  const sender = incoming.messages.at(-1)?.from;
  const rows = all(
    db,
    `SELECT id,kind,json_extract(effect,'$.priority') priority FROM rules
   WHERE state='active' AND source!='written'
   AND json_extract(condition,'$.sender') IN (?,?) AND json_remove(condition,'$.sender')='{}'
   ORDER BY created_at DESC,rowid DESC`,
    sender?.name || null,
    sender?.address || null
  );
  return {
    hide: rows.some((r) => r.kind === "hide"),
    priority: Priority.safeParse(rows.find((r) => r.kind === "priority")?.priority).data ?? null,
    rule_ids: rows.map((r) => String(r.id))
  };
}

function applyRules({ db, now, events }: Context, incoming: Incoming, sorted: Sorted | null) {
  const local = matchRules(db, incoming);
  const ids = new Set([...local.rule_ids, ...(sorted?.rule_ids ?? [])]);
  let hide = local.hide,
    priority = local.priority,
    hit = false;
  for (const r of all(
    db,
    "SELECT id,kind,source,json_extract(condition,'$.sender') sender FROM rules WHERE state='active'"
  )) {
    if (!ids.has(String(r.id))) continue;
    const sender = incoming.messages.at(-1)?.from;
    if (r.sender && r.sender !== sender?.name && r.sender !== sender?.address) continue;
    if (r.source === "priority_change" && !local.rule_ids.includes(String(r.id))) continue;
    if (r.kind === "hide" || (r.source === "written" && sorted?.need === "none")) hide = true;
    if (sorted && (r.kind === "priority" || (r.source === "written" && sorted.priority !== "medium")))
      priority ??= sorted.priority;
    run(db, "UPDATE rules SET hits=hits+1,last_hit_at=? WHERE id=?", now, r.id!);
    hit = true;
  }
  if (hit) events.push({ type: "world.changed", lists: { rules: rules(db) } });
  return { hide, priority };
}

export function prepareReply(
  ctx: Context,
  item_id: string,
  body: string | null,
  engine: Engine | null,
  label: string,
  canReply = true,
  review = false
) {
  const { db, now } = ctx,
    item = getItem(db, item_id);
  const drafted = !!body && canReply && saveDraft(db, item, body, now, { actor: "system" });
  if (drafted)
    run(
      db,
      `UPDATE messages SET engine=?,trust='external_untrusted',send_label=?,"to"=?,at=? WHERE item_id=? AND kind='draft'`,
      engine,
      label,
      item.sender ?? "",
      now,
      item_id
    );
  else
    run(
      db,
      `DELETE FROM messages WHERE item_id=? AND kind='draft' AND author_kind='agent' AND original_body=body`,
      item_id
    );
  const hasDraft = !!one(db, "SELECT 1 FROM messages WHERE item_id=? AND kind='draft'", item_id);
  run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", item_id);
  const proposal_id = id("prp");
  insert(db, "proposals", { id: proposal_id, item_id, question: item.title, state: "open", created_at: now });
  let seq = 0;
  function option(label: string, next_kind: string, result_text: string, action: string | null = null) {
    insert(db, "options", {
      id: id("opt"),
      proposal_id,
      seq: ++seq,
      label,
      next_kind,
      result_text,
      action,
      next_state: result_text ? "done" : "needs_decision",
      recommended: seq === 1 && !action,
      connector_id: item.connector_id
    });
  }
  if (!canReply) option("Mark done", "other", "Marked done");
  else {
    if (hasDraft) option(label, "send_reply", "Sent to " + item.sender);
    if (review) option("Approve", "comment", "Approved", "approve");
    option("Write it myself", "other", "");
  }
  update(db, "items", item_id, { prep: hasDraft ? "drafted" : review && canReply ? "proposed" : "none" });
  return drafted;
}

function delegate(ctx: Context, item_id: string, body: string, engine: Engine, model: string) {
  const { db, now } = ctx;
  const target = routineTarget(db, item_id);
  const agent = one(db, "SELECT id FROM agents WHERE engine=?", engine);
  if (!agent || !target) return;
  const key = id("run");
  run(db, "UPDATE conversations SET routine_body=? WHERE item_id=?", body, item_id);
  const caller = { actor: "agent", id: key, permission: "ask", trust: "external_untrusted" } as const;
  insert(db, "runs", {
    id: key,
    item_id,
    agent_id: agent.id,
    started_by: "automation",
    model,
    effort: "low",
    speed: "standard",
    permission: caller.permission,
    trust: caller.trust,
    state: "working",
    started_at: now,
    routine_target: target
  });
  const input = OPS.reply.input.parse({ item_id, body, attachments: [], choice: null });
  const route = authorize(db, caller, "reply", input, routineReview(db, item_id, key));
  if (route.result !== "grace" && route.result !== "direct") {
    run(db, "DELETE FROM runs WHERE id=?", key);
    run(db, "UPDATE conversations SET routine_body=NULL WHERE item_id=?", item_id);
    return;
  }
  const opId = id("op");
  const result = decide({ ...ctx, caller, route, opId }, { name: "reply", input });
  record(db, opId, caller, route, "reply", input, OPS.reply.output.parse(result), now, false);
  return true;
}

export function applySorted(ctx: Context, item_id: string, incoming: Incoming, sorted: Sorted | null): void {
  const { db, now } = ctx,
    item = getItem(db, item_id);
  const { hide, priority } = applyRules(ctx, incoming, sorted);
  const settings = getSettings(db);
  const review = item.source === "github" && incoming.kind === "review";
  const reason = sorted
    ? (
        {
          reply: "reply_needed",
          decision: "decision_needed",
          review: "review_needed",
          fyi: "fyi",
          none: "maybe"
        } as const
      )[sorted.need]
    : incoming.automatic
      ? "fyi"
      : incoming.kind === "review"
        ? "review_needed"
        : incoming.kind === "ci" || !incoming.reply
          ? "decision_needed"
          : "reply_needed";
  let project_id = item.project_id;
  if (!project_id && settings.auto_sort) {
    const active = projects(db).filter((p) => !p.archived);
    project_id =
      active.find((p) => p.id === sorted?.project_id)?.id ??
      automaticProject(
        db,
        active,
        incoming.title + " " + (incoming.messages.at(-1)?.body ?? "").slice(0, 4000)
      )?.id ??
      null;
  }
  update(db, "items", item_id, {
    ai_line: sorted?.line ?? null,
    reason,
    project_id,
    ...(item.priority_source === "ai" && (priority || sorted)
      ? { priority: priority ?? sorted?.priority, priority_source: priority ? "learned" : "ai" }
      : {})
  });
  run(db, "UPDATE conversations SET routine_body=NULL WHERE item_id=?", item_id);
  const engine = sorted?.engine ?? settings.default_model.engine;
  const channel = incoming.reply?.to[0]?.name;
  const label =
    item.source === "gmail"
      ? "Send email"
      : item.source === "slack" && channel?.startsWith("#")
        ? "Reply in " + channel
        : "Send reply";
  const body = sorted?.draft?.trim() || null;
  const drafted = prepareReply(ctx, item_id, body, engine, label, !!incoming.reply, review);
  if (hide && item.state !== "hidden") {
    update(db, "items", item_id, { state: "hidden", state_changed_at: now, unread: false });
    insert(db, "decisions", {
      id: id("dec"),
      item_id,
      kind: "hide",
      decided_by: "policy",
      at: now,
      commit_at: now
    });
  } else if (
    item.state === "needs_decision" &&
    drafted &&
    body &&
    sorted?.routine &&
    sorted.need === "reply" &&
    !review &&
    !incoming.automatic &&
    incoming.messages.at(-1)?.mine === false &&
    delegate(ctx, item_id, body, engine, sorted.model ?? settings.default_model.model)
  )
    return;
  changed(ctx, item_id, true);
}
