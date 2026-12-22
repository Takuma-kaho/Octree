import { createHash } from "node:crypto";
import { fail } from "../ops/context";
import { z } from "zod";
import { OPS, type OpName } from "@shared/ops";
import { id, insert, one, type Db } from ".";
import type { Caller, Route } from "../policy";

// 入力検査後の引数で比べる。照合のために本文を複製しない。
// 鍵の欄は、目印だけでも総当たりで当てられるので、比べる元からも外す（connect の fields、save_mcp の secret）
const SECRET_INPUTS = new Set(["fields", "secret"]);
export function inputHash(input: Record<string, unknown>) {
  const open = Object.entries(input).filter(([name]) => !SECRET_INPUTS.has(name));
  return createHash("sha256").update(JSON.stringify(open)).digest("hex");
}
export function receipt(db: Db, key: string) {
  const prior = one(db, "SELECT * FROM op_receipts WHERE op_id=?", key);
  if (prior?.op === "connect_app") fail("duplicate", "Remove the unused app and issue a new key.");
  if (prior?.result === null) fail("duplicate", "Check the previous result and use a new operation ID.");
  return prior;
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
      // 接続鍵は初回の戻り値にだけ含める。再試行でも鍵を再発行しない。
      result: name === "connect_app" ? null : result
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
