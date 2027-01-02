import { join } from "node:path";
import { SETTING_DEFAULTS } from "@shared/model/setting-defaults";
import { aiHandlers } from "./ai";
import type { Language } from "@shared/model/settings";
import { threadHandlers } from "./threads";
import { demoEngine, type EnginePort } from "../demo/engine";
import { askHandlers } from "./ask";
import type { OctreeEvent } from "@shared/events";
import type { OpReply, OpName } from "@shared/ops";
import { all, run, update, type Db } from "../db";
import type { Identity } from "../db/access";
import { githubDialogs } from "../git/dialogs";
import { connectedGithub, delay } from "../connectors/accounts";
import { demoDialogs, Storage, type Dialogs } from "../files/storage";
import { install, type Operations } from "./services";
import { handlers as inbox } from "./items";
import { dataOps } from "./data";
import { appOps, providerOps } from "./providers";
import { connectionOps, mcpOps } from "./connections";
import { projectOps, ruleOps } from "./projects";
import { automations } from "../db/world";
import { refreshTimeZone } from "./automations";
import { publish } from "../events";
import { createRuntime, type LiveOptions } from "../engines/runtime";
import { deliver } from "../demo/driver";
import { createHub } from "../connectors/hub";
import { createServers } from "../mcp-servers";
import { createTidy } from "./tidy";
import { createPriorities } from "./learning";
import { createSmallModel, createSorter } from "../engines/sorter";
import type { Updates } from "../platform/updates";

export const handlers: Readonly<Record<string, Operations<OpName>[OpName]>> = {
  ...aiHandlers,
  ...inbox,
  ...askHandlers,
  ...threadHandlers,
  ...dataOps,
  ...appOps,
  ...providerOps,
  ...connectionOps,
  ...mcpOps,
  ...projectOps,
  ...ruleOps
} satisfies Operations<OpName>;
export interface RuntimeOptions {
  engine?: EnginePort;
  live?: LiveOptions;
  random?: () => number;
  version?: string;
  updates?: Updates | null;
  mode?: "live" | "demo";
  projectsDir?: string;
  threadsDir?: string;
  dialogs?: Partial<Dialogs>;
  schedule?: (tick: () => void) => () => void;
}
export type DemoImmediateOp = Exclude<
  OpName,
  | "export_data"
  | "choose_folder"
  | "create_folder"
  | "list_repos"
  | "clone_repo"
  | "list_editors"
  | "open_folder"
  | "find_files"
  | "read_file"
>;
export type ImmediateOp = Exclude<
  DemoImmediateOp,
  | "open_pull_request"
  | "save_mcp"
  | "sign_in_mcp"
  | "connect"
  | "reconnect"
  | "check_connector"
  | "start_github_login"
  | "check_engines"
  | "check_app_update"
  | "install_app_update"
  | import("../engines/types").ProviderAction
