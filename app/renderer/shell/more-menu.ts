// 右上の ⋯（その他）。案件とスレッドで、同じ場所に、同じ並びで出す
import type { Priority } from "@shared/codes";
import type { ItemDetail } from "@shared/model/item";
import { store } from "../store";
import { esc, must, near, oneOf, targetOf } from "./dom";
import { failed } from "./failure";
import { itemSource } from "./item-source";
import { moveHold } from "./move";
import { initOpenIn } from "./open-in";
import { PRI_NAME, PRI_ORDER, priBars, priMenu, projMenu } from "./pri-menu";
import type { PickProject } from "./project-add";
import { projMark } from "./project-mark";
import { toast as notify } from "./toast";

const ICON = {
  unread:
    '<svg class="ak-ic" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>',
  out: '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M9.5 2.5h4v4M13.5 2.5 8 8M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3"/></svg>',
  chevR: '<svg class="ak-ic chev-r" viewBox="0 0 16 16"><path d="M6 3.5 10.5 8 6 12.5"/></svg>',
  hide: '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z"/><circle cx="8" cy="8" r="1.8"/><path d="M3 13 13 3"/></svg>'
};
type Page = "more" | "pri" | "proj" | "apps";
export interface MoreMenuOptions {
  btn: HTMLElement;
  detail: () => ItemDetail | undefined;
  pickProject: PickProject;
  setPri: (to: Priority) => void;
  setProj: (id: string) => void;
  // 案件の画面だけにある行。Hide は、判断を待っているあいだだけ
  forItem?: { unread: () => void; canHide: () => boolean; hide: () => void };
}
export interface MoreMenu {
  close: () => boolean;
}

export function initMoreMenu({
  btn,
  detail,
  pickProject,
  setPri,
  setProj,
  forItem
}: MoreMenuOptions): MoreMenu {
  let page: Page | null = null;
  const el = document.createElement("div");
  el.className = "itm-morelayer";
  must(btn.parentElement, "more button parent").append(el);
  const openIn = initOpenIn(() => page && render());

  function rows(d: ItemDetail): string {
    const x = d.item,
      project = store.project(x.project_id);
    return [
      forItem &&
        `<button type="button" class="ak-mi" role="menuitem" data-mm="unread">${ICON.unread}<span class="tx">Mark as unread</span></button>`,
      `<button type="button" class="ak-mi" role="menuitem" data-mm="pri">${priBars(x.priority)}<span class="tx">Change priority</span><span class="sub">${PRI_NAME[x.priority]}</span>${ICON.chevR}</button>`,
      `<button type="button" class="ak-mi" role="menuitem" data-mm="proj">${projMark(project)}<span class="tx">Move to project</span><span class="sub" translate="no">${esc(project?.name ?? "")}</span>${ICON.chevR}</button>`,
      // エンジンには、会話を開ける画面がない。作業したフォルダを開く
      !x.app &&
        !itemSource(x).engine &&
        `<button type="button" class="ak-mi" role="menuitem" data-mm="open">${ICON.out}<span class="tx">Open in ${itemSource(x).name}</span></button>`,
      openIn.row(d),
      forItem?.canHide() &&
        `<div class="hr"></div><button type="button" class="ak-mi" role="menuitem" data-mm="hide">${ICON.hide}<span class="tx">Hide</span></button>`
    ]
      .filter(Boolean)
      .join("");
  }
  function render(anim = false): void {
    const d = detail(),
      cls = `is-right${anim ? " is-new" : ""}`;
    btn.classList.toggle("is-on", !!page);
    btn.setAttribute("aria-expanded", String(!!page));
    if (!page || !d) el.innerHTML = "";
    else if (page === "pri") el.innerHTML = priMenu(d.item.priority, cls);
    else if (page === "proj") el.innerHTML = projMenu(d.item.project_id, cls, moveHold(d));
    else if (page === "apps")
      el.innerHTML = `<div class="ak-menu ${cls}" role="menu" aria-label="Choose an app">${openIn.list()}</div>`;
    else el.innerHTML = `<div class="ak-menu itm-mm ${cls}" role="menu" aria-label="More">${rows(d)}</div>`;
  }
  function go(to: Page | null): void {
    page = to;
    render(true);
  }
  function close(): boolean {
    if (!page) return false;
    go(null);
    return true;
  }
  btn.addEventListener("click", () => go(page ? null : "more"));
  // 画面を替えるボタンは中身を描き直すので、押しはじめで閉じる
  document.addEventListener("pointerdown", (e) => {
    if (!el.contains(targetOf(e)) && !btn.contains(targetOf(e))) close();
  });
  el.addEventListener("click", (e) => {
    const t = targetOf(e),
      d = detail();
    if (!t || !d) return;
    const x = d.item,
      to = near(e, "[data-mm]")?.dataset.mm;
    if (to === "pri" || to === "proj" || to === "apps") return go(to);
    const pri = oneOf(PRI_ORDER, near(e, "[data-setpri]")?.dataset.setpri),
      proj = near(e, "[data-setproj]")?.dataset.setproj,
      fresh = near(e, "[data-new-project]");
    if (openIn.click(t, d)) return void close();
    if (!to && !pri && !proj && !fresh) return;
    close();
    if (to === "unread") forItem?.unread();
    else if (to === "hide") forItem?.hide();
    else if (to === "open") {
      const at = itemSource(x).name;
      store
        .call("open_in_source", { item_id: x.id })
        .then(() => void notify(x.title, `Opened in ${at}`), failed(x.title, { at }));
    } else if (pri) setPri(pri);
    else if (proj) setProj(proj);
    else
      pickProject((id) => {
        if (detail()?.item.id !== x.id) return;
        btn.focus({ preventScroll: true });
        if (id) setProj(id);
      });
  });
  return { close };
}
