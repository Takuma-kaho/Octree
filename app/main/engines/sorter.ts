// 届いたものの仕分け。道具を使えない会話で、1回に10件までエンジンに読ませる
import type { Db } from "../db";
import type { Sorter } from "../connectors/types";
import type { EngineHost } from "./types";

export function createSorter(db: Db, host: EngineHost, clock: () => number): Sorter {
  void [db, host, clock];
  return { sort: () => Promise.resolve(new Map()), close: () => Promise.resolve() };
}
