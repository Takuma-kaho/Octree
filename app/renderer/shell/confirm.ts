// 消す・外す前の確認（P15）。真ん中に1枚だけ出す。中身は題と2つのボタンだけで、説明は書かない
// 消すのではないもの（スレッドを移すなど）は、オレンジの1行で何が変わるかを書き、ボタンを赤くしない
// - はじめのフォーカスはキャンセル。続けて Enter を押しても、消えない
// - 答えを待つあいだは、2回目もキャンセルも受けない。断られたら閉じずに、理由を右上に出す
import { esc, near, need } from "./dom";
import { failText, type Aim } from "./failure";
import { onKeys } from "./front";
import { onePress } from "./press";

export interface Question {
  title: string;
  // 実行のボタンの名前
  act: string;
  // 元に戻せない（赤い1行を足す）
  forever?: boolean;
  // 消さない。何が変わるか（オレンジの1行）があれば note に
  calm?: boolean;
  note?: string;
  // 断られたときの知らせの題と、相手
  name: string;
  aim?: Aim;
  // false なら、まだ終わっていない（同じ相手の、前の仕事の途中）。閉じずに残す
  work: () => Promise<boolean>;
  // 閉じたあとに戻るところ。なければ、押した元のボタン
  back?: () => HTMLElement | null;
  // 閉じたあとに続けて出すもの
  next?: () => void;
}
let closeNow: (() => void) | null = null;

export function confirm(q: Question): void {
  if (closeNow) return;
  const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const el = document.createElement("div");
  el.className = "cf";
  el.innerHTML = `<div class="cf-box" role="alertdialog" aria-modal="true" aria-label="${esc(q.title)}"><b>${esc(q.title)}</b>${q.forever ? "<p>This can’t be undone.</p>" : q.note ? `<p class="is-note">${q.note}</p>` : ""}<div class="cf-f"><button type="button" class="cf-btn" data-cf-no>Cancel</button><button type="button" class="cf-btn ${q.calm ? "is-go" : "is-red"}" data-cf-ok>${q.act}</button></div></div><div class="toast-layer"></div>`;
  const no = need<HTMLButtonElement>(el, "[data-cf-no]"),
    ok = need<HTMLButtonElement>(el, "[data-cf-ok]"),
    said = need(el, ".toast-layer");
  const close = (): void => {
    if (ok.disabled) return;
    el.remove();
    closeNow = null;
    (q.back?.() ?? from)?.focus({ preventScroll: true });
    // 続けて押した2回目を、後ろに届かせない
    onePress()();
  };
  const run = async (): Promise<void> => {
    no.disabled = ok.disabled = true;
    said.innerHTML = "";
    let done = false;
    try {
      done = await q.work();
    } catch (error) {
      said.innerHTML = `<div class="itm-toast"><b>${esc(q.name)}</b><div class="tr"><span>${esc(failText(error, q.aim))}</span></div></div>`;
    }
    no.disabled = ok.disabled = false;
    if (done) {
      close();
      q.next?.();
    } else no.focus();
  };
  el.addEventListener("click", (e) => {
    if (near(e, "[data-cf-ok]")) void run();
    else if (e.target === el || near(e, "[data-cf-no]")) close();
  });
  need(document, "#app").append(el);
  closeNow = close;
  no.focus();
  // 開いたボタンの続けて押した2回目が、同じ場所に出た実行のボタンに届かないように
  onePress()();
}
onKeys("confirm", (e) => {
  if (e.key !== "Escape") return;
  e.preventDefault();
  closeNow?.();
});
