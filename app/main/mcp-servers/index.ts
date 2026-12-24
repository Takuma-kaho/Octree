// MCP サーバーの共有。サインインは Octree が1回だけ受け持ち、エンジンには中継の住所だけを渡す
import type { OpName } from "@shared/ops";
import type { Prepared } from "../connectors/hub";
import type { Db } from "../db";
import type { Route } from "../mcp";

export interface Servers {
  // 網の向こうとやり取りする操作（保存、サインイン）の答えを、書き込みの前に用意する
  prepare(name: OpName, input: Record<string, unknown>): Promise<Prepared> | undefined;
  routes: Route[];
  close(): Promise<void>;
}
export function createServers(options: { db: Db; clock: () => number }): Servers {
  void options;
  return { prepare: () => undefined, routes: [], close: () => Promise.resolve() };
}
