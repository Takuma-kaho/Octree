// プロジェクトを変える。右クリックか、設定の ⋯ のメニューから、それぞれ別の部品を開く（画面レイアウト P09）
// - 名前：その行の名前の上に、入力欄を重ねる。色とアイコン：行の横のポップアップ。フォルダ：真ん中の小窓
// - どれも、変えたらすぐ残す。保存のボタンはない
import type { OpInput } from "@shared/ops";
import { once, store } from "../store";
import { IC as BASE_IC, ic } from "./agent-ui";
import { esc, must, near, need, targetOf } from "./dom";
import { failText } from "./failure";
import { folderHtml } from "./folder-path";
import { onKeys } from "./front";
import { paint, repaint, whenTyped } from "./paint";
import { onePress } from "./press";
import { PROJ_COLORS, PROJ_ICONS, safeColor } from "./project-mark";
import { toast } from "./toast";

export const IC = {
  ...BASE_IC,
  folder: ic(must(PROJ_ICONS.folder, "folder icon")),
  pen: ic(must(PROJ_ICONS.pen, "pen icon")),
  look: ic(must(PROJ_ICONS.star, "star icon")),
  arch: ic('<rect x="2.5" y="3" width="11" height="3" rx="1"/><path d="M3.5 6v6.5h9V6M6.5 8.5h3"/>'),
  read: ic('<path d="M3.5 8.5l3 3 6-7"/>')
};
const cap = (k: string): string => k.charAt(0).toUpperCase() + k.slice(1);
// 新しいプロジェクトの色は、8色を順番に
export const nextColor = (n = store.data.projects.length): string =>
  PROJ_COLORS[n % PROJ_COLORS.length] ?? PROJ_COLORS[0];

// プロジェクトの小窓や設定を重ねたまま変えるので、知らせもその上に出し、Z も効かせる
export const tell = (title: string, status = "", undo?: () => void) =>
  toast(title, status, {
    over: true,
    wrap: true,
    ...(undo && {
      button: '<button type="button" data-undo><kbd>Z</kbd>Put back</button>',
      line: true,
      undo
    })
  });
export const refused =
  (name: string) =>
  (error: unknown): void =>
    void tell(name, failText(error));

// 真ん中に出す小窓。周りか × を押すと閉じる
export const dialogHtml = (title: string, body: string, { still = false, back = false } = {}): string =>
  `<div class="pe-scrim${still ? " is-static" : ""}" data-pe-close><div class="pe-dlg" role="dialog" aria-modal="true" aria-label="${title}"><div class="st-dlg-h">${back ? `<button type="button" class="st-ib" data-pe-back aria-label="Back" title="Back">${ic('<path d="M10 3.5 5.5 8l4.5 4.5"/>')}</button>` : ""}<b>${title}</b><button type="button" class="st-ib" data-pe-close aria-label="Close" title="Close">${IC.x}</button></div>${body}</div></div>`;
export const closes = (e: Event): boolean =>
  !!targetOf(e)?.matches(".pe-scrim") || !!near(e, "button[data-pe-close]");

