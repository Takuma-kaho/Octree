// 本物のエンジンで動かすときの組み立て。見本は createBackend だけで動く
import { createBackend } from "./ops/entry";
import { createEngineHost } from "./engines/host";
import { createStatus } from "./engines/status";
import type { EngineHost, Gateway } from "./engines/types";
import { createWorkspaces } from "./git";
import { openGateway } from "./mcp";

type Options = NonNullable<Parameters<typeof createBackend>[0]>;
export async function openLive(
  options: Omit<Options, "live" | "mode">,
  dataDir: string,
  host: EngineHost = createEngineHost(),
  port?: number
) {
  // 受け付け口は、操作の入口ができてから開く。開くまでは、何も頼まない（tick を動かさない）
  let opened: Gateway | null = null;
  const real = (): Gateway => {
    if (!opened) throw Error("受け付け口がまだ開いていません");
    return opened;
  };
  const gateway: Gateway = {
    get url() {
      return real().url;
    },
    issue: (id) => real().issue(id),
    revoke: (id) => opened?.revoke(id),
    close: () => opened?.close() ?? Promise.resolve()
  };
  const status: { check?: () => Promise<void> } = {};
  const backend = createBackend({
    ...options,
    mode: "live",
    checkEngines: () => void status.check?.().catch(() => {}),
    live: { host, gateway, workspaces: createWorkspaces(dataDir) }
  });
  opened = await openGateway({
    db: backend.db,
    call: (name, raw, identity) => backend.call(name, raw, identity),
    port
  });
  const { check } = createStatus(backend.db, host, options.clock ?? Date.now, options.emit);
  status.check = check;
  void check().catch(() => {});
  return { ...backend, checkEngines: check };
}
