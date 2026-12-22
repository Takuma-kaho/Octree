import { z } from "zod";
import { OPS, type OpName } from "@shared/ops";
import { id, insert, one, type Db } from ".";
import type { Caller, Route } from "../policy";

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
  // 読み取りの本文を毎回複製しない。再試行の識別子を渡した場合は結果を保存する。
  if (retryable || OPS[name].effect !== "read")
    insert(db, "op_receipts", {
      op_id: key,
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
