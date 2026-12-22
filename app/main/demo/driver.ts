import { services } from "../ops/services";
import type { OctreeEvent } from "@shared/events";
import { run, transaction, type Db } from "../db";
import { clientApps } from "../db/world";
import { publish } from "../events";

// コピーした鍵の初回利用を、期限の10分から逆算して再現する。休止中や失効後はつながない。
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
    if (
      run(
        db,
        `UPDATE client_apps SET connected_at=?,last_used_at=?,key_expires_at=NULL
      WHERE enabled AND deleted_at IS NULL AND connected_at IS NULL AND key_expires_at>? AND key_expires_at<=?`,
        now,
        now,
        now,
        now + 600000 - 2400
      ).changes
    )
      events.push({ type: "world.changed", lists: { client_apps: clientApps(db) } });
  });
  publish(events, emit);
}
