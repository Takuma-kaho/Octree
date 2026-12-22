import { createHash } from "node:crypto";
import { z } from "zod";
import { OPS, type OpName } from "@shared/ops";
import { id, insert, one, type Db } from ".";
import type { Caller, Route } from "../policy";

// 入力検査後の引数で比べる。照合のために本文を複製しない。
export function inputHash(input: Record<string, unknown>) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}
export function receipt(db: Db, key: string) {
  return one(db, "SELECT * FROM op_receipts WHERE op_id=?", key);
}
export function record(
  db: Db,
  key: string,
  caller: Caller,
  route: Route,
  name: OpName,
  input: Record<string, unknown>,
  result: unknown,
  now: number,
  retryable: boolean
) {
  if (OPS[name].effect === "read") return;
  if (retryable)
    insert(db, "op_receipts", {
      op_id: key,
      input_hash: inputHash(input),
      op: name,
      actor: caller.actor,
      caller_id: "id" in caller ? caller.id : null,
      accepted_at: now,
      status: "succeeded",
      result
    });
  const target =
    input.item_id ??
    input.connector_id ??
    input.project_id ??
    input.artifact_id ??
    input.undo_id ??
    input.notice_id;
  const safeId = z
    .string()
    .regex(/^[a-z]+_[a-zA-Z0-9_-]{1,128}$/)
    .safeParse(target);
  const diff = {
    ...("id" in caller ? { caller_id: caller.id } : {}),
    ...("policy_id" in route ? { policy_id: route.policy_id } : {})
  };
  insert(db, "logs", {
    id: id("log"),
    op: name,
    actor: caller.actor,
    target_id: safeId.success ? safeId.data : null,
    target_kind: safeId.success ? safeId.data.split("_")[0] : null,
    diff: Object.keys(diff).length ? diff : null,
    at: now
  });
}
