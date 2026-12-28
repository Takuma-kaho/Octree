// 本物のエンジンで動かすときの組み立て。見本は createBackend だけで動く
import { createBackend } from "./ops/entry";
import { createEngineHost } from "./engines/host";
import type { EngineHost, Gateway } from "./engines/types";
import { createWorkspaces } from "./git";
import { openGateway } from "./mcp";
import { appRoutes } from "./mcp/apps";
import { services } from "./ops/services";
import type { Language } from "@shared/model/settings";
import { openOutside } from "./connectors";
import { getSettings } from "./db/settings";
import type { Outside } from "./connectors/types";

type Options = NonNullable<Parameters<typeof createBackend>[0]>;
export async function openLive(
  options: Omit<Options, "live" | "mode">,
  dataDir: string,
  host: EngineHost = createEngineHost({ openUrl: (url) => options.dialogs?.openExternal?.(url) }),
  port?: number,
  secrets?: import("./engines/mcp-config").Secrets,
  outside?: Outside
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

  const links: Outside =
    outside ??
    openOutside({
      open: (url) => options.dialogs?.openExternal?.(url),
      language: (): Language => getSettings(backend.db).language
    });
  const backend = createBackend({
    ...options,
    mode: "live",
    live: {
      host,
      gateway,
      outside: links,
      ...(secrets ? { secrets } : {}),
      workspaces: createWorkspaces(dataDir)
    }
  });
  opened = await openGateway({
    db: backend.db,
    call: (name, raw, identity) => backend.call(name, raw, identity),
    port,
    clock: options.clock,
    emit: options.emit,
    routes: [
      ...appRoutes({
        db: backend.db,
        secrets,
        clock: options.clock ?? Date.now,
        call: (name, raw, identity) => backend.call(name, raw, identity)
      }),
      ...(services(backend.db).servers?.routes ?? [])
    ]
  });
  services(backend.db).servers?.check();
  services(backend.db).endpoint = opened.url;
  const check = async () => {
    await backend.call("check_engines", {});
  };
  void check().catch(() => {});
  return { ...backend, checkEngines: check };
}
