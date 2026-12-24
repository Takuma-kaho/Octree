import { Policy } from "@shared/model/world";
import type { SendingChoice } from "@shared/model/item";
import { all, one, json, id, update, insert, type Db } from ".";
import { count, streakKey } from "./learning";
import type { OpParsed } from "@shared/ops";

export function policies(db: Db) {
  return all(
    db,
    "SELECT * FROM policies WHERE state='active' AND connector_id IS NOT NULL AND project_id IS NULL AND kind IS NOT NULL AND op IN ('reply','send') AND level!='human_first' ORDER BY rowid"
  ).map((p) => Policy.parse({ ...p, target: json(p.target) }));
}
export function sendingChoice(db: Db, connector_id: string, target: string): SendingChoice {
  const streak = count(db, streakKey(connector_id, target));
  const level =
    policies(db).find(
      (p) => p.connector_id === connector_id && p.target === target && p.kind === "send_reply"
    )?.level ?? "human_first";
  return {
    connector_id,
    target,
    level,
    streak,
    suggested: level === "human_first" && streak >= 5 ? "grace" : null
  };
}
export function setPolicy(db: Db, input: OpParsed<"set_policy">, now: number) {
  const { connector_id, kind, level } = input;
  const op = kind === "send_reply" ? "reply" : "send";
  const target = input.target === null ? null : JSON.stringify(input.target);
  const old = one(
    db,
    "SELECT id FROM policies WHERE connector_id=? AND target IS ? AND op=? AND kind=? AND project_id IS NULL AND state='active'",
    connector_id,
    target,
    op,
    kind
  );
  const addresses = all(
    db,
    `SELECT DISTINCT m.author_address FROM messages m JOIN items i ON i.id=m.item_id
    WHERE m.author_kind='person' AND m.author_name=? AND i.connector_id=? AND i.deleted_at IS NULL`,
    input.target,
    connector_id
  );
  const target_address = addresses.length === 1 ? (addresses[0]?.author_address ?? null) : null;
  const target_account =
    one(db, "SELECT account_label FROM connectors WHERE id=?", connector_id)?.account_label ?? null;
  const values = {
    level,
    target_address,
    target_account,
    covers_untrusted: !!target_address && op === "reply"
  };
  if (old) update(db, "policies", String(old.id), values);
  else
    insert(db, "policies", {
      id: id("pol"),
      connector_id,
      kind,
      target,
      op,
      ...values,
      state: "active",
      created_at: now
    });
}
