// ボタンの名前とキーの吹き出し。data-tip="Reply|R" と書いた丸いボタン（案件・スレッドの下、相談の上）で同じものを使う
// ふつうはボタンの上に出す。画面の上のはしにあるものは、data-tip-below を付けて下に出す
import { esc, near } from "./dom";
import { t } from "./i18n";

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
      // 訳してから置く。あとで訳すと幅が変わり、はしのボタンでは窓からはみ出す
      el.innerHTML = `${esc(t(label))}${key ? `<kbd>${esc(key)}</kbd>` : ""}`;
      el.hidden = false;
      const r = b.getBoundingClientRect();
      const left = r.left + r.width / 2 - el.offsetWidth / 2;
      el.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, left)))}px`;
      el.style.top = `${Math.round("tipBelow" in b.dataset ? r.bottom + 7 : r.top - el.offsetHeight - 8)}px`;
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
