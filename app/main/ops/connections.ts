import { notify, refreshScopes } from "../connectors/accounts";
import type { Connected } from "../connectors/types";
import { CONNECT_FIELDS } from "@shared/model/connect";
import type { Feed, Service } from "@shared/codes";
import { afterTransaction, id, insert, one, run, update } from "../db";
import { connectors, mcpLists } from "../db/world";
import { connectors as sample } from "../demo/world";
import { fail, required, type Context } from "./context";
import { configureMcp, forget } from "../engines/mcp-config";
import { services, type Operations } from "./services";
import { reviewWaiting } from "./outbox";

const catalog: Record<Service, { account: string; feeds: Feed[]; scopes?: string[] }> = {
  gmail: { account: "hinata.personal@gmail.com", feeds: ["reply", "all", "off"] },
  slack: { account: "minato-cafe.slack.com", feeds: ["mentions", "all", "off"] },
  x: { account: "@minato_cafe", feeds: ["mentions", "off"] },
  github: { account: "hinata-n", feeds: ["mine", "all", "off"] },
  google_calendar: {
    account: "minato.cafe@gmail.com",
    feeds: ["invites", "off"],
    scopes: ["喫茶ミナト", "個人"]
  },
  notion: { account: "喫茶ミナト", feeds: ["mentions", "off"] },
  linear: { account: "memo-app", feeds: ["assigned", "off"] },
  discord: { account: "minato#2024", feeds: ["mentions", "off"] }
};
function refresh(ctx: Context, key: string, connected?: Connected) {
  const { db } = ctx;
  const { hub, secrets } = services(db);
  if (!hub) return;
  if (connected) {
    const ref = id("key"),
      store = required(secrets);
    const old = one(db, "SELECT secret_ref FROM connectors WHERE id=?", key)?.secret_ref;
    store.put(ref, JSON.stringify(connected.credential));
    afterTransaction(db, (ok) => {
      if (!ok) store.remove(ref);
    });
    if (typeof old === "string") forget(db, store, old);
    update(db, "connectors", key, { secret_ref: ref });
    refreshScopes(db, key, connected.scopes);
    run(
      db,
      "UPDATE sync_state SET state='idle',attempts=0,last_error=NULL,retry_at=NULL,wait_until=NULL WHERE connector_id=?",
      key
    );
  }
  afterTransaction(db, (ok) => {
    if (ok) hub.refresh(key);
  });
}
function find({ db }: Context, key: string) {
  return required(connectors(db).find((c) => c.id === key));
}
function change(ctx: Context, key: string, values: Record<string, unknown>) {
  find(ctx, key);
  update(ctx.db, "connectors", key, values);
  reviewWaiting(ctx);
  return { connector: required(notify(ctx).find((c) => c.id === key)) };
}
const keyFields: Partial<Record<Service, readonly { name: string }[]>> = CONNECT_FIELDS;
export const connectionOps: Operations<
  | "connect"
  | "reconnect"
  | "save_connector"
  | "disconnect"
  | "check_connector"
  | "start_github_login"
  | "stop_github_login"
