import { services } from "../ops/services";
import type { OctreeEvent } from "@shared/events";
import { run, transaction, type Db } from "../db";
import { clientApps } from "../db/world";
import { publish } from "../events";

// 写したものを実行してログインしに来るところを、期限の10分から逆算して再現する。期限が切れたら、待つのをやめる
export function deliver(db: Db, now: number, emit?: (event: OctreeEvent) => void) {
  const events: OctreeEvent[] = [];
  transaction(db, () => {
    services(db).engine.stream({
      db,
      now,
      events,
      caller: { actor: "system" },
      route: { result: "allow" },
      opId: "demo"
    });
    const asked = run(
      db,
      `UPDATE client_apps SET asked_at=?
      WHERE deleted_at IS NULL AND connected_at IS NULL AND asked_at IS NULL
        AND key_expires_at>? AND key_expires_at<=?`,
      now,
      now,
      now + 600000 - 2400
    ).changes;
    const late = run(
      db,
      `UPDATE client_apps SET enabled=0,deleted_at=?
      WHERE deleted_at IS NULL AND connected_at IS NULL AND key_expires_at<=?`,
      now,
      now
    ).changes;
    if (asked || late) events.push({ type: "world.changed", lists: { client_apps: clientApps(db) } });
  });
  publish(events, emit);
}
