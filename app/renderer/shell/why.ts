// 非表示にする理由を聞く小窓（C01）。Inbox と案件の画面で同じものを使う
// 開いたときの案件のもので、ほかへ移ったり、よそで片づいたりしたら閉じる（隠すのは、いつも聞いた案件だけ）
import { store } from "../store";
import { hits, near, need } from "./dom";
import { clearToast } from "./toast";

// mark：部品につける印（data-why… か data-iwhy…）
type Mark = "why" | "iwhy";
let now: { id: string; el: HTMLElement } | null = null;

export function closeWhy(): void {
  now?.el.remove();
  now = null;
}
export const whyFor = (): string | null => now?.id ?? null;

export function askWhy(id: string, mark: Mark, onHide: (reason: string | null) => void): void {
  closeWhy();
  clearToast();
  const el = document.createElement("div");
  el.className = "itm-why";
  el.innerHTML = `<b>Why didn’t this need you?</b><input data-${mark}in placeholder="Optional" autocomplete="off"><div class="wr"><button type="button" data-${mark}cancel>Cancel <kbd>esc</kbd></button><button type="button" class="pri" data-${mark}ok>Hide <kbd>↵</kbd></button></div>`;
  const input = need<HTMLInputElement>(el, "input");
  const ok = (): void => {
    const reason = input.value.trim() || null;
    closeWhy();
    onHide(reason);
  };
  el.addEventListener("click", (e) => {
    if (near(e, `[data-${mark}ok]`)) ok();
    else if (near(e, `[data-${mark}cancel]`)) closeWhy();
  });
  // 欄で押した決めるキーは、この小窓だけのもの
  el.addEventListener("keydown", (e) => {
    if (!hits(e, "input") || e.isComposing || e.keyCode === 229) return;
    if (e.key !== "Enter" && e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Enter") ok();
    else closeWhy();
  });
  need(document, "#toastLayer").prepend(el);
  now = { id, el };
  requestAnimationFrame(() => input.focus());
}
store.on(() => {
  if (now && store.item(now.id)?.state !== "needs_decision") closeWhy();
});
