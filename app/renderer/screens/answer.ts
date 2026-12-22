// 相談の答えを、少しずつ見せるための道具。どこまで見せたかを、元の文の位置に直す
// （途中で止めたとき、見えていたところまでを裏に渡すため）
import type { AskTurn } from "@shared/model/item";
import { esc, STREAM_UNIT } from "../shell/dom";

// 答えを流すとき、まとめて出すもの（表・数式・コード・出典・絵）
export const ATOMIC = "table,.math,pre,code,.cite,.ak-sources,.ak-gen";
export const SLOW = "table,.math,pre,.ak-gen";
const ATOMIC_TAGS = new Set(["table", "pre", "code"]);
const ATOMIC_CLASSES = ["math", "cite", "ak-sources", "ak-gen"];

// 本物のエンジンの答え。飾りを付けるまでは、文だけを段落に分けて出す
export const textHtml = (s: string): string =>
  s
    .split(/\n{2,}/)
    .filter((p) => p.trim())
    .map((p) => `<p>${esc(p)}</p>`)
    .join("");

type Answer = Pick<AskTurn, "answer" | "format">;

// 1つずつ出すものが、元の文のどこで終わるか。区切りは agent-ui の prepStream と同じ
export function unitEnds({ answer, format }: Answer): number[] {
  const ends: number[] = [];
  const text = (from: number, to: number): void => {
    // 「&gt;」などは1文字として数える
    const chars: { c: string; end: number }[] = [];
    for (let i = from; i < to;) {
      const entity = format === "demo_html" ? /^&(#?\w+);/.exec(answer.slice(i, i + 12)) : null;
      const c = entity ? entityOf(entity[1] ?? "") : (answer[i] ?? "");
      i += entity ? entity[0].length : 1;
      chars.push(...[...c].map((x) => ({ c: x, end: i })));
    }
    const plain = chars.map((x) => x.c).join("");
    for (const m of plain.matchAll(STREAM_UNIT))
      if (m[0].trim()) ends.push(chars[m.index + m[0].length - 1]?.end ?? to);
  };
  if (format !== "demo_html") {
    text(0, answer.length);
    return ends;
  }
  const tag = /<(\/?)([a-z][a-z0-9]*)([^>]*)>/gi;
  let at = 0;
  for (let m = tag.exec(answer); m; m = tag.exec(answer)) {
    text(at, m.index);
    at = tag.lastIndex;
    const [, close, name = "", attrs = ""] = m;
    const classes = (/class="([^"]*)"/.exec(attrs)?.[1] ?? "").split(/\s+/);
    if (close || !(ATOMIC_TAGS.has(name.toLowerCase()) || ATOMIC_CLASSES.some((c) => classes.includes(c))))
      continue;
    // まとめて出すものは、閉じるところまで飛ばす
    let depth = 1;
    const same = new RegExp(`<(/?)${name}\\b[^>]*>`, "gi");
    same.lastIndex = at;
    for (let n = same.exec(answer); n && depth > 0; n = depth > 0 ? same.exec(answer) : null) {
      depth += n[1] ? -1 : 1;
      at = same.lastIndex;
    }
    tag.lastIndex = at;
    ends.push(at);
  }
  text(at, answer.length);
  return ends;
}
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };
const entityOf = (name: string): string =>
  ENTITIES[name] ?? (/^#\d+$/.test(name) ? String.fromCodePoint(Number(name.slice(1))) : "?");

// n 個目までを見せているとき、元の文のどこまでか
export const shownPart = (t: Answer, n: number): string =>
  n === Infinity ? t.answer : t.answer.slice(0, unitEnds(t)[n - 1] ?? 0);
