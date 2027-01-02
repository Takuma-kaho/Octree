// 「Open in …」：スレッドのフォルダを、この Mac のエディタで開く。差分の上に出す（案件とスレッドで同じ部品）
// - 並ぶのは、この Mac に入っているアプリだけ。印もそのアプリのもの
// - 選んだアプリを覚えて、次から左のボタンで開く
import type { OpOutput } from "@shared/ops";
import type { ItemDetail } from "@shared/model/item";
import { store } from "../store";
import { esc } from "./dom";
import { failed } from "./failure";

type Editor = OpOutput<"list_editors">["editors"][number];
const KEY = "octree.open-in.v1";
const CHEV = '<svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg>';
const APP =
  '<svg class="opn-ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3" width="11" height="10" rx="2"/><path d="M2.5 6h11"/></svg>';

let editors: Editor[] = [];
let asked = false;
// 一覧は案件とスレッドで1つ。どちらが聞いても、両方を描き直す
const redraws = new Set<() => void>();
// 入れたばかりのアプリも出るように、メニューを開くたびに聞き直す
function ask(): void {
  asked = true;
  store.call("list_editors", {}).then(
    (r) => {
      if (JSON.stringify(r.editors) === JSON.stringify(editors)) return;
      editors = r.editors;
      for (const redraw of redraws) redraw();
    },
    // 一度も届いていないときだけ、次に描くときにもう一度聞く
    () => (asked = editors.length > 0)
  );
}
function saved(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
const current = (): Editor | undefined => editors.find((e) => e.id === saved()) ?? editors[0];
const mark = ({ icon }: Editor): string =>
  icon?.startsWith("data:image/") ? `<img class="opn-ic" src="${esc(icon)}" alt="">` : APP;

export interface OpenIn {
  html: (d: ItemDetail) => string;
  // 扱ったら true
  click: (t: Element, d: ItemDetail) => boolean;
  closeMenu: () => boolean;
  // 差分ごと閉じるとき。描き直さない
  reset: () => void;
}
// redraw：アプリの一覧が届いたとき、メニューを開け閉めしたとき
export function initOpenIn(redraw: () => void): OpenIn {
  let open = false;
  redraws.add(redraw);
  function closeMenu(): boolean {
    if (!open) return false;
    open = false;
    redraw();
    return true;
  }
  document.addEventListener("click", (e) => {
    if (!e.composedPath().some((x) => x instanceof Element && x.matches(".opn"))) closeMenu();
  });
  function launch(id: string, d: ItemDetail): void {
    store.call("open_folder", { item_id: d.item.id, editor: id }).catch(failed(d.item.title));
  }
  return {
    html(d) {
      // この Mac にフォルダのないもの（届いた PR など）には出さない
      if (!d.run) return "";
      if (!asked) ask();
      const now = current();
      if (!now) return "";
      const row = (e: Editor): string =>
        `${e.id === "finder" && editors.length > 1 ? '<div class="hr"></div>' : ""}<button type="button" class="ak-mi" role="menuitem" data-openwith="${esc(e.id)}">${mark(e)}<span class="tx" translate="no">${esc(e.name)}</span>${e === now ? '<span class="chk">✓</span>' : ""}</button>`;
      return `<span class="pane-pagewrap opn"><button type="button" class="pane-chip" data-openin="${esc(now.id)}" aria-label="Open in ${esc(now.name)}">${mark(now)}<span>Open in ${esc(now.name)}</span></button><button type="button" class="pane-chip" data-openmenu aria-label="Choose an app" aria-haspopup="menu" aria-expanded="${open}">${CHEV}</button>${open ? `<div class="ak-menu is-right" role="menu">${editors.map(row).join("")}</div>` : ""}</span>`;
    },
    click(t, d) {
      if (t.closest("[data-openmenu]")) {
        if (!open) ask();
        open = !open;
        redraw();
        return true;
      }
      const pick = t.closest<HTMLElement>("[data-openwith]")?.dataset.openwith,
        id = pick ?? t.closest<HTMLElement>("[data-openin]")?.dataset.openin;
      if (!id) return false;
      if (pick) {
        try {
          localStorage.setItem(KEY, pick);
        } catch {
          // 覚えられなくても開く
        }
        open = false;
        redraw();
      }
      launch(id, d);
      return true;
    },
    closeMenu,
    reset: () => void (open = false)
  };
}
