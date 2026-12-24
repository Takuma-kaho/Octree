import { id, insert, one, run, type Db } from ".";
type Kind = "prompt_engine" | "answer_request" | "send_outbound" | "demo_arrival";
export function enqueue(
  db: Db,
  opId: string,
  now: number,
  kind: Kind,
  payload: object,
  available: number,
  runId: string | null = null
) {
  insert(db, "effect_outbox", {
    id: id("eff"),
    op_id: opId,
    kind,
    payload,
    available_at: available,
    status: "pending",
    run_id: runId,
    created_at: now
  });
}
export function claim(db: Db, now: number, owner: string, separateEngine = false) {
  return one(
    db,
    `UPDATE effect_outbox SET status='running', attempts=attempts+1, lease_owner=?,lease_expires_at=? WHERE id=(
SELECT id FROM effect_outbox WHERE (?=0 OR kind NOT IN ('answer_request','prompt_engine')) AND available_at<=? AND (status='pending' OR (status='running' AND lease_expires_at<=?))
  AND (kind NOT IN ('answer_request','prompt_engine') OR NOT EXISTS
    (SELECT 1 FROM runs WHERE id=effect_outbox.run_id AND state='stopped'))
  ORDER BY available_at,rowid LIMIT 1
) RETURNING *`,
    owner,
    now + 30000,
    Number(separateEngine),
    now,
    now
  );
}
export function complete(
  db: Db,
  key: string,
  owner: string,
  status: "succeeded" | "failed" | "cancelled",
  now: number
) {
  return (
    run(
      db,
      `UPDATE effect_outbox SET status=?,completed_at=?,lease_owner=NULL,lease_expires_at=NULL,last_error=? WHERE id=? AND lease_owner=? AND status='running'`,
      status,
      now,
      status === "failed" ? "send_failed" : null,
      key,
      owner
    ).changes === 1
  );
}
