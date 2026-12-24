import { z } from "zod";
import { all, one, insert, run, update, type Db } from "../db";
import { connectors, notices } from "../db/world";
import { fail, required, type Context } from "../ops/context";
import { services } from "../ops/services";
import { isLiveService, type Scope } from "./types";

export function account(db: Db, key: string) {
  const row = required(one(db, "SELECT * FROM connectors WHERE id=? AND state!='disconnected'", key));
  if (typeof row.service !== "string" || !isLiveService(row.service)) fail("not_connected");
  const service = row.service;
  try {
    const credential = z
      .record(z.string(), z.string())
      .parse(JSON.parse(required(services(db).secrets).get(String(row.secret_ref))));
    return { service, auth: { account: String(row.account_label), credential } };
  } catch {
    fail("auth_expired");
  }
}

export function refreshScopes(db: Db, key: string, scopes: Scope[]) {
  const old = new Map(
    all(db, "SELECT remote_id,selected FROM connector_scopes WHERE connector_id=?", key).map((r) => [
      r.remote_id,
      !!r.selected
    ])
  );
  const every = ![...old.values()].includes(false);
  run(db, "DELETE FROM connector_scopes WHERE connector_id=?", key);
  for (const scope of scopes)
    insert(db, "connector_scopes", {
      connector_id: key,
      scope: scope.name,
      remote_id: scope.id,
      selected: old.get(scope.id) ?? (old.size ? every : scope.selected)
    });
}

export function notify({ db, events }: Context) {
  const list = connectors(db);
  events.push({ type: "world.changed", lists: { connectors: list, notices: notices(db) } });
  return list;
}

export function expire(ctx: Context, key: string) {
  update(ctx.db, "connectors", key, { state: "expired", notice_dismissed_at: null });
  run(
    ctx.db,
    "UPDATE sync_state SET state='idle',last_error='auth_expired',retry_at=NULL WHERE connector_id=?",
    key
  );
  notify(ctx);
}
export const delay = (attempts: number) => Math.min(1800000, 30000 * 2 ** attempts);

// 設定でつないだ GitHub の鍵。手元の gh でつないだときは null
export function connectedGithub(db: Db) {
  const row = one(
    db,
    "SELECT id FROM connectors WHERE service='github' AND enabled AND state='connected' ORDER BY rowid LIMIT 1"
  );
  return Promise.resolve(row ? account(db, String(row.id)).auth.credential.token : null);
}
