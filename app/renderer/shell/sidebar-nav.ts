// サイドバーの並び：Inbox → Projects → Recent → Settings
// 件数・プロジェクト・最近の案件は store から出す
import type { Source } from "@shared/codes";
import { SOURCES } from "../data/labels";
import { store } from "../store";
import { projMark } from "./project-mark";
import { logo } from "./brand";
import { esc, near, need, oneOf } from "./dom";
import { repaint } from "./paint";

const KEY_FOLDED = "octree.sidebar-folded.v1";

function readFolded(): Set<string> {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY_FOLDED) || "[]");
    return new Set(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function writeFolded(set: Set<string>): void {
  try {
    localStorage.setItem(KEY_FOLDED, JSON.stringify([...set]));
  } catch {
    // 保存できなくても、いまの画面の操作は続ける
  }
}

export const sourceMark = (key: Source): string =>
  `<span class="src src-${key}" title="${esc(SOURCES[key].name)}">${logo(key)}</span>`;

// onSelect({ type: "inbox" | "project" | "item" | "settings", id })
// onEditProject(id | null, anchor)：Projects の + で作る
// onProjectMenu(id, anchor, x, y)：プロジェクトを右クリックしたときのメニュー
const PLACES = ["inbox", "project", "item", "settings"] as const;
export type PlaceType = (typeof PLACES)[number];
export interface Place {
  type: PlaceType;
  id?: string | null;
}
export interface SidebarNavOptions {
  root: HTMLElement;
  onSelect: (to: Place) => void;
  onEditProject: (id: string | null, anchor: HTMLElement) => void;
  onProjectMenu: (id: string, anchor: HTMLElement, x: number, y: number) => void;
}
export interface SidebarNav {
  renderCounts: () => void;
  setCurrent: (type: PlaceType, id?: string | null) => void;
}
export function initSidebarNav({
  root,
  onSelect,
  onEditProject,
  onProjectMenu
}: SidebarNavOptions): SidebarNav {
  const folded = readFolded();
  // いまの場所。描き直しても、印を付け直せるように覚えておく
  let here: { type: PlaceType; id: string } = { type: "inbox", id: "" };

  function renderCounts(): void {
    const waiting = store.listed().filter((x) => x.state === "needs_decision");
    need(root, "#sideInboxCount").textContent = String(waiting.length || "");
    // つながる先に直すことがあると、Settings の横に橙の点
    need(root, "#sideSettingsWarn").hidden = !store.data.connectors.some((c) => c.state === "expired");
    repaint(
      need(root, "#sideProjects"),
      store.data.projects
        .filter((p) => !p.archived)
        .map(({ id, name, ...look }) => {
          const n = waiting.filter((x) => x.project_id === id).length;
          return `<button type="button" class="side-row" data-nav="project" data-id="${esc(id)}">${projMark(look, "side-dot")}<span class="side-name">${esc(name)}</span><span class="side-count">${n || ""}</span></button>`;
        })
        .join("")
    );
    repaint(
      need(root, "#sideRecent"),
      store.data.recent
        .flatMap((id) => store.item(id) ?? [])
        .filter((x) => x.state !== "hidden")
        .map(
          (x) =>
            `<button type="button" class="side-row" data-nav="item" data-id="${esc(x.id)}">${sourceMark(x.source)}<span class="side-name">${esc(x.title)}</span></button>`
        )
        .join("")
    );
    markCurrent();
  }

  function setCurrent(type: PlaceType, id?: string | null): void {
    here = { type, id: id || "" };
    markCurrent();
  }
  function markCurrent(): void {
    root.querySelectorAll<HTMLElement>("[data-nav]").forEach((r) => {
      const on = r.dataset.nav === here.type && (r.dataset.id || "") === here.id;
      r.classList.toggle("is-current", on);
      if (on) r.setAttribute("aria-current", "page");
      else r.removeAttribute("aria-current");
    });
  }

  // 見出しの開け閉め（次に開いたときも覚えておく）
  root.querySelectorAll<HTMLElement>("[data-toggle]").forEach((label) => {
    const group = document.getElementById(label.dataset.toggle ?? "");
    if (!group) return;
    const apply = (open: boolean): void => {
      label.setAttribute("aria-expanded", String(open));
      group.hidden = !open;
    };
    apply(!folded.has(group.id));
    label.addEventListener("click", () => {
      const open = label.getAttribute("aria-expanded") !== "true";
      apply(open);
      if (open) folded.delete(group.id);
      else folded.add(group.id);
      writeFolded(folded);
    });
  });

  root.addEventListener("click", (e) => {
    const row = near(e, "[data-nav]");
    const type = oneOf(PLACES, row?.dataset.nav);
    if (!row || !type) return;
    // 設定はアプリの上に開く小窓なので、いまの場所は変えない
    if (type !== "settings") setCurrent(type, row.dataset.id);
    onSelect({ type, id: row.dataset.id || null });
  });

  // + で新しいプロジェクト。プロジェクトを右クリックすると、メニュー（そこから名前・色・アイコンを直す小窓へ）
  const add = need(root, "#sideAddProject");
  add.addEventListener("click", () => onEditProject(null, add));
  root.addEventListener("contextmenu", (e) => {
    const row = near(e, '[data-nav="project"]');
    if (!row) return;
    e.preventDefault();
    onProjectMenu(row.dataset.id ?? "", row, e.clientX, e.clientY);
  });

  renderCounts();
  setCurrent("inbox");
  return { renderCounts, setCurrent };
}
