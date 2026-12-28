import { Effort } from "@shared/codes";
import { z } from "zod";
import {
  Notice,
  Connector,
  EngineInfo,
  Project,
  Automation,
  Rule,
  ClientApp,
  McpServer,
  FoundMcpServer,
  WaitingSend,
  Overview
} from "@shared/model/world";
import { all, one, json, type Db } from ".";
import { getSettings } from "./settings";
import { policies } from "./policies";
import { itemColumns, summary } from "./items";

export function projects(db: Db) {
  return all(db, "SELECT * FROM projects ORDER BY sort").map((p) =>
    Project.parse({
      ...p,
      archived: p.state === "archived",
      folders: all(db, "SELECT * FROM project_folders WHERE project_id=? ORDER BY seq", p.id!)
    })
  );
}
export function rules(db: Db) {
  return all(db, "SELECT * FROM rules WHERE state!='deleted' ORDER BY created_at DESC,rowid DESC").map((r) =>
    Rule.parse({ ...r, enabled: r.state === "active" })
  );
}
export function recent(db: Db) {
  return all(
    db,
    "SELECT id FROM items WHERE opened_order IS NOT NULL AND deleted_at IS NULL AND state!='hidden' ORDER BY opened_order DESC LIMIT 5"
  ).map((r) => String(r.id));
}
export function connectors(db: Db) {
  return all(db, "SELECT * FROM connectors WHERE state!='disconnected' ORDER BY rowid").map((c) =>
    Connector.parse({
      ...c,
      account: c.account_label,
      enabled: !!c.enabled,
      agents_allowed: !!c.agents_allowed,
      archive_done: c.service === "gmail" ? c.archive_since !== null : null,
      scopes: all(db, "SELECT * FROM connector_scopes WHERE connector_id=? ORDER BY rowid", c.id!).map(
        (s) => ({ name: s.scope, selected: !!s.selected })
      )
    })
  );
}
export function notices(db: Db) {
  return all(
    db,
    "SELECT id,id connector_id,service FROM connectors WHERE state='expired' AND notice_dismissed_at IS NULL AND enabled=1"
  ).map((r) => Notice.parse(r));
}
export function engines(db: Db) {
  return all(db, "SELECT * FROM agents ORDER BY rowid").map((a) => {
    const hidden = z.array(z.string()).parse(json(a.hidden_models));
    // Fast を選べるかが分からないモデルは、選べることにしておく（エンジンが受けなければ、ふつうの速さで動く）
    const models = z
      .array(
        z.object({
          name: z.string(),
          label: z.string(),
          fast: z.boolean().default(true),
          efforts: z.array(Effort).optional()
        })
      )
      .parse(json(a.models));
    return EngineInfo.parse({
      ...a,
      enabled: !!a.enabled,
      plan: a.plan_label,
      models: models.map((m) => ({ ...m, hidden: hidden.includes(m.name) })),
      efforts: json(a.efforts),
      usage: json(a.usage)
    });
  });
}
export function automations(db: Db) {
  return all(db, "SELECT * FROM automations ORDER BY sort,rowid").map((a) =>
    Automation.parse({
      ...a,
      enabled: !!a.enabled,
      project_id: a.no_project ? "none" : a.project_id,
      attachments: json(a.files),
      choice: a,
      match_text: z.object({ text: z.string() }).nullable().parse(json(a.match))?.text ?? null,
      repeat: {
        kind: a.repeat,
        days: json(a.days),
        time: a.time,
        date: a.date === null || a.date === "last" ? a.date : Number(a.date),
        every: a.every
      }
    })
  );
}
export function waitingSends(db: Db) {
  return all(
    db,
    `SELECT id outbound_id,id undo_id,item_id,"to",json_extract(payload,'$.body') body,send_after send_at FROM outbound WHERE state='waiting' AND level='grace' ORDER BY send_after`
  ).map((r) => WaitingSend.parse(r));
}
export function mcpLists(db: Db) {
  const servers = all(db, "SELECT *,url address FROM mcp_servers ORDER BY rowid");
  return {
    mcp_servers: servers
      .filter((s) => s.found_in === null)
      .map((s) => McpServer.parse({ ...s, local: !!s.local, enabled: !!s.enabled })),
    found_mcp_servers: servers
      .filter((s) => s.found_in !== null)
      .map((s) => FoundMcpServer.parse({ ...s, local: !!s.local, found_in: json(s.found_in) }))
  };
}
export function clientApps(db: Db) {
  return all(db, "SELECT * FROM client_apps WHERE deleted_at IS NULL ORDER BY sort,rowid").map((c) =>
    ClientApp.parse({
      ...c,
      state:
        c.connected_at === null
          ? c.asked_at === null
            ? "waiting"
            : "asking"
          : c.enabled
            ? "connected"
            : "paused"
    })
  );
}
export function overview(db: Db, now: number) {
  return Overview.parse({
    now,
    live: one(db, "SELECT mode FROM database_mode")?.mode === "live",
    settings: getSettings(db),
    items: all(
      db,
      `SELECT ${itemColumns} FROM items WHERE deleted_at IS NULL AND state!='hidden' ORDER BY rowid`
    ).map(summary),
    projects: projects(db),
    recent: recent(db),
    connectors: connectors(db),
    notices: notices(db),
    policies: policies(db),
    engines: engines(db),
    ...mcpLists(db),
    client_apps: clientApps(db),
    rules: rules(db),
    automations: automations(db),
    waiting_sends: waitingSends(db)
  });
}
