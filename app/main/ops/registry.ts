import type { OctreeEvent } from "@shared/events";
import type { OpReply } from "@shared/ops";
import type { Db } from "../db";
import type { Identity } from "../db/access";
import { demoDialogs, Storage, type Dialogs } from "../files/storage";
import { install } from "./services";
import { handlers as inbox } from "./items";
import { dataOps } from "./data";

import { appOps, providerOps } from "./providers";
import { connectionOps, mcpOps } from "./connections";
import { projectOps, ruleOps } from "./projects";
import { deliver } from "../demo/driver";

export const handlers = {
  ...inbox,
  ...dataOps,
  ...appOps,
  ...providerOps,
  ...connectionOps,
  ...mcpOps,
  ...projectOps,
  ...ruleOps
};
export interface RuntimeOptions {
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
  options: RuntimeOptions & { path?: string; clock?: () => number; emit?: (event: OctreeEvent) => void }
): Core {
  const storage = new Storage(options.path);
  install(core.db, {
    storage,
    dialogs: { ...demoDialogs, ...options.dialogs },
    version: options.version ?? "0.1.0"
  });
  const tick = () => {
    core.tick();
    deliver(core.db, (options.clock ?? Date.now)(), options.emit);
  };
  const stop = options.schedule?.(tick);
  return {
    ...core,
    tick,
    call(...args) {
      const reply = core.call(...args);
      storage.finish(reply.ok);
      return reply;
    },
    close() {
      stop?.();
      core.close();
      storage.close();
    }
  };
}
