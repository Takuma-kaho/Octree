import { services } from "./services";
import type { Automation } from "@shared/model/world";
import type { OpParsed } from "@shared/ops";
import { transaction, all, type Db, id, insert, one, run, update } from "../db";
import { automations } from "../db/world";
import { automationChoice } from "../policy";
import { automationFiles } from "./attachments";
import { fail, required, type Context } from "./context";
import { nextRun } from "./schedule";

export function notifyJobs({ db, events }: Context) {
  const list = automations(db);
  events.push({ type: "world.changed", lists: { automations: list } });
  return list;
}
export function saveJob(
  ctx: Context,
  input: OpParsed<"save_automation">,
  first?: { item: string; files: Automation["attachments"] }
) {
  const { db, now } = ctx;
  const { repeat: r, choice, mode, enabled, project_id } = input;
  const key = input.id ?? id("aut"),
    text = input.text.trim();
  const old = input.id === null ? null : required(automations(db).find((a) => a.id === key));
  if (project_id !== null && project_id !== "none")
    required(one(db, "SELECT id FROM projects WHERE id=?", project_id));
  const kept = input.keep_attachments.map((src) => required(old?.attachments.find((f) => f.src === src)));
  const files = first?.files ?? [...kept, ...automationFiles(db, key, input.attachments)];
  if (!text && !files.length) fail("invalid_request", "Describe the work or attach a file.");
  const due = nextRun(r, now);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const unchanged =
    old &&
    old.enabled &&
    JSON.stringify(r) === JSON.stringify(old.repeat) &&
    one(db, "SELECT time_zone FROM automations WHERE id=?", key)?.time_zone === zone;
  const values = {
    text,
    files,
    ...automationChoice(choice, r),
    time_zone: zone,
    mode,
    enabled,
    project_id: project_id === "none" ? null : project_id,
    no_project: project_id === "none",
    trigger: r.kind === "similar" ? "similar" : "schedule",
    repeat: r.kind,
    days: r.days,
    time: r.time,
    // 日にちは文字の列。数のまま渡すと「1.0」になって、入らない
    date: r.date === null ? null : String(r.date),
    every: r.every,
    match: r.kind === "similar" && input.match_text ? { text: input.match_text } : null,
    next_run_at: !enabled ? null : unchanged ? old.next_run_at : due
  };
  if (old) {
    if (!enabled || !unchanged || old.match_text !== input.match_text)
      run(db, "DELETE FROM demo_matches WHERE automation_id=?", key);
    if (!enabled || r.kind !== "similar" || (old.match_text || old.text) !== (input.match_text || text))
      run(db, "DELETE FROM arrivals WHERE automation_id=? AND started_at IS NULL", key);
    update(db, "automations", key, values);
    for (const file of old.attachments)
      if (!files.some((f) => f.src === file.src)) services(db).storage.remove(file.src.slice(5));
  } else
    insert(db, "automations", {
      ...values,
      id: key,
      sort: one(db, "SELECT coalesce(min(sort),0)-1 n FROM automations")!.n,
      first_item_id: first?.item ?? null,
      last_run_at: first ? now : null
    });
  return { automation: required(notifyJobs(ctx).find((a) => a.id === key)) };
}
export function removeJob(ctx: Context, key: string) {
  const job = required(automations(ctx.db).find((a) => a.id === key));
  for (const file of job.attachments) services(ctx.db).storage.remove(file.src.slice(5));
  run(ctx.db, "UPDATE items SET automation_id=NULL WHERE automation_id=?", key);
  if (!run(ctx.db, "DELETE FROM automations WHERE id=?", key).changes) fail("not_found");
  notifyJobs(ctx);
  return {};
}

export function refreshTimeZone(db: Db, now: number) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const moved = all(
    db,
    "SELECT id,time_zone FROM automations WHERE enabled AND trigger='schedule' AND time_zone IS NOT ?",
    zone
  );
  if (moved.length) {
    transaction(db, () => {
      const jobs = automations(db);
      for (const row of moved) {
        const job = jobs.find((a) => a.id === row.id)!;
        // 旧版で地域が未記録のときは、閉じている間に過ぎた予定も一度だけ実行する。
        const recalculate = row.time_zone !== null || Number(job.next_run_at) > now;
        update(db, "automations", job.id, {
          time_zone: zone,
          ...(recalculate ? { next_run_at: nextRun(job.repeat, now) } : {})
        });
      }
    });
    return true;
  }
  return false;
}
