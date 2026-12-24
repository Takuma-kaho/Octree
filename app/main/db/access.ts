import { z } from "zod";
import * as C from "@shared/codes";
import { OPS, type OpName } from "@shared/ops";
import { route, Rule, weakest, type Caller, type Action, type Review, type Context } from "../policy";
import { all, one, json, type Db } from ".";
import { getSettings } from "./settings";

export type Identity = { actor: "user" | "system" } | { actor: "agent" | "other_app"; id: string };
export function identify(db: Db, identity: Identity): Caller | null {
  if (identity.actor === "agent") {
    const r = one(
      db,
      "SELECT permission,trust FROM runs WHERE id=? AND state IN ('working','waiting_user')",
      identity.id
    );
    return r
      ? {
          actor: "agent",
          id: identity.id,
          permission: C.Permission.parse(r.permission),
          trust: C.Trust.parse(r.trust)
        }
      : null;
  }
  if (identity.actor === "other_app") {
    const r = one(
      db,
      "SELECT level FROM client_apps WHERE id=? AND enabled AND deleted_at IS NULL AND connected_at IS NOT NULL",
      identity.id
    );
    return r && getSettings(db).allow_other_apps
      ? { actor: "other_app", id: identity.id, level: C.AppLevel.parse(r.level) }
      : null;
  }
  return identity.actor === "user" || identity.actor === "system" ? { actor: identity.actor } : null;
}
// 取り消し中の答えを検索や履歴から先に読ませない。
export function appCanRead(db: Db, app: string, item: string, now: number) {
  return !!one(
    db,
    `SELECT 1 FROM items i WHERE i.id=? AND (i.client_app_id IS NULL OR
 (i.client_app_id=? AND NOT EXISTS(SELECT 1 FROM decisions d WHERE d.item_id=i.id AND d.undone_at IS NULL AND d.commit_at>?)))`,
    item,
    app,
    now
  );
}
function activeRules(db: Db, op: string, address: unknown) {
  const parsed = z.array(Rule).safeParse(
    all(db, "SELECT * FROM policies WHERE state='active' AND op=?", op).map((p) => ({
      ...p,
      target: json(p.target),
      covers_untrusted: p.covers_untrusted === 1 && !!address && p.target_address === address
    }))
  );
  return parsed.success ? parsed.data : [];
}
function connection(db: Db, key: string) {
  const row = one(db, "SELECT * FROM connectors WHERE id=?", key);
  return row
    ? {
        id: key,
        enabled: row.enabled === 1,
        agents_allowed: row.agents_allowed === 1,
        state: C.ConnectorState.parse(row.state)
      }
    : null;
}
export function itemTrust(db: Db, key: string) {
  const values = all(
    db,
    "SELECT trust FROM messages WHERE item_id=? UNION SELECT trust FROM runs WHERE item_id=? UNION SELECT trust FROM artifacts WHERE item_id=?",
    key,
    key,
    key
  );
  return values.length ? weakest(...values.map((m) => C.Trust.parse(m.trust))) : "external_untrusted";
}
export function authorize(
  db: Db,
  caller: Caller,
  op: OpName,
  input: Record<string, unknown>,
  review?: Review,
  prior?: C.Trust
) {
  const ctx: Context = { caller, definition: OPS[op] };
  if (caller.actor === "user") return route(ctx);
  const key = typeof input.item_id === "string" ? input.item_id : null;
  const item = one(db, "SELECT * FROM items WHERE id=?", key);
  const option = one(
    db,
    "SELECT o.* FROM options o JOIN proposals p ON p.id=o.proposal_id WHERE p.item_id=? AND o.id=?",
    key,
    typeof input.option_id === "string" ? input.option_id : null
  );
  const connectorId = option?.connector_id ?? item?.connector_id ?? input.connector_id;
  if (typeof connectorId === "string") ctx.connector = connection(db, connectorId);
  if (op === "get_artifact") {
    const owner = one(
      db,
      "SELECT i.connector_id FROM artifacts a JOIN items i ON i.id=a.item_id WHERE a.id=?",
      String(input.artifact_id)
    );
    if (owner?.connector_id) ctx.connector = connection(db, String(owner.connector_id));
  }
  if (op === "start_thread" || op === "reply_thread" || (op === "reply" && input.choice)) {
    const choice = z.object({ engine: C.Engine, permission: C.Permission }).parse(input.choice);
    ctx.permission = choice.permission;
    const def = one(db, "SELECT default_permission FROM agents WHERE engine=?", choice.engine);
    ctx.default_permission = C.Permission.parse(def?.default_permission ?? "ask");
    const thread = one(
      db,
      "SELECT permission,state FROM runs WHERE item_id=? ORDER BY rowid DESC LIMIT 1",
      key
    );
    ctx.creates_automation = op === "start_thread" && input.repeat != null;
    ctx.resumes_work = op === "reply_thread" && thread?.state === "stopped";
    if (thread) ctx.thread_permission = C.Permission.parse(thread.permission);
  }
  if ((op === "reply" || op === "decide") && item && key) {
    ctx.engine_request = !!one(db, "SELECT id FROM requests WHERE item_id=? AND state='pending'", key);
    const target = typeof item.sender_name === "string" ? item.sender_name : null;
    const person = one(
      db,
      "SELECT author_name,author_address FROM messages WHERE item_id=? AND author_kind='person' ORDER BY seq DESC LIMIT 1",
      key
    );
    const draft = one(db, "SELECT \"to\" destination FROM messages WHERE item_id=? AND kind='draft'", key);
    const action: Action = {
      op,
      target,
      project_id: typeof item.project_id === "string" ? item.project_id : null,
      connector_id: typeof connectorId === "string" ? connectorId : null,
      trust: weakest(itemTrust(db, key), prior ?? "user"),
      kind: op === "reply" ? "send_reply" : C.NextKind.parse(option?.next_kind ?? "other"),
      body: typeof input.body === "string" ? input.body : undefined
    };
    if (person && item.connector_id && target) {
      action.original = {
        connector_id: String(item.connector_id),
        target: String(person.author_name),
        unchanged:
          !!person.author_address &&
          (!draft || draft.destination === target || draft.destination === person.author_address)
      };
    }
    ctx.action = action;
    ctx.rules = activeRules(db, op, person?.author_address);
  }
  return route(ctx, review);
}
