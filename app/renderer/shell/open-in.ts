// 「Open in …」：スレッドのフォルダを、この Mac のエディタで開く。差分とファイルの上、右上の ⋯ の中で同じものを使う
// - 並ぶのは、この Mac に入っているアプリだけ。印もそのアプリのもの
// - 選んだアプリを覚えて、次から左のボタンで開く
import type { OpOutput } from "@shared/ops";
import type { ItemDetail } from "@shared/model/item";
import { store } from "../store";
import { esc } from "./dom";
import { failed } from "./failure";
import type { FileAt } from "./file-links";

type Editor = OpOutput<"list_editors">["editors"][number];
const KEY = "octree.open-in.v1";
const CHEV = '<svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg>';
const RIGHT =
  '<svg class="ak-ic chev-r" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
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
  // ⋯ の中の1行（名前を押すと開き、右の › でアプリの一覧）と、その一覧
  row: (d: ItemDetail) => string;
  list: () => string;
  // 扱ったら true
  click: (t: Element, d: ItemDetail) => boolean;
  closeMenu: () => boolean;
  // 差分ごと閉じるとき。描き直さない
  reset: () => void;
}
// redraw：アプリの一覧が届いたとき、メニューを開け閉めしたとき
// file：右で見ているファイル。あれば、フォルダではなくそのファイルを開く
export function initOpenIn(redraw: () => void, file: () => FileAt | null = () => null): OpenIn {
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
    store.call("open_folder", { item_id: d.item.id, editor: id, file: file() }).catch(failed(d.item.title));
  }
  // この Mac にフォルダのないもの（届いた PR など）には出さない
  function shown(d: ItemDetail): Editor | undefined {
    if (!d.run) return undefined;
    if (!asked) ask();
    return current();
  }
  const rows = (): string =>
    editors
      .map(
        (e) =>
          `${e.id === "finder" && editors.length > 1 ? '<div class="hr"></div>' : ""}<button type="button" class="ak-mi" role="menuitem" data-openwith="${esc(e.id)}">${mark(e)}<span class="tx" translate="no">${esc(e.name)}</span>${e === current() ? '<span class="chk">✓</span>' : ""}</button>`
      )
      .join("");
  return {
    row(d) {
      const now = shown(d);
      return now
        ? `<div class="opn-row"><button type="button" class="ak-mi" role="menuitem" data-openin="${esc(now.id)}">${mark(now)}<span class="tx">Open in ${esc(now.name)}</span></button><button type="button" class="ak-mi opn-pick" role="menuitem" data-mm="apps" aria-label="Choose an app">${RIGHT}</button></div>`
        : "";
    },
    list() {
      ask();
      return rows();
    },
    html(d) {
      const now = shown(d);
      if (!now) return "";
      return `<span class="pane-pagewrap opn"><button type="button" class="pane-chip" data-openin="${esc(now.id)}" aria-label="Open in ${esc(now.name)}">${mark(now)}<span>Open in ${esc(now.name)}</span></button><button type="button" class="pane-chip" data-openmenu aria-label="Choose an app" aria-haspopup="menu" aria-expanded="${open}">${CHEV}</button>${open ? `<div class="ak-menu is-right" role="menu">${rows()}</div>` : ""}</span>`;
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
        for (const draw of redraws) draw();
      }
      launch(id, d);
      return true;
    },
    closeMenu,
    reset: () => void (open = false)
  };
}
