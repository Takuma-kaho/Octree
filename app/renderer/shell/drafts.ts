// 書きかけの文と、つけたもの。この窓だけのもので、裏には渡さない（画面詳細設計 2-2）
// 画面を移っても、アプリを閉じても残す。送ったら消す
import type { Ref } from "./composer";
import { letGo } from "./previews";
import { isReading, readFor, readsOf, wrote, type Box, type Written } from "./send";

export interface Draft {
  text: string;
  refs: Ref[];
  // 新しいスレッドの箱で選んだもの（読むときに、いまも選べるかを確かめる：shell/box-choices）
  choices?: unknown;
}
const KEY = "octree.drafts.v1";
// 大きな画像まで残すと、ほかの書きかけが入らなくなる。閉じたときに残すのは、このくらいまで
const ROOM = 1_000_000;
const all = new Map<string, Draft>();

const isRef = (v: unknown): v is Ref =>
  typeof v === "object" &&
  v !== null &&
  "kind" in v &&
  (((v.kind === "pin" || v.kind === "artifact" || v.kind === "chat") && "id" in v) ||
    (v.kind === "comment" && "path" in v && "body" in v) ||
    ((v.kind === "image" || v.kind === "file") && "data" in v));
try {
  const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  if (typeof saved === "object" && saved !== null)
    for (const [key, v] of Object.entries(saved) as [string, unknown][])
      if (typeof v === "object" && v !== null && "text" in v && typeof v.text === "string" && "refs" in v) {
        const refs = Array.isArray(v.refs) ? v.refs.filter(isRef) : [];
        // 読んでいる途中で閉じたら、選んだものだけが残っている。続きから出すものはない
        if (v.text || refs.length)
          all.set(key, { text: v.text, refs, ...("choices" in v && { choices: v.choices }) });
      }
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
    { ...d, refs: d.refs.filter((r) => !("data" in r) || (room -= r.data.length) >= 0) }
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

// key：reply:案件 / ask:案件 / thread:案件（スレッドの返信） / batch:まとめの種類（全員に伝える） / new
export const draftOf = (key: string): Draft => all.get(key) ?? { text: "", refs: [] };
export function setDraft(key: string, change: Partial<Draft>): void {
  const before = draftOf(key),
    next = { ...before, ...change };
  letGo(before.refs.filter((r) => !next.refs.includes(r)));
  // 読んでいる途中のファイルがあれば、まだ何も書いていなくても書きかけ
  if (next.text || next.refs.length || isReading(key)) all.set(key, next);
  else all.delete(key);
  wrote(key, next);
  save();
}
// 書きかけを、送る欄として扱う（shell/send）。show：画面に出ている欄を、残った文に合わせる
export const draftBox = (key: string, show: (rest: Written) => void = () => {}): Box => ({
  key,
  read: () => draftOf(key),
  write(rest) {
    setDraft(key, rest);
    show(rest);
  }
});
// 書きかけを別の欄へ移す。移った先に書いてあったものは残し、その後ろに足す。
// 読んでいる途中のファイルも、読み終わったら移った先に付ける（landed）。返すのは、移した文がはじまるところ
export function moveDraft(from: string, to: string, landed: () => void = () => {}): number {
  const move = (): number => {
    const { text, refs } = draftOf(from),
      there = draftOf(to);
    if (!text && !refs.length) return there.text.length;
    const before = there.text && text ? `${there.text}\n` : there.text;
    all.delete(from);
    setDraft(to, { text: before + text, refs: [...there.refs, ...refs] });
    return before.length;
  };
  const at = move();
  for (const work of readsOf(from))
    void readFor(
      to,
      work.then((got) => {
        move();
        return got;
      })
    ).then(landed);
  return at;
}
// もう書く場所のないものを捨てる
export function pruneDrafts(stays: (key: string) => boolean): void {
  for (const key of all.keys()) if (!stays(key)) all.delete(key);
  save();
}