>;
interface Core {
  db: Db;
  call(this: void, name: ImmediateOp, raw: unknown, identity?: Identity, opId?: string): OpReply;
  call(
    this: void,
    name: string,
    raw: unknown,
    identity?: Identity,
    opId?: string
  ): OpReply | Promise<OpReply>;
  tick: () => void;
  drain: () => Promise<void>;
  close: () => void | Promise<void>;
}
export function register(
  core: Core,
  options: RuntimeOptions & {
    language?: Language;
    path?: string;
    clock?: () => number;
    emit?: (event: OctreeEvent) => void;
  }
): Core & { wake(): void } {
  const storage = new Storage(core.db, options.path);
  storage.recover();
  const clock = options.clock ?? Date.now;
  const live = options.live && createRuntime(core.db, options.live, clock, options.emit);
  const reader = options.live && createSmallModel(core.db, options.live.host, clock);
  const priorities = reader && createPriorities(core.db, reader, clock, options.emit);
  const outside = options.live?.outside;
  const hub =
    options.live && outside
      ? createHub({
          db: core.db,
          outside,
          clock,
          sorter: createSorter(core.db, options.live.host, clock, reader),
          ...(options.emit ? { emit: options.emit } : {})
        })
      : null;
  const servers = options.live
    ? createServers({ db: core.db, clock, gateway: options.live.gateway, emit: options.emit })
    : null;
  install(core.db, {
    hub,
    preparePull: live?.preparePull,
    priorities,
    servers,
    live: !!live || options.mode === "live",
    storage,
    secrets: options.live?.secrets,
    language: options.language ?? "en",
    engine: live ?? options.engine ?? demoEngine(core.db, options.random, clock()),
    projectsDir: options.projectsDir ?? SETTING_DEFAULTS.project_folder,
    threadsDir: options.threadsDir ?? join(storage.dir, "scratch"),
    dialogs: {
      ...demoDialogs,
      ...(options.mode === "live" ? githubDialogs(() => connectedGithub(core.db)) : {}),
      ...options.dialogs
    },
    updates: options.updates ?? null,
    version: options.version ?? "0.2.0"
  });
  live?.recover();
  hub?.tick();
  function startArrivals(now: number) {
    const db = core.db;
    run(
      db,
      `DELETE FROM arrivals WHERE started_at IS NULL AND EXISTS
      (SELECT 1 FROM items i WHERE i.id=arrivals.item_id AND i.deleted_at IS NOT NULL)`
    );
    const waiting = all(
      db,
      `SELECT q.* FROM arrivals q JOIN automations a ON a.id=q.automation_id
      JOIN items i ON i.id=q.item_id JOIN connectors c ON c.id=i.connector_id
      WHERE q.started_at IS NULL AND q.retry_at<=? AND a.enabled AND a.trigger='similar'
      AND c.enabled AND c.agents_allowed AND c.state='connected'
      ORDER BY q.at,q.rowid`,
      now
    );
    if (!waiting.length) return;
    const counts = new Map<string, number>();
    let total = 0;
    for (const row of all(
      db,
      "SELECT automation_id,count(*) n FROM arrivals WHERE started_at>? GROUP BY automation_id",
      now - 3600000
    )) {
      counts.set(String(row.automation_id), Number(row.n));
      total += Number(row.n);
    }
    for (const row of waiting) {
      if (total >= 30) break;
      const automation_id = String(row.automation_id);
      const count = counts.get(automation_id) ?? 0;
      if (count >= 10) continue;
      const reply = api.call("run_automation", { automation_id }, { actor: "system" }, String(row.id));
      if (reply.ok) {
        counts.set(automation_id, count + 1);
        total++;
      } else {
        const attempts = Number(row.attempts);
        update(db, "arrivals", String(row.id), { attempts: attempts + 1, retry_at: now + delay(attempts) });
      }
    }
  }
  let checkAt = 0;
  const tidy = createTidy(core.db, clock, options.emit);
  const tick = () => {
    core.tick();
    const now = clock();
    if (live) {
      startArrivals(now);
      live.tick();
      priorities?.tick();
      hub?.tick();
      tidy();
    } else deliver(core.db, now, options.emit);
    if (!live)
      for (const row of all(
        core.db,
        `SELECT m.* FROM demo_matches m JOIN automations a ON a.id=m.automation_id WHERE a.enabled AND a.trigger='similar' AND m.retry_at<=?`,
        now
      )) {
        const reply = api.call(
          "run_automation",
          { automation_id: row.automation_id },
          { actor: "system" },
          String(row.id)
        );
        if (!reply.ok) {
          // 内部設計7章。再起動を挟んでも、利用できないエンジンを毎回呼ばない。
          const attempts = Number(row.attempts);
          update(core.db, "demo_matches", String(row.id), {
            attempts: attempts + 1,
            retry_at: now + Math.min(1800000, 30000 * 2 ** attempts)
          });
        }
      }
    if (now < checkAt) return;
    checkAt = now + 60000;
    servers?.check(true);
    if (refreshTimeZone(core.db, now))
      publish([{ type: "world.changed", lists: { automations: automations(core.db) } }], options.emit);
    for (const row of all(core.db, "SELECT id FROM automations WHERE enabled AND next_run_at<=?", now)) {
      api.call("run_automation", { automation_id: row.id }, { actor: "system" });
    }
  };
  const api = {
    ...core,
    tick,
    wake: () => hub?.wake(),
    close() {
      stop?.();
      const finish = () => {
        void core.close();
        storage.close();
      };
      if (live)
        return core
          .drain()
          .then(() => Promise.allSettled([hub?.close() ?? reader?.close(), servers?.close()]))
          .then(() => live.close())
          .finally(finish);
      finish();
    }
  };
  const stop = options.schedule?.(tick);
  return api;
}
