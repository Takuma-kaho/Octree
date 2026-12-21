// サイドバーの並び：Inbox → Projects → Recent → Settings
// 件数・プロジェクト・最近の案件はデモデータから出す
import { CONNECTIONS, ITEMS, PROJECTS, RECENT, SOURCES } from "../data/demo.js";
import { projMark } from "./project-mark.js";
import { logo } from "./brand.js";

const KEY_FOLDED = "newapp2.sidebar-folded.v1";

function readFolded() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY_FOLDED) || "[]");
    return new Set(Array.isArray(list) ? list : []);
  } catch {
    return new Set();
  }
}

function writeFolded(set) {
  try {
    localStorage.setItem(KEY_FOLDED, JSON.stringify([...set]));
  } catch {
    // 保存できなくても、いまの画面の操作は続ける
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const sourceMark = (key) =>
  `<span class="src src-${key}" title="${esc(SOURCES[key].name)}">${logo(key)}</span>`;

// onSelect({ type: "inbox" | "project" | "item" | "settings", id })
// onEditProject(id | null, anchor)：Projects の + で作る
// onProjectMenu(id, anchor, x, y)：プロジェクトを右クリックしたときのメニュー
export function initSidebarNav({ root, onSelect, onEditProject, onProjectMenu }) {
  const folded = readFolded();
  const decide = () => ITEMS.filter((x) => x.state === "decide");

  function renderCounts() {
    const D = decide();
    root.querySelector("#sideInboxCount").textContent = D.length || "";
    // つながる先に直すことがあると、Settings の横に橙の点
    root.querySelector("#sideSettingsWarn").hidden = !CONNECTIONS.some((c) => c.state === "expired");
    root.querySelector("#sideProjects").innerHTML = Object.entries(PROJECTS)
      .filter(([, p]) => !p.archived)
      .map(([id, p]) => {
        const n = D.filter((x) => x.proj === id).length;
        return `<button type="button" class="side-row" data-nav="project" data-id="${id}">${projMark(p, "side-dot")}<span class="side-name">${esc(p.name)}</span><span class="side-count">${n || ""}</span></button>`;
      })
      .join("");
    root.querySelector("#sideRecent").innerHTML = RECENT.map((id) => ITEMS.find((x) => x.id === id))
      .filter(Boolean)
      .map((x) => `<button type="button" class="side-row" data-nav="item" data-id="${x.id}">${sourceMark(x.src)}<span class="side-name">${esc(x.title)}</span></button>`)
      .join("");
  }

  function setCurrent(type, id) {
    root.querySelectorAll("[data-nav]").forEach((r) => {
      const on = r.dataset.nav === type && (r.dataset.id || "") === (id || "");
      r.classList.toggle("is-current", on);
      on ? r.setAttribute("aria-current", "page") : r.removeAttribute("aria-current");
    });
  }

  // 見出しの開け閉め（次に開いたときも覚えておく）
  root.querySelectorAll("[data-toggle]").forEach((label) => {
    const group = document.getElementById(label.dataset.toggle);
    if (!group) return;
    const apply = (open) => {
      label.setAttribute("aria-expanded", String(open));
      group.hidden = !open;
    };
    apply(!folded.has(group.id));
    label.addEventListener("click", () => {
      const open = label.getAttribute("aria-expanded") !== "true";
      apply(open);
      open ? folded.delete(group.id) : folded.add(group.id);
      writeFolded(folded);
    });
  });

  root.addEventListener("click", (e) => {
    const row = e.target.closest("[data-nav]");
    if (!row) return;
    // 設定はアプリの上に開く小窓なので、いまの場所は変えない
    if (row.dataset.nav !== "settings") setCurrent(row.dataset.nav, row.dataset.id);
    onSelect?.({ type: row.dataset.nav, id: row.dataset.id || null });
  });

  // + で新しいプロジェクト。プロジェクトを右クリックすると、メニュー（そこから名前・色・アイコンを直す小窓へ）
  root.querySelector("#sideAddProject")?.addEventListener("click", (e) => onEditProject?.(null, e.currentTarget));
  root.addEventListener("contextmenu", (e) => {
    const row = e.target.closest('[data-nav="project"]');
    if (!row) return;
    e.preventDefault();
    onProjectMenu?.(row.dataset.id, row, e.clientX, e.clientY);
  });

  renderCounts();
  setCurrent("inbox");
  return { renderCounts, setCurrent };
}
