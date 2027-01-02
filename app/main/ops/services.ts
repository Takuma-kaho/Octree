import type { Hub, Prepared as ConnectorPrepared } from "../connectors/hub";
import type { Servers, PreparedServer } from "../mcp-servers";
import type { Language } from "@shared/model/settings";
import type { EnginePort } from "../demo/engine";
import type { OpName, OpOutput, OpParsed } from "@shared/ops";
import type { Db } from "../db";
import type { Dialogs, Storage } from "../files/storage";
import type { Updates } from "../platform/updates";
import type { Context } from "./context";

// latest：調べて見つけた、アプリの新しい版
export type Prepared = ConnectorPrepared & {
  pull?: import("../connectors/github/publish").PreparedPull;
  mcp?: PreparedServer;
  latest?: string | null;
  foundFiles?: OpOutput<"find_files">;
  file?: OpOutput<"read_file">;
  editors?: OpOutput<"list_editors">["editors"];
};
export type Operations<N extends OpName> = {
  [K in N]: (ctx: Context & Prepared, input: OpParsed<K>) => OpOutput<K>;
};
export interface Services {
  engine: EnginePort;
  preparePull?: ReturnType<typeof import("../engines/runtime").createRuntime>["preparePull"];
  priorities: ReturnType<typeof import("./learning").createPriorities> | undefined;
  storage: Storage;
  endpoint?: string;
  live: boolean;
  // 本物のつながる先。見本と、つながる先を渡さないテストでは null
  hub: Hub | null;
  // 本物の MCP サーバーの共有。見本では null
  servers: Servers | null;
  secrets: import("../engines/mcp-config").Secrets | undefined;
  // 設定の保存先が、はじめの値のときに使う場所
  projectsDir: string;
  // プロジェクトなしの仕事をする場所。なければ、データのフォルダの中
  threadsDir: string;

  dialogs: Dialogs;
  // アプリの新しい版。見本と、手元で組み立てた版では null
  updates: Updates | null;
  version: string;
  language: Language;
}
const instances = new WeakMap<Db, Services>();
export function install(db: Db, services: Services) {
  instances.set(db, services);
}
export function services(db: Db) {
  const value = instances.get(db);
  if (!value) throw Error("初期化されていません");
  return value;
}
