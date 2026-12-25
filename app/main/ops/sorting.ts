import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Priority, type Engine } from "@shared/codes";
import { expand } from "../git";
import { OPS } from "@shared/ops";
import type { EventInfo } from "@shared/model/item";
import type { Incoming, Move, Rsvp, Sorted } from "../connectors/types";
import { all, id, insert, one, run, update, type Db, type Row } from "../db";
import { authorize } from "../db/access";
import { saveDraft } from "../db/items";
import { record } from "../db/receipts";
import { automaticProject } from "../db/search";
import { getSettings } from "../db/settings";
import { projects, rules } from "../db/world";
import { routineReview, routineTarget } from "../policy/routine";
import { changed, getItem, type Context } from "./context";
import { decide } from "./decisions";

// この届いたものに、当てはまるかもしれない決まり
function rulesFor(db: Db, incoming: Incoming, connector?: string, service?: string) {
  const sender = incoming.messages.at(-1)?.from;
  return all(
    db,
    `SELECT id,kind,source,json_extract(effect,'$.priority') priority,
   json_extract(condition,'$.sender') sender,
   json_remove(condition,'$.sender','$.connector_id','$.source','$.service','$.scope')='{}' simple
   FROM rules WHERE state='active'
   AND (json_extract(condition,'$.source') IS NULL OR json_extract(condition,'$.source')=?)
   AND (json_extract(condition,'$.service') IS NULL OR json_extract(condition,'$.service')=?)
   AND (json_extract(condition,'$.connector_id') IS NULL OR json_extract(condition,'$.connector_id')=?)
   AND (json_extract(condition,'$.scope') IS NULL OR json_extract(condition,'$.scope')=?)
   ORDER BY created_at DESC,rowid DESC`,
    service ?? null,
    service ?? null,
    connector ?? null,
    incoming.scope
  )
    .filter((r) => !r.sender || r.sender === sender?.name || r.sender === sender?.address)
    .map((r): Row => ({ ...r, sure: Number(!!r.sender && !!r.simple && r.source !== "written") }));
}
// 自動チェックの失敗は決まった知らせなので、AI に読ませない。文で書いた決まりがあるときだけ、当てはまるかを読む
export function readsWithAi(db: Db, incoming: Incoming, connector: string, service: string): boolean {
  if (incoming.automatic) return false;
  if (incoming.kind !== "ci") return true;
  return rulesFor(db, incoming, connector, service).some(
    (r) => !r.sure && (r.source === "written" || r.kind === "hide")
  );
}
// 理由や別の条件もあるものは、同じ人というだけで当てない。
export function matchRules(
  db: Db,
  incoming: Incoming,
  connector?: string,
  service?: string,
  sorted?: Sorted | null
) {
  const ids = new Set(sorted?.rule_ids);
  const rows = rulesFor(db, incoming, connector, service).filter(
    (r) => r.sure || (r.source !== "priority_change" && ids.has(String(r.id)))
  );
  const direct = Priority.safeParse(rows.find((r) => r.kind === "priority" && r.priority)?.priority).data;
  const written = rows.some((r) => r.source === "written" && r.kind === "recommendation");
  const hide = rows.some((r) => r.kind === "hide") || (written && sorted?.need === "none");
  const byPriority =
    rows.some((r) => r.kind === "priority") || (written && !hide && sorted?.priority !== "medium");
  return {
    hide,
    priority: direct ?? (byPriority ? sorted?.priority : null) ?? null,
    rule_ids: rows.map((r) => String(r.id))
  };
}

// 招待：空いていれば出席をすすめ、重なっていれば別の時間のお願いを先に出す。お願いの文がなければ、どれもすすめない
function answers({ cancelled, before, day }: EventInfo, draft: boolean): Answer[] {
  if (cancelled) return [];
  const busy = day.some((e) => e.overlaps);
  const list: Answer[] = [
    { label: before ? "Still attend" : "Attend", rsvp: "accepted", result: "Accepted" },
    { label: "Decline", rsvp: "declined", result: "Declined" }
  ];
  if (draft) list.unshift({ label: "Ask for another time", rsvp: "tentative", result: "" });
  else list.push({ label: "Maybe", rsvp: "tentative", result: "Answered maybe" });
  return list.map((a, i) => ({ ...a, best: !i && (draft || !busy) }));
}
interface Answer {
  label: string;
  rsvp: Rsvp;
  // 空なら、下書きを送る
  result: string;
  best?: boolean;
}

