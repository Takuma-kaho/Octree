import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { all, id, one, insert, run, update, type Db } from "../db";
import { connectors, notices } from "../db/world";
import { fail, required, type Context } from "../ops/context";
import { services } from "../ops/services";
import { isLiveService, type Account, type Credential, type Scope } from "./types";

export function account(db: Db, key: string) {
  const row = required(one(db, "SELECT * FROM connectors WHERE id=? AND state!='disconnected'", key));
  if (typeof row.service !== "string" || !isLiveService(row.service)) fail("not_connected");
  const service = row.service;
  try {
    const auth: Account = {
      account: String(row.account_label),
      credential: stored(db, String(row.secret_ref)),
      save: (next, previous) => renew(db, key, next, previous)
    };
    return { service, auth };
  } catch {
    fail("auth_expired");
  }
}
const stored = (db: Db, ref: string): Credential =>
  z.record(z.string(), z.string()).parse(JSON.parse(required(services(db).secrets).get(ref)));
// 新しい鍵を書き終えてから、指す先を変える。つなぎ直したあとに、前のつなぎの鍵で上書きしない
function renew(db: Db, key: string, next: Credential, previous: Credential) {
  const store = required(services(db).secrets);
  const old = one(
    db,
    "SELECT secret_ref FROM connectors WHERE id=? AND state!='disconnected'",
    key
  )?.secret_ref;
  if (typeof old !== "string" || !isDeepStrictEqual(stored(db, old), previous)) return;
  const fresh = id("key");
  store.put(fresh, JSON.stringify(next));
  run(db, "UPDATE connectors SET secret_ref=? WHERE id=?", fresh, key);
  store.remove(old);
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
