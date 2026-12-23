// 右上の知らせ。出るのは1つだけで、新しいものが前のものと入れ替わる（画面詳細設計 2-5）
// - 出す場所は1つなので、消すまでの時計も1つだけ持つ（前の知らせの時計が、次の知らせを消さないように）
// - 取り消せるのも、いま出ている知らせのものだけ。Z と O は、どの画面にいても、見えている知らせに効く
import { esc, near, need } from "./dom";
import { FIELD, frontOf } from "./front";

export const TOAST_MS = 4000;
export interface Acts {
  undo?: (() => void) | undefined;
  open?: (() => void) | undefined;
  // 送るまで待っているものと、重ねた小窓で変えたもの。重ねているあいだも見えて、Z で取り消せる
  over?: boolean;
}
export interface Toast {
  el: HTMLElement;
  isShown: () => boolean;
  // ほかの知らせに入れ替わっていたら、何もしない
  close: () => void;
}
let now: { el: HTMLElement; acts: Acts } | null = null;
let timer = 0;
const layer = (): HTMLElement => need(document, "#toastLayer");

export function clearToast(): void {
  clearTimeout(timer);
  now = null;
  // キーの一覧の知らせも同じ場所に出る
  layer()
    .querySelectorAll(":scope > .itm-toast")
    .forEach((el) => el.remove());
}
// ms が 0 なら、消すまで出しておく
export function showToast(html: string, ms = TOAST_MS, acts: Acts = {}): Toast {
  clearToast();
  layer().insertAdjacentHTML("beforeend", html);
  const el = need(layer(), ":scope > .itm-toast");
  now = { el, acts };
  if (ms) timer = window.setTimeout(clearToast, ms);
  const isShown = (): boolean => now?.el === el;
  return { el, isShown, close: () => isShown() && clearToast() };
}
export const toastShown = (): boolean => now !== null;

// 題と、その下の一行。button は右のボタン、line は消えるまでの線、wrap は題を折り返して全部出す
export function toast(
  title: string,
  status: string,
  {
    button = "",
    line = false,
    wrap = false,
    ...acts
  }: { button?: string; line?: boolean; wrap?: boolean } & Acts = {}
): Toast {
  return showToast(
    `<div class="itm-toast${wrap ? " is-line" : ""}${acts.over ? " is-top" : ""}"><b>${esc(title)}</b><div class="tr"><span>${esc(status)}</span>${button ? `<span class="grow"></span>${button}` : ""}</div>${line ? '<span class="line"></span>' : ""}</div>`,
    TOAST_MS,
    acts
  );
}

export function initToast(): void {
  layer().addEventListener("click", (e) => {
    if (!now?.el.contains(e.target instanceof Node ? e.target : null)) return;
    if (near(e, "[data-sendopen]")) now.acts.open?.();
    else if (near(e, "[data-undo], [data-iundo], [data-sendundo]")) now.acts.undo?.();
  });
  document.addEventListener(
    "keydown",
    (e) => {
      const at = frontOf(e);
      if (!now || !at || e.metaKey || e.ctrlKey || e.altKey || near(e, FIELD)) return;
      const k = e.key.toLowerCase();
      const act = k === "z" ? now.acts.undo : k === "o" ? now.acts.open : undefined;
      // 重ねているものの後ろで、案件を開いたり戻したりしない
      if (!act || (at !== "screen" && !(k === "z" && now.acts.over))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      act();
    },
    true
  );
}
