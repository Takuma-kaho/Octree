import type { Engine } from "@shared/codes";
import { ENGINE_NAMES, ranOut } from "@shared/engines";
import type { EngineInfo } from "@shared/model/world";
import { afterTransaction, id, insert, one, run, update, type Db } from "../db";
import { getSettings } from "../db/settings";
import { clientApps, engines } from "../db/world";
import { fail, required, type Context } from "./context";
import { services, type Operations } from "./services";
import { reviewWaiting } from "./outbox";

export function available(db: Db, engine: Engine, checkUsage = true, now = Date.now(), model?: string) {
  const provider = engines(db).find((a) => a.engine === engine);
  if (!provider?.enabled || !["available", "update_available"].includes(provider.state))
    fail("agent_unavailable", "Choose an available engine.");
  if (checkUsage && ranOut(provider, model ?? null, now))
    fail("usage_exhausted", "Choose another engine or wait for usage to reset.");
  return provider;
}
// 選んだモデルを使い切っているとき、設定の代わりのモデル（Fallback model）。続きの頼みは、ほかへ移さない
export function fallback(db: Db, run_id: string, choice: { engine: Engine; model: string }, now: number) {
  const setting = getSettings(db).fallback_model;
  const engine = setting === "claude" ? "claude_code" : setting;
  if (engine === "none" || engine === choice.engine) return null;
  const list = engines(db);
  const current = list.find((e) => e.engine === choice.engine);
  const spare = list.find((e) => e.engine === engine);
  if (!current || !ranOut(current, choice.model || null, now)) return null;
  if (!spare?.enabled || !["available", "update_available"].includes(spare.state)) return null;
  const model = spare.models.find((m) => !m.hidden && !ranOut(spare, m.name, now))?.name;
  const started = one(
    db,
    `SELECT 1 FROM runs r WHERE r.id=? AND (r.session_id IS NOT NULL
      OR EXISTS(SELECT 1 FROM messages m WHERE m.item_id=r.item_id AND m.author_kind='agent'))`,
    run_id
  );
  return model && !started ? { engine, model, speed: "standard" as const } : null;
}
function engineInfo(ctx: Context, key: string) {
  return required(engines(ctx.db).find((e) => e.id === key));
}
function save(ctx: Context, e: EngineInfo, values: Record<string, unknown>) {
  update(ctx.db, "agents", e.id, values);
  const list = engines(ctx.db);
  ctx.events.push({ type: "world.changed", lists: { engines: list } });
  return { engine: required(list.find((a) => a.id === e.id)) };
}
export const providerOps: Operations<
  "check_engines" | "save_engine" | "update_engine" | "sign_in_engine" | "sign_out_engine"
