// ボタンの名前とキーの吹き出し。data-tip="Reply|R" と書いた、下に並ぶ丸いボタン（案件・スレッド・Inbox の行）で同じものを使う
import { esc, near } from "./dom";

const WAIT = 350;
const el = document.createElement("div");
el.className = "itm-tipf";
el.hidden = true;
let timer = 0;

export function hideTip(): void {
  clearTimeout(timer);
  el.hidden = true;
}
const inside = (b: Element, to: EventTarget | null): boolean => to instanceof Node && b.contains(to);
export function initTip(): void {
  document.body.append(el);
  document.addEventListener("pointerover", (e) => {
    const b = near(e, "[data-tip]");
    if (!b || inside(b, e.relatedTarget)) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!b.isConnected) return;
      const [label = "", key] = (b.dataset.tip ?? "").split("|");
      el.innerHTML = `${esc(label)}${key ? `<kbd>${esc(key)}</kbd>` : ""}`;
      el.hidden = false;
      const r = b.getBoundingClientRect();
      el.style.left = `${Math.round(r.left + r.width / 2 - el.offsetWidth / 2)}px`;
      el.style.top = `${Math.round(r.top - el.offsetHeight - 8)}px`;
    }, WAIT);
  });
  document.addEventListener("pointerout", (e) => {
    const b = near(e, "[data-tip]");
    if (b && !inside(b, e.relatedTarget)) hideTip();
  });
  // 押すと、ボタンの役割が変わることがある（止める → 続ける）
  document.addEventListener("pointerdown", hideTip, true);
  document.addEventListener("keydown", hideTip, true);
}
