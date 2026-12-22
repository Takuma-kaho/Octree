import type { Language } from "@shared/model/settings";
import { threadHandlers } from "./threads";
import { demoEngine, type EnginePort } from "../demo/engine";
import { askHandlers } from "./ask";
import { replyAttachments } from "./attachments";
import type { OctreeEvent } from "@shared/events";
import type { OpReply, OpName } from "@shared/ops";
import { callerTrust } from "../policy";
import { all, update, type Db } from "../db";
import type { Identity } from "../db/access";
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
import { deliver } from "../demo/driver";

export const handlers: Readonly<Record<string, Operations<OpName>[OpName]>> = {
  ...inbox,
  ...askHandlers,
  ...threadHandlers,
  reply(ctx, input) {
    return inbox.reply(ctx, {
      ...input,
      attachments: replyAttachments(ctx.db, input.item_id, input.attachments, callerTrust(ctx.caller))
    });
  },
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
  random?: () => number;
  version?: string;
  dialogs?: Partial<Dialogs>;
  schedule?: (tick: () => void) => () => void;
}
interface Core {
  db: Db;
  call: (name: string, raw: unknown, identity?: Identity, opId?: string) => OpReply;
  tick: () => void;
  close: () => void;
}
export function register(
  core: Core,
  options: RuntimeOptions & {
    language?: Language;
    path?: string;
    clock?: () => number;
    emit?: (event: OctreeEvent) => void;
  }
): Core {
  const storage = new Storage(options.path);
  install(core.db, {
    storage,
    language: options.language ?? "en",
    engine: options.engine ?? demoEngine(core.db, options.random),
    dialogs: { ...demoDialogs, ...options.dialogs },
    version: options.version ?? "0.1.0"
  });
  const clock = options.clock ?? Date.now;
  let checkAt = 0;
  const tick = () => {
    core.tick();
    const now = clock();
    deliver(core.db, now, options.emit);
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
    if (refreshTimeZone(core.db, now))
      publish([{ type: "world.changed", lists: { automations: automations(core.db) } }], options.emit);
    for (const row of all(core.db, "SELECT id FROM automations WHERE enabled AND next_run_at<=?", now)) {
      api.call("run_automation", { automation_id: row.id }, { actor: "system" });
    }
  };
  const api: Core = {
    ...core,
    tick,
    call(...args) {
      const finish = storage.begin();
      const reply = core.call(...args);
      try {
        finish(reply.ok);
        if (reply.ok && args[0] === "delete_all") {
          checkAt = 0;
          core.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
        }
      } catch {
        return { ok: false, error: { code: "busy", hint: "Check the data folder and reopen the app." } };
      }
      return reply;
    },
    close() {
      stop?.();
      core.close();
      storage.close();
    }
  };
  const stop = options.schedule?.(tick);
  return api;
}
