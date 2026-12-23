// 押した1回を、押したときに見ていたものだけに効かせる（画面詳細設計 2-3）
// - 押したままのキー（リピート）では、決める・送る・閉じる・取り消すは動かない。動くのは移動と、文を書くことだけ
// - 案件を閉じると、同じ場所に次の案件が来る。続けて押した2回目が、まだ見ていない案件に届かないよう、
//   同じキー・同じボタンだけを、中身が入れ替わってから少しのあいだ受けない
import { hits, near, targetOf } from "./dom";
import { FIELD } from "./front";
import { isSendKey } from "./prefs";

// 中身が入れ替わってから、同じものを受けない時間。
// キーは、決めたあとに次へ進むまでの間と同じ。マウスは、ダブルクリックの2回目が届くまで
const KEY_MS = 160;
const POINTER_MS = 400;
// 続けて押したと見なす、前の ↵ からの時間（押してから描き直すまでの分だけ、KEY_MS より長い）
const AGAIN_MS = 200;
// 同じ場所を押したと見なす、ずれ（px）
const SAME_PLACE = 8;

const MOVES = new Set([
  "j",
  "k",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Tab"
]);
const MODIFIERS = new Set(["Shift", "Meta", "Control", "Alt", "CapsLock", "Fn"]);

type Press = { key: string } | { button: Element | null; x: number; y: number };
let last: Press | null = null;
// いま受けないもの
const shut = new Set<Press>();
// ↵ で押したボタン。それがなくなったら（メニューや小窓を閉じた、選んだ、外した）、続けて押した ↵ は後ろの画面に届いてしまう。
// どのボタンでも起きるので、次の ↵ のときに、ここで1回だけ見る（待ってから消えるものは、onePress が見る）
let pushed: { button: HTMLElement; at: number } | null = null;
const gone = (b: HTMLElement): boolean => b !== document.activeElement || !b.checkVisibility();

// 押したままで続けてよいか
function mayRepeat(e: KeyboardEvent): boolean {
  // OS やブラウザのキー（⌘Z、⌘＋ など）は、そのまま。このアプリのものだけを見る
  if (e.metaKey || e.ctrlKey) return !["k", "K", ",", "Enter"].includes(e.key);
  if (!near(e, FIELD)) return MOVES.has(e.key);
  // 改行は続けてよい。1行の欄の Enter は、決めるキー
  if (e.key === "Enter") return hits(e, "[contenteditable]") || (!hits(e, "input") && !isSendKey(e));
  return e.key !== "Escape";
}

function same(p: Press, e: MouseEvent): boolean {
  if ("key" in p) return false;
  const button = targetOf(e)?.closest("button") ?? null;
  return (
    (button !== null && button === p.button) || Math.hypot(e.clientX - p.x, e.clientY - p.y) <= SAME_PLACE
  );
}
const stop = (e: Event): void => {
  e.preventDefault();
  e.stopImmediatePropagation();
};

export function initPress(): void {
  // 画面のどの受け手よりも先に見る
  window.addEventListener(
    "keydown",
    (e) => {
      // 日本語の変換中のキーは、変換のもの
      if (!e.isTrusted || e.isComposing || e.keyCode === 229 || MODIFIERS.has(e.key)) return;
      if (e.repeat) {
        if (!mayRepeat(e)) stop(e);
        return;
      }
      for (const p of [...shut]) {
        // あいだにほかのものを押したなら、もう続けて押したのではない
        if (!("key" in p) || p.key !== e.key) shut.delete(p);
        // 書きはじめた文字は、止めない
        else if (e.key === "Enter" || !near(e, FIELD)) return stop(e);
      }
      if (e.key === "Enter" && pushed && gone(pushed.button) && e.timeStamp - pushed.at < AGAIN_MS) {
        pushed.at = e.timeStamp;
        return stop(e);
      }
      const button = e.key === "Enter" ? near(e, "button") : null;
      pushed = button && { button, at: e.timeStamp };
      last = { key: e.key };
    },
    true
  );
  // 右クリックは、続けて押したものではない
  window.addEventListener(
    "contextmenu",
    () => {
      for (const p of [...shut]) if (!("key" in p)) shut.delete(p);
    },
    true
  );
  window.addEventListener(
    "click",
    (e) => {
      // キーから出た click（detail が 0）は、キーのほうで見ている
      if (!e.isTrusted || !e.detail) return;
      if ([...shut].some((p) => same(p, e))) return stop(e);
      shut.clear();
      pushed = null;
      last = { button: targetOf(e)?.closest("button") ?? null, x: e.clientX, y: e.clientY };
    },
    true
  );
}

// いま押したものを、返ったものが呼ばれるまで受けない。中身が入れ替わったら呼ぶ（そこから少しのあいだも受けない）
export function onePress(): () => void {
  const p = last;
  if (!p) return () => {};
  shut.add(p);
  return () => void setTimeout(() => shut.delete(p), "key" in p ? KEY_MS : POINTER_MS);
}
