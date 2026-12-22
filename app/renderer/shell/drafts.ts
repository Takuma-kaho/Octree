// 書きかけの文と、つけたもの。この窓だけのもので、裏には渡さない（画面詳細設計 2-2）
// 画面を移っても、アプリを閉じても残す。送ったら消す
import type { Ref } from "./composer";

export interface Draft {
  text: string;
  refs: Ref[];
}
const KEY = "octree.drafts.v1";
// 大きな画像まで残すと、ほかの書きかけが入らなくなる。閉じたときに残すのは、このくらいまで
const ROOM = 1_000_000;
const all = new Map<string, Draft>();

const isRef = (v: unknown): v is Ref =>
  typeof v === "object" &&
  v !== null &&
  "kind" in v &&
  (((v.kind === "pin" || v.kind === "artifact") && "id" in v) ||
    ((v.kind === "image" || v.kind === "file") && "data" in v));
try {
  const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  if (typeof saved === "object" && saved !== null)
    for (const [key, v] of Object.entries(saved) as [string, unknown][])
      if (typeof v === "object" && v !== null && "text" in v && typeof v.text === "string" && "refs" in v)
        all.set(key, { text: v.text, refs: Array.isArray(v.refs) ? v.refs.filter(isRef) : [] });
} catch {
  // 読めなければ、書きかけなしで始める
}

let timer = 0;
export function flushDrafts(): void {
  clearTimeout(timer);
  timer = 0;
  let room = ROOM;
  const keep = [...all].map(([key, d]) => [
    key,
    { text: d.text, refs: d.refs.filter((r) => !("data" in r) || (room -= r.data.length) >= 0) }
  ]);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    // 残せなくても、いまの画面の操作は続ける
  }
}
const save = (): void => {
  timer ||= window.setTimeout(flushDrafts, 300);
};

// key：reply:案件 / ask:案件 / new
export const draftOf = (key: string): Draft => all.get(key) ?? { text: "", refs: [] };
export function setDraft(key: string, change: Partial<Draft>): void {
  const next = { ...draftOf(key), ...change };
  if (next.text || next.refs.length) all.set(key, next);
  else all.delete(key);
  save();
}
export const dropDraft = (key: string): void => setDraft(key, { text: "", refs: [] });
// もう書く場所のないものを捨てる
export function pruneDrafts(stays: (key: string) => boolean): void {
  for (const key of all.keys()) if (!stays(key)) all.delete(key);
  save();
}