// app：位置の基準にするアプリの枠。onNewThread(id)：メニューの New thread here
export interface ProjectEditorOptions {
  app: HTMLElement;
  onNewThread: (id: string) => void;
}
// どの一覧の行から開いたか。描き直すと部品は入れ替わるので、いつも ID で探す
type Place = "sidebar" | "settings";
export interface ProjectEditor {
  // at：右クリックした場所か、押したボタン
  openMenu: (id: string, place: Place, at: { x: number; y: number } | HTMLElement) => void;
}
type Changes = OpInput<"update_project">["changes"];
type Part = "menu" | "name" | "look" | "folder";
interface Open {
  id: string;
  place: Place;
  part: Part;
  // 色とアイコンは、答えを待たずに、押したものを見せる
  look: { color: string; icon: string };
}
export function initProjectEditor({ app, onNewThread }: ProjectEditorOptions): ProjectEditor {
  const layer = document.createElement("div");
  layer.className = "pe-layer";
  app.append(layer);
  let st: Open | null = null;

  // ---------- 変える ----------
  // 続けて変えたときは、前の答えを待ってから次を送る。いつも、最後に押したものになる
  const lines = new Map<string, Promise<unknown>>();
  // 答えを待っているあいだの、色とアイコン。開き直しても、最後に押したものを見せる
  const picked = new Map<string, Open["look"]>();
  function change(id: string, make: () => Changes): Promise<unknown> {
    const work = (lines.get(id) ?? Promise.resolve())
      .catch(() => {})
      .then(() => store.call("update_project", { project_id: id, changes: make() }));
    lines.set(id, work);
    return work.finally(() => lines.get(id) === work && lines.delete(id));
  }
  const nameOf = (id: string): string => store.project(id)?.name ?? "";
  const foldersOf = (id: string): string[] => store.project(id)?.folders.map((f) => f.path) ?? [];

  async function archive(id: string): Promise<void> {
    const name = nameOf(id);
    try {
      if (!(await once(`project:${id}`, () => store.call("archive_project", { project_id: id })))) return;
      const shown = tell(`Archived ${name}`, "", () => {
        void once(`project:${id}`, () => store.call("restore_project", { project_id: id })).then(
          (out) => out && shown.close(),
          refused(name)
        );
      });
    } catch (error) {
      refused(name)(error);
    }
  }
  function look(part: Partial<Open["look"]>): void {
    const cur = st;
    if (!cur) return;
    const { id, look: now } = cur;
    Object.assign(now, part);
    picked.set(id, now);
    draw();
    void change(id, () => part)
      .catch(refused(nameOf(id)))
      .then(() => {
        // あとから押したものが、まだ残っていれば、そちらを待つ
        if (lines.has(id)) return;
        picked.delete(id);
        const p = store.project(id);
        if (p) Object.assign(now, { color: p.color, icon: p.icon });
        draw();
      });
  }
  async function addFolder({ id }: Open): Promise<void> {
    try {
      const path = (await once("folder", () => store.call("choose_folder", {})))?.path;
      if (path && !foldersOf(id).includes(path))
        await change(id, () => ({ folders: [...foldersOf(id).filter((p) => p !== path), path] }));
    } catch (error) {
      refused(nameOf(id))(error);
    }
  }
  function removeFolder({ id }: Open, path: string): void {
    const at = foldersOf(id).indexOf(path),
      // 外すと、同じ場所に次の行が来る
      done = onePress();
    if (at < 0) return done();
    change(id, () => ({ folders: foldersOf(id).filter((p) => p !== path) }))
      .then(
        () => {
          const shown = tell(`Removed ${path.split("/").pop() || path}`, "", () => {
            change(id, () => ({
              folders: foldersOf(id)
                .filter((p) => p !== path)
                .toSpliced(at, 0, path)
            })).then(() => shown.close(), refused(nameOf(id)));
          });
        },
        refused(nameOf(id))
      )
      .finally(done);
  }

  // ---------- 描く ----------
  function menuHtml({ id, place }: Open): string {
    const item = (act: string, icon: string, name: string, off = false): string =>
      `<button type="button" class="ak-mi" role="menuitem" data-pe-act="${act}"${off ? " disabled" : ""}>${icon}<span class="tx">${name}</span></button>`;
    const unread = store
      .listed()
      .some((t) => t.project_id === id && t.state === "needs_decision" && t.unread);
    return `<div class="ak-menu pe-pop pe-ctx is-new" role="menu" aria-label="${esc(nameOf(id))}">${
      place === "sidebar"
        ? `${item("thread", IC.plus, "New thread here")}${item("read", IC.read, "Mark all as read", !unread)}<div class="hr"></div>`
        : ""
    }${item("name", IC.pen, "Rename")}${item("look", IC.look, "Color and icon")}${item("folder", IC.folder, "Folders")}<div class="hr"></div>${item("archive", IC.arch, "Archive")}</div>`;
  }
  const lookHtml = ({ look: { color, icon } }: Open): string =>
    `<div class="ak-menu pe-pop pe-look is-new" role="dialog" aria-label="Color and icon"><div class="pe-sw">${PROJ_COLORS.map((c) => `<button type="button" class="${c === color ? "is-on" : ""}" aria-pressed="${c === color}" style="--c:${c}" data-pe-color="${c}" aria-label="Color ${c}"></button>`).join("")}</div><div class="pe-ics">${Object.entries(
      PROJ_ICONS
    )
      .map(([k, svg]) => {
        const name = k === "dot" ? "No icon" : cap(k);
        return `<button type="button" class="${k === icon ? "is-on" : ""}" aria-pressed="${k === icon}" style="--c:${safeColor(color)}" data-pe-icon="${k}" aria-label="${name}" title="${name}">${svg ? `<svg viewBox="0 0 16 16">${svg}</svg>` : "<i></i>"}</button>`;
      })
      .join("")}</div></div>`;
  const folderDialog = ({ id }: Open): string =>
    dialogHtml(
      `Folders in ${esc(nameOf(id))}`,
      `<div class="st-dlg-b">${
        foldersOf(id)
          .map(
            (path) =>
              `<div class="pe-folder" data-key="${esc(path)}">${IC.folder}${folderHtml(path)}<button type="button" class="st-ib" data-pe-rmf="${esc(path)}" aria-label="Remove" title="Remove">${IC.x}</button></div>`
          )
          .join("") || '<div class="pe-none">No folder yet</div>'
      }<button type="button" class="st-btn is-sm" data-pe-addf>${IC.plus}Add folder</button></div>`
    );

  function draw(fresh = false): void {
    if (!st) return;
    if (!store.project(st.id)) return close();
    if (st.part === "folder") (fresh ? paint : repaint)(layer, folderDialog(st));
    else if (st.part === "look") (fresh ? paint : repaint)(layer, lookHtml(st));
    // フォーカスのあった行がなくなったら、次に押すものへ
    if (st.part === "folder" && !layer.contains(document.activeElement))
      need(layer, "[data-pe-addf]").focus({ preventScroll: true });
  }
  const rowOf = ({ id, place }: Open): HTMLElement | null =>
    document.querySelector<HTMLElement>(
      place === "sidebar"
        ? `#sideProjects [data-id="${CSS.escape(id)}"]`
        : `#settings [data-st-row="proj-${CSS.escape(id)}"]`
    );
  // アプリが縮めて表示されていても合うように、アプリの枠を基準に置く
  function inApp(r: { left: number; top: number }): { x: number; y: number } {
    const ar = app.getBoundingClientRect(),
      k = ar.width / app.offsetWidth || 1;
    return { x: (r.left - ar.left) / k, y: (r.top - ar.top) / k };
  }
  // x・y に置く。下と右にはみ出すなら、内側へ
  function put(x: number, y: number): void {
    const box = need(layer, ".pe-pop");
    box.style.left = `${Math.max(8, Math.min(x, app.offsetWidth - box.offsetWidth - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(y, app.offsetHeight - box.offsetHeight - 8))}px`;
  }
  // 名前の入力欄は名前の上に、色とアイコンは行の横に、付いていく
  function follow(): void {
    if (!st || (st.part !== "name" && st.part !== "look")) return;
    const row = rowOf(st);
    if (!row) return close();
    row.classList.add("is-editing");
    const r = row.getBoundingClientRect();
    if (st.part === "look") {
      const at = st.place === "sidebar" ? null : row.querySelector("[data-st-proj]");
      const b = at?.getBoundingClientRect();
      const { x, y } = inApp(b ? { left: b.right, top: b.bottom } : { left: r.right, top: r.top });
      return b ? put(x - need(layer, ".pe-pop").offsetWidth, y + 6) : put(x + 8, y - 6);
    }
    const name = need(row, ".side-name, .st-tt"),
      input = need(layer, "[data-pe-name]");
    const n = name.getBoundingClientRect(),
      { x, y } = inApp({ left: n.left, top: (n.top + n.bottom) / 2 }),
      end = st.place === "sidebar" ? inApp({ left: r.right, top: 0 }).x - 6 : x + name.offsetWidth;
    Object.assign(input.style, {
      left: `${x - 7}px`,
      top: `${y - input.offsetHeight / 2}px`,
      width: `${Math.min(end - x + 7, 320)}px`,
      font: getComputedStyle(name).font
    });
  }

  function show(id: string, place: Place, part: Part): void {
    close();
    const p = store.project(id);
    if (!p) return;
    st = { id, place, part, look: picked.get(id) ?? { color: p.color, icon: p.icon } };
    if (part === "menu") paint(layer, menuHtml(st));
    else if (part === "name")
      paint(
        layer,
        `<input class="pe-name" data-pe-name value="${esc(p.name)}" aria-label="Project name" autocomplete="off" spellcheck="false">`
      );
    else draw(true);
    follow();
    if (part === "name") need<HTMLInputElement>(layer, "[data-pe-name]").select();
    else if (part !== "folder")
      layer
        .querySelector<HTMLElement>("[data-pe-act]:not(:disabled), .is-on")
        ?.focus({ preventScroll: true });
  }
  // 続けて押した2回目を、後ろの画面に届かせない（次の Enter が、開いている案件を決めてしまう）。
  // toggle：同じボタンで閉じた。すぐにまた開ける
  function close(toggle = false): void {
    if (st && !toggle) onePress()();
    st = null;
    document
      .querySelectorAll("#sideProjects .is-editing, #settings .is-editing")
      .forEach((x) => x.classList.remove("is-editing"));
    layer.replaceChildren();
  }
  // 空なら、元のまま。変換の途中なら、確定した文字で
  function rename(): void {
    const cur = st;
    whenTyped(() => {
      if (!cur || st !== cur) return;
      const name = need<HTMLInputElement>(layer, "[data-pe-name]").value.trim(),
        was = nameOf(cur.id);
      close();
      if (name && name !== was) change(cur.id, () => ({ name })).catch(refused(was));
    });
  }

  const openMenu: ProjectEditor["openMenu"] = (id, place, at) => {
    // 開いているあいだに同じボタンを押したら、閉じるだけ
    if (st?.part === "menu" && st.id === id && at instanceof HTMLElement) return close(true);
    show(id, place, "menu");
    if (!st) return;
    if (at instanceof HTMLElement) {
      at.classList.add("is-editing");
      const r = at.getBoundingClientRect(),
        { x, y } = inApp({ left: r.right, top: r.bottom });
      return put(x - need(layer, ".pe-pop").offsetWidth, y + 6);
    }
    rowOf(st)?.classList.add("is-editing");
    const { x, y } = inApp({ left: at.x, top: at.y });
    put(x + 2, y + 2);
  };

  // ---------- 操作 ----------
  layer.addEventListener("click", (e) => {
    if (!st) return;
    if (closes(e)) return close();
    const b = near(e, "button");
    if (!b) return;
    const { peAct: act, peColor: color, peIcon: icon, peRmf: path } = b.dataset;
    if (color) look({ color });
    else if (icon) look({ icon });
    else if (path !== undefined) removeFolder(st, path);
    else if (b.hasAttribute("data-pe-addf")) void addFolder(st);
    else if (act) {
      const { id, place } = st;
      if (act === "name" || act === "look" || act === "folder") return show(id, place, act);
      close();
      if (act === "thread") onNewThread(id);
      else if (act === "read")
        void store.call("mark_project_read", { project_id: id }).catch(refused(nameOf(id)));
      else if (act === "archive") void archive(id);
    }
  });
  onKeys("project", (e) => {
    if (!st) return;
    if (e.key === "Escape") close();
    else if (st.part === "name" && (e.key === "Enter" || e.key === "Tab")) rename();
    else if (st.part === "menu" && (e.key === "ArrowDown" || e.key === "ArrowUp"))
      step(layer, "[data-pe-act]:not(:disabled)", e.key === "ArrowDown" ? 1 : -1);
    else return;
    e.preventDefault();
  });
  // 外を押すと閉じる。名前は、そこまで書いたもので決める
  document.addEventListener("pointerdown", (e) => {
    const t = targetOf(e);
    if (!st || st.part === "folder" || layer.contains(t)) return;
    if (st.part === "name") rename();
    else if (!t?.closest("[data-st-proj].is-editing")) close();
  });
  document.addEventListener("scroll", follow, true);
  window.addEventListener("resize", follow);
  // ほかの画面が描き直してから
  store.on(() =>
    queueMicrotask(() => {
      draw();
      follow();
    })
  );

  return { openMenu };
}

// ↑↓ で、並んだボタンのフォーカスを動かす
export function step(root: HTMLElement, selector: string, by: 1 | -1): void {
  const L = [...root.querySelectorAll<HTMLElement>(selector)];
  const i = L.findIndex((b) => b === document.activeElement);
  L[i < 0 ? (by > 0 ? 0 : L.length - 1) : (i + by + L.length) % L.length]?.focus();
}
