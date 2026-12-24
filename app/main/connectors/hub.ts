// つながる先のまとめ役。取り込み・仕分け・送信・アーカイブを、順番に、二重にならないように進める
import type { OpName } from "@shared/ops";
import type { OctreeEvent } from "@shared/events";
import type { Repo } from "@shared/model/world";
import type { Db } from "../db";
import type { Connected, Hit, Incoming, Outside, Sorter } from "./types";

// 網の向こうとやり取りする操作は、書き込みの前に答えを用意する
export interface Prepared {
  selectedPath?: string;
  repos?: Repo[];
  connected?: Connected;
  hits?: (Hit & { connector_id: string; service: "gmail" | "slack" | "github" })[];
  conversation?: Incoming;
  login?: { state: "signed_in" | "waiting" | "unavailable"; code: string | null; url: string | null };
}
export interface Hub {
  // 待たなくてよい操作なら undefined
  prepare(name: OpName, input: Record<string, unknown>): Promise<Prepared> | undefined;
  tick(): void;
  close(): Promise<void>;
}
export function createHub(options: {
  db: Db;
  outside: Outside;
  sorter: Sorter;
  clock: () => number;
  emit?: (event: OctreeEvent) => void;
}): Hub {
  void options;
  return {
    prepare: () => undefined,
    tick: () => {},
    close: () => options.sorter.close()
  };
}