> = {
  check_engines({ db, now, events }) {
    if (services(db).live) return { engines: engines(db) };
    run(db, "UPDATE agents SET checked_at=?", now);
    const list = engines(db);
    events.push({ type: "world.changed", lists: { engines: list } });
    return { engines: list };
  },
  save_engine(ctx, { engine_id, enabled, hidden_models, default_permission }) {
    const e = engineInfo(ctx, engine_id);
    return save(ctx, e, {
      enabled: enabled ?? e.enabled,
      hidden_models: hidden_models ?? e.models.filter((m) => m.hidden).map((m) => m.name),
      default_permission: default_permission ?? e.default_permission
    });
  },
  update_engine(ctx, { engine_id }) {
    const e = engineInfo(ctx, engine_id);
    if (services(ctx.db).live) return { engine: e };
    if (!e.latest_version) fail("not_found", "Install the engine first.");
    return save(ctx, e, {
      version: e.latest_version,
      state: e.state === "signed_out" ? "signed_out" : "available",
      checked_at: ctx.now
    });
  },
  sign_in_engine(ctx, { engine_id }) {
    const e = engineInfo(ctx, engine_id);
    if (services(ctx.db).live) return { engine: e };
    if (!e.version) fail("not_found", "Install the engine first.");
    return save(ctx, e, { state: e.version === e.latest_version ? "available" : "update_available" });
  },
  sign_out_engine(ctx, { engine_id }) {
    const e = engineInfo(ctx, engine_id);
    if (services(ctx.db).live) return { engine: e };
    if (!e.version) fail("not_found", "Install the engine first.");
    return save(ctx, e, { state: "signed_out" });
  }
};
// ターミナルから使うものは、Octree の中で動くエンジンと見分けられる名前にする
const names = {
  claude_code: ENGINE_NAMES.claude_code + " (Terminal)",
  codex: ENGINE_NAMES.codex + " (Terminal)",
  opencode: ENGINE_NAMES.opencode + " (Terminal)",
  cursor: "Cursor",
  claude_desktop: "Claude Desktop",
  other: "Other"
};
function clients({ db, events }: Context) {
  const list = clientApps(db);
  events.push({ type: "world.changed", lists: { client_apps: list } });
  return list;
}
function edit(ctx: Context, key: string, changes: Record<string, unknown>) {
  required(one(ctx.db, "SELECT id FROM client_apps WHERE id=? AND deleted_at IS NULL", key));
  update(ctx.db, "client_apps", key, changes);
  reviewWaiting(ctx);
  return clients(ctx).find((c) => c.id === key);
}
function waiting(ctx: Context, key: string) {
  const row = required(
    one(
      ctx.db,
      "SELECT * FROM client_apps WHERE id=? AND enabled AND connected_at IS NULL AND deleted_at IS NULL",
      key
    )
  );
  if (Number(row.key_expires_at) <= ctx.now) fail("timeout");
  if (row.asked_at !== null) fail("not_found");
  return row;
}
const ENDPOINT = "http://127.0.0.1:7425/mcp";
export const appOps: Operations<
  "connect_app" | "open_app_setup" | "app_asked" | "allow_app" | "pause_app" | "remove_app" | "set_app_level"
> = {
  open_app_setup(ctx, { app_id }) {
    const { live, endpoint, dialogs } = services(ctx.db);
    if (!live) {
      required(clientApps(ctx.db).find((c) => c.id === app_id));
      return {};
    }
    if (waiting(ctx, app_id).kind !== "cursor" || !endpoint) fail("not_found");
    const config = Buffer.from(JSON.stringify({ url: endpoint })).toString("base64");
    dialogs.openExternal?.(
      "cursor://anysphere.cursor-deeplink/mcp/install?name=octree&config=" + encodeURIComponent(config)
    );
    return {};
  },
  app_asked(ctx, { app_id }) {
    waiting(ctx, app_id);
    afterTransaction(ctx.db, (ok) => {
      if (ok) services(ctx.db).dialogs.focus?.();
    });
    return { app: required(edit(ctx, app_id, { asked_at: ctx.now })) };
  },
  // 許すかを聞くのは、ここで待ちはじめたアプリだけ（セキュリティ設計 5-2）
  connect_app(ctx, { kind }) {
    const appId = id("cli"),
      expires_at = ctx.now + 600000;
    insert(ctx.db, "client_apps", {
      id: appId,
      kind,
      level: "suggest",
      name: names[kind],
      key_expires_at: expires_at,
      enabled: true,
      sort: one(ctx.db, "SELECT coalesce(min(sort),0)-1 n FROM client_apps")!.n
    });
    return {
      app: required(clients(ctx).find((c) => c.id === appId)),
      expires_at,
      endpoint: services(ctx.db).endpoint ?? ENDPOINT
    };
  },
  allow_app(ctx, { app_id, level }) {
    const app = required(clientApps(ctx.db).find((c) => c.id === app_id));
    if (app.state !== "asking") fail("not_found");
    const until = one(ctx.db, "SELECT key_expires_at FROM client_apps WHERE id=?", app_id)?.key_expires_at;
    if (Number(until) <= ctx.now) fail("timeout", "Connect the app again.");
    return {
      app: required(
        edit(ctx, app_id, { level, connected_at: ctx.now, last_used_at: ctx.now, key_expires_at: null })
      )
    };
  },
  set_app_level(ctx, { app_id, level }) {
    return { app: required(edit(ctx, app_id, { level })) };
  },
  pause_app(ctx, { app_id, paused }) {
    return { app: required(edit(ctx, app_id, { enabled: !paused })) };
  },
  remove_app(ctx, { app_id }) {
    edit(ctx, app_id, { enabled: false, token_hash: null, key_expires_at: null, deleted_at: ctx.now });
    return {};
  }
};