export function prepareReply(
  ctx: Context,
  item_id: string,
  body: string | null,
  engine: Engine | null,
  label: string,
  canReply = true,
  review = false,
  event: EventInfo | null = null,
  move: Move | null = null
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
  function option(
    label: string,
    next_kind: string,
    result_text: string,
    action: string | null = null,
    answer: Answer | null = null,
    to: Move | null = null
  ) {
    insert(db, "options", {
      id: id("opt"),
      proposal_id,
      seq: ++seq,
      label,
      next_kind,
      result_text,
      action,
      rsvp: answer?.rsvp ?? null,
      move: to?.id ?? null,
      next_state: result_text ? "done" : "needs_decision",
      recommended: answer ? !!answer.best : seq === 1 && !action && !to,
      connector_id: item.connector_id
    });
  }
  if (!canReply || event?.cancelled) option("Mark done", "other", "Marked done");
  else if (event)
    for (const a of answers(event, hasDraft))
      option(a.label, a.result ? "comment" : "send_reply", a.result || "Sent to " + item.sender, null, a);
  else {
    if (hasDraft) option(label, "send_reply", "Sent to " + item.sender);
    if (review) option("Approve", "comment", "Approved", "approve");
    if (move) option("Move to " + move.name, "comment", "Moved to " + move.name, null, null, move);
    option("Write it myself", "other", "");
  }
  update(db, "items", item_id, {
    prep: hasDraft ? "drafted" : (review || event || move) && canReply ? "proposed" : "none"
  });
  return drafted;
}

// 同じリポジトリのフォルダを持つか。自分で選んだフォルダは、Git の設定を見る
function holdsRepo(folder: { path: string; github_repo: string | null }, repo: string | null) {
  if (!repo) return false;
  const name = repo.toLowerCase();
  if (folder.github_repo) return folder.github_repo.toLowerCase() === name;
  try {
    const config = readFileSync(join(expand(folder.path), ".git", "config"), "utf8").toLowerCase();
    return [...config.matchAll(/github\.com[:/]([^\s]+?)(?:\.git)?\s*$/gm)].some((m) => m[1] === name);
  } catch {
    return false;
  }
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
  const { hide, priority, rule_ids } = matchRules(
    db,
    incoming,
    item.connector_id ?? undefined,
    item.source,
    sorted
  );
  for (const key of rule_ids) run(db, "UPDATE rules SET hits=hits+1,last_hit_at=? WHERE id=?", now, key);
  if (rule_ids.length) ctx.events.push({ type: "world.changed", lists: { rules: rules(db) } });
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
        : ["ci", "assigned"].includes(incoming.kind) || incoming.event || !incoming.reply
          ? "decision_needed"
          : "reply_needed";
  let project_id = item.project_id;
  if (!project_id && settings.auto_sort) {
    const active = projects(db).filter((p) => !p.archived);
    project_id =
      active.find((p) => item.source === "github" && p.folders.some((f) => holdsRepo(f, incoming.scope)))
        ?.id ??
      active.find((p) => p.id === sorted?.project_id)?.id ??
      automaticProject(
        db,
        active,
        incoming.title + " " + (incoming.messages.at(-1)?.body ?? "").slice(0, 4000)
      )?.id ??
      null;
  }
  update(db, "items", item_id, {
    ai_line:
      sorted?.line ??
      (incoming.kind === "ci"
        ? "The automated check failed"
        : incoming.event?.cancelled
          ? "Cancelled"
          : incoming.event?.before
            ? "The time changed"
            : incoming.kind === "assigned"
              ? "Assigned to you"
              : null),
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
  // 招待への文は、ほかの予定と重なっていて、別の時間をお願いするときだけ
  const wanted = !incoming.event || incoming.event.day.some((e) => e.overlaps);
  const body = (wanted && sorted?.draft?.trim()) || null;
  const drafted = prepareReply(
    ctx,
    item_id,
    body,
    engine,
    incoming.event ? "Ask" : label,
    !!incoming.reply,
    review,
    incoming.event,
    incoming.move
  );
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
    !incoming.event &&
    !incoming.automatic &&
    incoming.messages.at(-1)?.mine === false &&
    delegate(ctx, item_id, body, engine, sorted.model ?? settings.default_model.model)
  )
    return;
  changed(ctx, item_id, true);
}
