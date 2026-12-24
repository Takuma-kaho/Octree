import type { Repo } from "@shared/model/world";
import type { Language } from "@shared/model/settings";
import type { EnginePort } from "../demo/engine";
import type { OpName, OpOutput, OpParsed } from "@shared/ops";
import type { Db } from "../db";
import type { Dialogs, Storage } from "../files/storage";
import type { Context } from "./context";

export type Operations<N extends OpName> = {
  [K in N]: (ctx: Context & { repos?: Repo[] }, input: OpParsed<K>) => OpOutput<K>;
};
export interface Services {
  engine: EnginePort;
  storage: Storage;
  live: boolean;
  developerDir: string;
  // 本物のとき、手元のエンジンを調べ直す。分かったらできごとで届く
  checkEngines?: (() => void) | undefined;
  dialogs: Dialogs;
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
