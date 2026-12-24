import type { OctreeEvent } from "@shared/events";
import type { ErrorCode } from "@shared/codes";
import type { Db } from "../db";
import { run } from "../db";
import { itemRow, summary } from "../db/items";
import { recent } from "../db/world";
import { reindex } from "../db/search";
import type { Caller, Review, Route } from "../policy";

export interface Context {
  db: Db;
  now: number;
  opId: string;
  selectedPath?: string;
  events: OctreeEvent[];
  caller: Caller;
  route: Route;
  review?: Review;
}
export class Failure extends Error {
  constructor(
    readonly code: ErrorCode,
    hint: string
  ) {
    super(hint);
  }
}
export function fail(code: ErrorCode, hint = "Refresh the item and try again."): never {
  throw new Failure(code, hint);
}
export function required<T>(value: T | undefined | null): T {
  return value ?? fail("not_found");
}
export function getItem(db: Db, key: string) {
  return summary(required(itemRow(db, key)));
}
// サイドバーの「最近」の先頭へ。開いただけでは動かさない（並びが変わると、次に押す場所がずれる）
export function touchRecent({ db, events }: Context, key: string) {
  run(
    db,
    "UPDATE items SET opened_order=(SELECT coalesce(max(opened_order),0)+1 FROM items) WHERE id=?",
    key
  );
  events.push({ type: "world.changed", lists: { recent: recent(db) } });
}
export function changed({ db, events }: Context, key: string, detail = false, restored = false) {
  const item = getItem(db, key);
  if (detail) {
    reindex(db, key);
    events.push({ type: "item.detail_changed", item_id: key });
  }
  if (item.state === "hidden") events.push({ type: "world.changed", lists: { recent: recent(db) } });
  events.push({ type: "item.changed", item, ...(restored ? { restored } : {}) });
  return item;
}
