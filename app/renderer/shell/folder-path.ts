// フォルダの場所。長ければ前を省略して、最後の名前を必ず残す。乗せるかフォーカスを当てると、全体をすぐ出す。
// data-full を付けた文も、途中で切れているときだけ、同じ吹き出しで全体を出す（ブラウザの title は使わない）
import { esc, near, need } from "./dom";

const MAX = 40;
// 日本語は、等幅の文字の約2文字分
const widthOf = (s: string): number => [...s].reduce((n, c) => n + (c > "ÿ" ? 2 : 1), 0);

// 上のフォルダから順に省く。それでも入らないところでは、CSS がさらに前を省略する
export function folderHtml(path: string, cls = ""): string {
  const parts = path.split("/");
  const last = parts.pop() ?? path;
  const short = (): string => [...(cut ? ["…"] : []), ...parts].join("/");
  let cut = false;
  while (parts.length && widthOf(`${short()}/${last}`) > MAX) {
    parts.shift();
    cut = true;
  }
  const head = short();
  return `<span class="fp st-mono${cls ? ` ${cls}` : ""}" tabindex="0" data-path="${esc(path)}" aria-label="${esc(path)}" translate="no"><span><bdi>${esc(head)}</bdi></span><b>${head || cut || path.startsWith("/") ? "/" : ""}${esc(last)}</b></span>`;
}

// 選び直すときに、はじめに開く場所（いまのフォルダの隣）
export const beside = (path: string | undefined): { near?: string } =>
  path ? { near: path.replace(/[/\\][^/\\]+[/\\]?$/, "") || "/" } : {};

export function initFolderPath(app: HTMLElement): void {
  const tip = document.createElement("div");
  tip.className = "fp-tip";
  tip.hidden = true;
  tip.setAttribute("role", "tooltip");
  tip.setAttribute("translate", "no");
  app.append(tip);
  const hide = (): void => void (tip.hidden = true);
  // マウスがほかへ動いても、キーで選んでいるもの（スクロールで動いた分も）は出したまま
  const show = (e: Event): void => {
    const WITH = "[data-path], [data-full]";
    const at = near(e, WITH) ?? document.activeElement?.closest<HTMLElement>(WITH) ?? null;
    if (!at) return hide();
    const path = at.dataset.path ?? (at.dataset.full || (at.textContent ?? ""));
    const parts = at.dataset.path === undefined ? [at] : [need(at, "span"), need(at, "b")];
    const cut = parts.some((x) => x.scrollWidth > x.clientWidth);
    // 全部見えているものには、同じ文を重ねない
    if (!cut && at.textContent === path) return hide();
    tip.textContent = path;
    // 場所は等幅、名前はふつうの字
    tip.classList.toggle("is-text", at.dataset.full === "");
    tip.hidden = false;
    const ar = app.getBoundingClientRect(),
      r = at.getBoundingClientRect();
    const k = ar.width / app.offsetWidth || 1;
    const left = (r.left - ar.left) / k,
      above = (r.top - ar.top) / k - tip.offsetHeight - 6;
    tip.style.left = `${Math.max(8, Math.min(left, app.offsetWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${above >= 8 ? above : (r.bottom - ar.top) / k + 6}px`;
  };
  document.addEventListener("pointerover", show);
  document.addEventListener("focusin", show);
  document.addEventListener("focusout", hide);
  document.addEventListener("scroll", show, true);
  document.addEventListener("keydown", (e) => e.key === "Escape" && hide(), true);
}
