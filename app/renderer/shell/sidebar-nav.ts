// サイドバーの並び：Inbox → Projects → Recent → Settings
// 件数・プロジェクト・最近の案件は store から出す
import type { Source } from "@shared/codes";
import type { ItemSummary } from "@shared/model/item";
import { appIcon, engineOf } from "./agent-ui";
import { APP_LOGO, SOURCES } from "../data/labels";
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
  `<span class="src src-${key}" role="img" aria-label="${esc(SOURCES[key].name)}">${logo(key)}</span>`;

// 外からの依頼は、保存用の source と画面に出すアプリが異なる
export function itemSource({ source, app, sender }: ItemSummary) {
  const name = app?.name ?? SOURCES[source].name;
  return {
    name,
    who: app?.name ?? (sender || name),
    key: app ? `app-${app.kind}` : source,
    engine: app ? undefined : engineOf(source),
    get mark() {
      if (!app) return sourceMark(source);
      const key = APP_LOGO[app.kind];
      return `<span class="src src-${app.kind}" role="img" aria-label="${esc(name)}">${key ? logo(key) : appIcon}</span>`;
    }
  };
}

// onSelect({ type: "inbox" | "project" | "item" | "settings", id })
// onAddProject()：Projects の + で足す
// onProjectMenu(id, x, y)：プロジェクトを右クリックしたときのメニュー
const PLACES = ["inbox", "project", "item", "settings"] as const;
export type PlaceType = (typeof PLACES)[number];
export interface Place {
  type: PlaceType;
  id?: string | null;
}
export interface SidebarNavOptions {
  root: HTMLElement;
  onSelect: (to: Place) => void;
  onAddProject: () => void;
  onProjectMenu: (id: string, x: number, y: number) => void;
}
export interface SidebarNav {
  renderCounts: () => void;
  setCurrent: (type: PlaceType, id?: string | null) => void;
  // 足したプロジェクトの行を、一瞬見せる
  flash: (id: string) => void;
}
export function initSidebarNav({
  root,
  onSelect,
  onAddProject,
  onProjectMenu
}: SidebarNavOptions): SidebarNav {
  const folded = readFolded();
  // いまの場所。描き直しても、印を付け直せるように覚えておく
  let here: { type: PlaceType; id: string } = { type: "inbox", id: "" };

  function renderCounts(): void {
    // 見ているプロジェクトをアーカイブすると、一覧の絞り込みも外れる
    if (here.type === "project" && (store.project(here.id)?.archived ?? true))
      here = { type: "inbox", id: "" };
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
          return `<button type="button" class="side-row" data-nav="project" data-id="${esc(id)}">${projMark(look, "side-dot")}<span class="side-name" translate="no">${esc(name)}</span><span class="side-count">${n || ""}</span></button>`;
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
            `<button type="button" class="side-row" data-nav="item" data-id="${esc(x.id)}">${itemSource(x).mark}<span class="side-name" translate="no">${esc(x.title)}</span></button>`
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
  function flash(id: string): void {
    const group = need(root, "#sideProjects");
    if (group.hidden) need(root, '[data-toggle="sideProjects"]').click();
    const row = group.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    row?.scrollIntoView({ block: "nearest" });
    row?.classList.add("is-flash");
    row?.addEventListener("animationend", () => row.classList.remove("is-flash"), { once: true });
  }

  root.addEventListener("click", (e) => {
    const row = near(e, "[data-nav]");
    const type = oneOf(PLACES, row?.dataset.nav);
    if (!row || !type) return;
    // 設定はアプリの上に開く小窓なので、いまの場所は変えない
    if (type !== "settings") setCurrent(type, row.dataset.id);
    onSelect({ type, id: row.dataset.id || null });
  });

  need(root, "#sideAddProject").addEventListener("click", onAddProject);
  root.addEventListener("contextmenu", (e) => {
    const row = near(e, '[data-nav="project"]');
    if (!row) return;
    e.preventDefault();
    onProjectMenu(row.dataset.id ?? "", e.clientX, e.clientY);
  });

  renderCounts();
  setCurrent("inbox");
  return { renderCounts, setCurrent, flash };
}