> = {
  // 見本の GitHub は、いつもログインずみ
  start_github_login: ({ login }) => login ?? { state: "signed_in", code: null, url: null },
  stop_github_login: ({ db }) => {
    services(db).hub?.stopLogin();
    return {};
  },
  connect(ctx, { service, method, fields }) {
    const { db, now } = ctx;
    if (services(db).hub) {
      const connected = required(ctx.connected);
      const old = one(
        db,
        "SELECT * FROM connectors WHERE service=? AND account_label=?",
        service,
        connected.account
      );
      if (old && old.state !== "expired" && old.state !== "disconnected") fail("invalid_request");
      const key = old ? String(old.id) : id("con");
      const values = {
        state: "connected",
        enabled: true,
        connect_method: method,
        checked_at: now,
        notice_dismissed_at: null
      };
      if (old) update(db, "connectors", key, values);
      else {
        insert(db, "connectors", {
          id: key,
          service,
          account_label: connected.account,
          agents_allowed: true,
          feed: catalog[service].feeds[0],
          archive_since: service === "gmail" ? now : null,
          ...values
        });
        insert(db, "sync_state", { connector_id: key, state: "idle" });
      }
      refresh(ctx, key, connected);
      return { connector: required(notify(ctx).find((c) => c.id === key)) };
    }
    // 認証の成否だけを模擬し、入力値は表示名にも転用しない。
    if (method === "app_password" || method === "api_key") {
      const values = (keyFields[service] ?? []).map(({ name }) => fields[name]?.trim() ?? "");
      if (!values.length || values.includes("")) fail("invalid_request", "Enter the required key.");
      // 見本では、最後の欄が4文字より短いとつながらない
      if (values.at(-1)!.length < 4) fail("auth_expired", "Check the key and try again.");
    }
    const key = id("con"),
      app = catalog[service],
      first = sample.find((c) => c.service === service);
    const accounts = connectors(db).filter((c) => c.service === service);
    const account =
      first && !accounts.some((c) => c.account === first.account_label) ? first.account_label : app.account;
    if (accounts.some((c) => c.account === account)) fail("invalid_request", "Choose another account.");
    insert(db, "connectors", {
      id: key,
      service,
      account_label: account,
      connect_method: method,
      checked_at: now,
      enabled: true,
      agents_allowed: true,
      state: "connected",
      feed: app.feeds[0],
      archive_since: service === "gmail" ? now : null
    });
    for (const scope of first?.scopes ?? app.scopes ?? [])
      insert(db, "connector_scopes", { connector_id: key, scope, selected: true });
    insert(db, "sync_state", { connector_id: key, state: "idle" });
    return { connector: required(notify(ctx).find((c) => c.id === key)) };
  },
  reconnect(ctx, { connector_id }) {
    const c = find(ctx, connector_id);
    if (services(ctx.db).hub && ctx.connected?.account !== c.account) fail("auth_expired");
    refresh(ctx, connector_id, ctx.connected);
    return change(ctx, connector_id, {
      ...(services(ctx.db).hub && c.service === "github" ? { connect_method: "cli_login" } : {}),
      state: "connected",
      notice_dismissed_at: null,
      checked_at: ctx.now,
      enabled: true
    });
  },
  disconnect(ctx, { connector_id }) {
    find(ctx, connector_id);
    const { hub, secrets } = services(ctx.db);
    if (hub) {
      hub.detach(connector_id);
      run(
        ctx.db,
        `UPDATE effect_outbox SET payload=json_set(payload,'$.stopped',1) WHERE kind='send_outbound' AND json_extract(payload,'$.outbound_id') IN (SELECT id FROM outbound WHERE state='sending' AND connector_id=?)`,
        connector_id
      );
      const ref = one(ctx.db, "SELECT secret_ref FROM connectors WHERE id=?", connector_id)?.secret_ref;
      if (typeof ref === "string") forget(ctx.db, secrets, ref);
    }
    update(ctx.db, "connectors", connector_id, {
      state: "disconnected",
      secret_ref: null,
      enabled: false,
      agents_allowed: false,
      notice_dismissed_at: null
    });
    reviewWaiting(ctx);
    notify(ctx);
    return {};
  },
  save_connector(ctx, { connector_id, enabled, feed, scopes, agents_allowed, archive_done }) {
    const c = find(ctx, connector_id);
    if (
      (feed && !catalog[c.service].feeds.includes(feed)) ||
      scopes?.some((s) => !c.scopes.some((x) => x.name === s))
    )
      fail("invalid_request", "Choose a feed and scopes from this account.");
    if (scopes)
      for (const { name } of c.scopes)
        run(
          ctx.db,
          "UPDATE connector_scopes SET selected=? WHERE connector_id=? AND scope=?",
          Number(scopes.includes(name)),
          connector_id,
          name
        );
    refresh(ctx, connector_id);
    const on = enabled ?? c.enabled;
    return change(ctx, connector_id, {
      enabled: on,
      feed: feed ?? c.feed,
      agents_allowed: agents_allowed ?? c.agents_allowed,
      ...(archive_done === undefined || c.archive_done === null || archive_done === c.archive_done
        ? {}
        : { archive_since: archive_done ? ctx.now : null }),
      state: c.state === "expired" ? "expired" : on ? "connected" : "paused"
    });
  },
  check_connector(ctx, { connector_id }) {
    if (find(ctx, connector_id).state === "expired") fail("auth_expired", "Reconnect the account first.");
    const sync = one(ctx.db, "SELECT * FROM sync_state WHERE connector_id=?", connector_id);
    if (sync?.state === "backoff" && Number(sync.retry_at) > ctx.now)
      fail("rate_limited", "Wait until the account can refresh.");
    return change(ctx, connector_id, { checked_at: ctx.now });
  }
};
function servers({ events, db }: Context, key?: string) {
  const lists = mcpLists(db);
  events.push({ type: "world.changed", lists });
  return { server: lists.mcp_servers.find((s) => s.id === key), found: lists.found_mcp_servers };
}
export const mcpOps: Operations<"save_mcp" | "sign_in_mcp" | "delete_mcp"> = {
  save_mcp(ctx, input) {
    const { db } = ctx;
    const name = input.name.trim(),
      address = input.address.trim(),
      { local, enabled, secret } = input;
    if (!name || !address || (secret !== null && secret.trim().length < 4))
      fail("invalid_request", "Check the server name, address and key.");
    const old = input.id === null ? null : required(mcpLists(db).mcp_servers.find((s) => s.id === input.id));
    const same = one(
      db,
      "SELECT * FROM mcp_servers WHERE name=? COLLATE NOCASE AND id IS NOT ?",
      name,
      input.id
    );
    if (same && (!same.found_in || old || same.url !== address || !!same.local !== local))
      fail("duplicate", "Choose a different server name.");
    const key = input.id ?? (same ? String(same.id) : id("mcp"));
    const { live, secrets } = services(db);
    const signed = !!secret || !!same || (old?.address === address && old.state === "signed_in");
    const values = {
      name,
      ...(live ? configureMcp(db, secrets, key, address, local, secret) : {}),
      url: local && !live ? "Runs on this Mac" : address,
      local,
      enabled,
      found_in: null,
      state: local ? "local" : (ctx.mcp?.state ?? (signed ? "signed_in" : "needs_sign_in"))
    };
    if (same || old) update(db, "mcp_servers", key, values);
    else insert(db, "mcp_servers", { id: key, ...values });
    services(db).servers?.cancel(key);
    const result = servers(ctx, key);
    return { server: required(result.server), found: result.found };
  },
  sign_in_mcp(ctx, { mcp_id }) {
    const m = required(mcpLists(ctx.db).mcp_servers.find((s) => s.id === mcp_id));
    const { secrets, servers: shared } = services(ctx.db);
    if (shared && !m.local) {
      const login = ctx.mcp;
      if (
        !login?.credentials ||
        login.address !== m.address ||
        login.ref !== one(ctx.db, "SELECT secret_ref FROM mcp_servers WHERE id=?", mcp_id)?.secret_ref
      )
        fail("not_connected");
      update(ctx.db, "mcp_servers", mcp_id, {
        ...configureMcp(ctx.db, secrets, mcp_id, m.address, false, login.credentials, "oauth"),
        state: "signed_in"
      });
    } else update(ctx.db, "mcp_servers", mcp_id, { state: m.local ? "local" : "signed_in" });
    return { server: required(servers(ctx, mcp_id).server) };
  },
  delete_mcp(ctx, { mcp_id }) {
    const ref = one(ctx.db, "SELECT secret_ref FROM mcp_servers WHERE id=?", mcp_id)?.secret_ref;
    if (typeof ref === "string") forget(ctx.db, services(ctx.db).secrets, ref);
    if (!run(ctx.db, "DELETE FROM mcp_servers WHERE id=? AND found_in IS NULL", mcp_id).changes)
      fail("not_found");
    services(ctx.db).servers?.cancel(mcp_id);
    servers(ctx);
    return {};
  }
};
