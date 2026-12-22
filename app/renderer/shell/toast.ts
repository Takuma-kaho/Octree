// 右上の知らせ。出るのは1つだけで、新しいものが前のものと入れ替わる（画面詳細設計 2-5）
// 出す場所は1つなので、消すまでの時計も1つだけ持つ（前の知らせの時計が、次の知らせを消さないように）
import { esc, need } from "./dom";

export const TOAST_MS = 4000;
let timer = 0;
const layer = (): HTMLElement => need(document, "#toastLayer");

// ms が 0 なら、消すまで出しておく
export function showToast(html: string, ms = TOAST_MS): void {
  clearTimeout(timer);
  layer().innerHTML = html;
  if (ms) timer = window.setTimeout(clearToast, ms);
}
export function clearToast(): void {
  clearTimeout(timer);
  layer().innerHTML = "";
}
// 題と、その下の一行。button は右のボタン、line は消えるまでの線
export function toast(title: string, status: string, { button = "", line = false } = {}): void {
  showToast(
    `<div class="itm-toast"><b>${esc(title)}</b><div class="tr"><span>${esc(status)}</span>${button ? `<span class="grow"></span>${button}` : ""}</div>${line ? '<span class="line"></span>' : ""}</div>`
  );
}
