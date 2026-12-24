// ほかのアプリのログイン（MCP の標準の OAuth）。許すのは Octree の画面で、ここは待って鍵を渡すだけ
import type { OpReply } from "@shared/ops";
import type { Db } from "../db";
import type { Identity } from "../db/access";
import type { Route } from ".";

export interface AppRoutes {
  db: Db;
  clock: () => number;
  call: (name: string, raw: unknown, identity: Identity) => OpReply | Promise<OpReply>;
}
export function appRoutes(options: AppRoutes): Route[] {
  void options;
  return [];
}
