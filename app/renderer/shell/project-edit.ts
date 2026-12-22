// プロジェクトを作る・直す小窓と、右クリックのメニュー
// - + と設定の Edit からは、すぐ小窓。サイドバーのプロジェクトを右クリックすると、先にメニュー（New thread here・Rename… など）
// - 小窓は名前・色・アイコン・フォルダ（エージェントが作業する場所。いくつでも。新しく作ることもできる）。Save で反映、Cancel・Esc・外を押すとやめる
// - 見た目はほかのメニューと同じ部品（.ak-menu）
import { ITEMS, PROJECTS } from "../data/demo";
import { esc, inputAt, near, need, targetOf } from "./dom";
import { PROJ_COLORS, PROJ_ICONS, projMark } from "./project-mark";

const ARCH =
  '<svg viewBox="0 0 16 16"><rect x="2.5" y="3" width="11" height="3" rx="1"/><path d="M3.5 6v6.5h9V6M6.5 8.5h3"/></svg>';
const W = 300;
const cap = (k: string): string => k.charAt(0).toUpperCase() + k.slice(1);
const XS = '<svg viewBox="0 0 16 16"><path d="M5 5l6 6M11 5l-6 6"/></svg>';
const PLUS = '<svg viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9"/></svg>';
// 新しいプロジェクトの色は、8色を順番に
const nextColor = (): string =>
  PROJ_COLORS[Object.keys(PROJECTS).length % PROJ_COLORS.length] ?? PROJ_COLORS[0];
// 新しいフォルダの名前（英数字だけにする。日本語の名前なら new-project）
const slugOf = (n: string): string =>
  n
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// app：位置の基準にするアプリの枠。onChange()：プロジェクトが増えた・変わったとき
// onNewThread(id)：メニューの New thread here。toastLayer：アーカイブしたときの知らせ
export interface ProjectEditorOptions {
  app: HTMLElement;
  toastLayer: HTMLElement;
  onChange: (id: string) => void;
  onNewThread: (id: string) => void;
}
type Focus = "name" | "look" | "folder";
export interface ProjectEditor {
  open: (o?: { id?: string | null; anchor?: HTMLElement | null; focus?: Focus }) => void;
  openMenu: (o: { id: string; anchor: HTMLElement | null; x: number; y: number }) => void;
  close: () => void;
  isOpen: () => boolean;
}
interface DraftProject {
  id: string | null;
  name: string;
  color: string;
  icon: string;
  folders: { path: string; isNew?: boolean }[];
  // 新しく作るフォルダを、GitHub にも作る
  gh: boolean;
}
export function initProjectEditor({
  app,
  onChange,
  onNewThread,
  toastLayer
}: ProjectEditorOptions): ProjectEditor {
  const layer = document.createElement("div");
  layer.className = "pe-layer";
  app.append(layer);
  let st: DraftProject | null = null; // 書きかけ
  let anchor: HTMLElement | null = null;
  let ctx: { id: string } | null = null; // 右クリックのメニュー

  const isOpen = (): boolean => !!st || !!ctx;

  const nameInput = (): HTMLInputElement | null => layer.querySelector<HTMLInputElement>("[data-pe-name]");

  // ---------- 右クリックのメニュー ----------
  const openMenu: ProjectEditor["openMenu"] = ({ id, anchor: a, x, y }) => {
    close();
    ctx = { id };
    anchor = a;
    anchor?.classList.add("is-editing");
    const unread = ITEMS.some((t) => t.proj === id && t.state === "decide" && t.unread);
    const item = (act: string, name: string, off = false): string =>
      `<button type="button" class="ak-mi" role="menuitem" data-pe-act="${act}"${off ? " disabled" : ""}>${name}</button>`;
    layer.innerHTML = `<div class="ak-menu pe-ctx is-new" role="menu" aria-label="${esc(PROJECTS[id]?.name ?? "")}">
      ${item("thread", "New thread here")}${item("read", "Mark all as read", !unread)}
      <div class="hr"></div>
      ${item("rename", "Rename…")}${item("look", "Color and icon…")}${item("folder", "Folder…")}
      <div class="hr"></div>
      ${item("archive", "Archive")}
    </div>`;
    const box = need(layer, ".pe-ctx");
    const ar = app.getBoundingClientRect();
    const k = ar.width / app.offsetWidth || 1;
    let left = (x - ar.left) / k + 2,
      top = (y - ar.top) / k + 2;
    if (left + box.offsetWidth > app.offsetWidth - 8) left = app.offsetWidth - box.offsetWidth - 8;
    if (top + box.offsetHeight > app.offsetHeight - 8) top = Math.max(8, top - box.offsetHeight - 4);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    box.querySelector<HTMLElement>("[data-pe-act]:not(:disabled)")?.focus({ preventScroll: true });
  };
  function menuAct(act: string): void {
    if (!ctx) return;
    const id = ctx.id,
      a = anchor;
    if (act === "rename" || act === "look" || act === "folder")
      return open({ id, anchor: a, focus: act === "rename" ? "name" : act });
    close();
    if (act === "thread") return onNewThread(id);
    if (act === "read") {
      ITEMS.forEach((t) => {
        if (t.proj === id) t.unread = false;
      });
      return onChange(id);
    }
    const p = PROJECTS[id];
    if (act === "archive" && p) {
      p.archived = true;
      onChange(id);
      toastLayer.innerHTML = `<div class="itm-toast"><b>Archived ${esc(p.name)}</b><div class="tr"><span>Restore it in Settings › Projects</span></div></div>`;
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toastLayer.innerHTML = "";
      }, 4000);
    }
  }
  let toastTimer = 0;

  // focus：name（はじめ）・look（色とアイコン）・folder。右クリックのメニューから来たときに、そこへ合わせる
  const open: ProjectEditor["open"] = ({ id = null, anchor: a, focus = "name" } = {}) => {
    ctx = null;
    const p = id ? PROJECTS[id] : null;
    st =
      id && p
        ? {
            id,
            name: p.name,
            color: p.color,
            icon: p.icon || "dot",
            folders: (p.folders || []).map((path) => ({ path })),
            gh: true
          }
        : { id: null, name: "", color: nextColor(), icon: "dot", folders: [], gh: true };
    anchor?.classList.remove("is-editing");
    anchor = a || null;
    anchor?.classList.add("is-editing");
    render(true);
    if (focus === "look") layer.querySelector<HTMLElement>("[data-pe-icon].is-on")?.focus();
    else if (focus === "folder") layer.querySelector<HTMLElement>("[data-pe-addf]")?.focus();
    else {
      const inp = nameInput();
      inp?.focus();
      inp?.select();
    }
  };
  function close(): void {
    st = null;
    ctx = null;
    anchor?.classList.remove("is-editing");
    anchor = null;
    layer.innerHTML = "";
  }

  function render(anim = false): void {
    const cur = st;
    if (!cur) return;
    const focused = document.activeElement === nameInput();
    layer.innerHTML = `<div class="ak-menu pe${anim ? " is-new" : ""}" role="dialog" aria-label="${cur.id ? "Edit project" : "New project"}">
      <div class="pe-top">${projMark(cur, "pe-mark")}<input class="pe-name" data-pe-name value="${esc(cur.name)}" placeholder="Project name" aria-label="Project name" autocomplete="off" spellcheck="false"></div>
      <h5>Color</h5>
      <div class="pe-sw">${PROJ_COLORS.map((c) => `<button type="button" class="${c === cur.color ? "is-on" : ""}" style="--c:${c}" data-pe-color="${c}" aria-label="Color ${c}"></button>`).join("")}</div>
      <h5>Icon</h5>
      <div class="pe-ics">${Object.entries(PROJ_ICONS)
        .map(
          ([k, svg]) =>
            `<button type="button" class="${k === cur.icon ? "is-on" : ""}" style="--c:${cur.color}" data-pe-icon="${k}" aria-label="${k === "dot" ? "No icon" : cap(k)}" title="${k === "dot" ? "No icon" : cap(k)}">${k === "dot" ? "<i></i>" : `<svg viewBox="0 0 16 16">${svg}</svg>`}</button>`
        )
        .join("")}</div>
      <h5>Folders <small>Where agents work</small></h5>
      <div class="pe-fl">
        ${cur.folders.length ? cur.folders.map((f, i) => `<div class="pe-folder"><span>${esc(f.path)}</span>${f.isNew ? '<em class="pe-new">New</em>' : ""}<button type="button" class="x" data-pe-rmf="${i}" aria-label="Remove" title="Remove">${XS}</button></div>`).join("") : '<div class="pe-folder"><span class="is-none">Not set</span></div>'}
        <div class="pe-fadd"><button type="button" data-pe-addf>${PLUS}Add folder…</button><button type="button" data-pe-newf>${PLUS}Create new…</button></div>
        ${cur.folders.some((f) => f.isNew) ? `<button type="button" class="pe-gh${cur.gh ? " is-on" : ""}" data-pe-gh role="checkbox" aria-checked="${cur.gh}"><i></i>Also create on GitHub<small>Private</small></button>` : ""}
      </div>
      <div class="hr"></div>
      <div class="pe-foot">${cur.id ? `<button type="button" class="pe-arch" data-pe-archive>${ARCH}Archive</button>` : ""}<span class="grow"></span><button type="button" class="pe-btn" data-pe-cancel>Cancel</button><button type="button" class="pe-btn is-pri" data-pe-save${cur.name.trim() ? "" : " disabled"}>${cur.id ? "Save" : "Create"}</button></div>
    </div>`;
    place();
    if (focused) {
      const i = nameInput();
      i?.focus();
      i?.setSelectionRange(i.value.length, i.value.length);
    }
  }

  // アプリが縮めて表示されていても合うように、アプリの枠を基準に置く
  function place(): void {
    const box = layer.querySelector<HTMLElement>(".pe");
    if (!box || !anchor) return;
    const ar = app.getBoundingClientRect();
    const k = ar.width / app.offsetWidth || 1;
    const r = anchor.getBoundingClientRect();
    const appW = app.offsetWidth,
      appH = app.offsetHeight;
    let left = (r.right - ar.left) / k + 8;
    let top = (r.top - ar.top) / k - 6;
    if (left + W > appW - 8) {
      left = (r.right - ar.left) / k - W;
      top = (r.bottom - ar.top) / k + 6;
    }
    top = Math.max(8, Math.min(top, appH - box.offsetHeight - 8));
    box.style.left = `${Math.max(8, left)}px`;
    box.style.top = `${top}px`;
  }

  function save(): void {
    if (!st?.name.trim()) return;
    const id = st.id ?? `p${Date.now()}`;
    const made = st.folders.filter((f) => f.isNew).map((f) => f.path);
    const gh = st.gh;
    const old = PROJECTS[id],
      next = {
        name: st.name.trim(),
        color: st.color,
        icon: st.icon === "dot" ? null : st.icon,
        folders: st.folders.map((f) => f.path)
      };
    if (old) Object.assign(old, next);
    else PROJECTS[id] = next;
    close();
    // 新しく作ったフォルダ（git の準備まで）。GitHub にも作るなら非公開で
    if (made[0]) {
      toastLayer.innerHTML = `<div class="itm-toast"><b>Created ${esc(made[0])}</b><div class="tr"><span>${gh ? "Also on GitHub · Private" : "Ready to use with Git"}</span></div></div>`;
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toastLayer.innerHTML = "";
      }, 4000);
    }
    onChange(id);
  }

  layer.addEventListener("click", (e) => {
    const b = near(e, "button");
    if (b && ctx && b.dataset.peAct) return menuAct(b.dataset.peAct);
    if (!b || !st) return;
    if (b.dataset.peColor) {
      st.color = b.dataset.peColor;
      return render();
    }
    if (b.dataset.peIcon) {
      st.icon = b.dataset.peIcon;
      return render();
    }
    // デモ：本物は Mac のフォルダ選びが開く（Add）／名前と場所を決めて作る（Create）
    if (b.hasAttribute("data-pe-addf")) {
      st.folders.push({ path: `~/Developer/folder-${st.folders.length + 1}` });
      return render();
    }
    if (b.hasAttribute("data-pe-newf")) {
      st.folders.push({ path: `~/Developer/${slugOf(st.name) || "new-project"}`, isNew: true });
      return render();
    }
    if (b.dataset.peRmf !== undefined) {
      st.folders.splice(Number(b.dataset.peRmf), 1);
      return render();
    }
    if (b.hasAttribute("data-pe-gh")) {
      st.gh = !st.gh;
      return render();
    }
    if (b.hasAttribute("data-pe-cancel")) return close();
    if (b.hasAttribute("data-pe-save")) return save();
    if (b.hasAttribute("data-pe-archive")) {
      const id = st.id,
        p = id && PROJECTS[id];
      if (!p) return;
      p.archived = true;
      close();
      onChange(id);
    }
  });
  layer.addEventListener("input", (e) => {
    const t = inputAt(e, "[data-pe-name]");
    if (!t || !st) return;
    st.name = t.value;
    const b = layer.querySelector<HTMLButtonElement>("[data-pe-save]");
    if (b) b.disabled = !st.name.trim();
  });
  // 開いているあいだの Esc・Enter はここで受ける（後ろの画面や設定には渡さない）
  document.addEventListener(
    "keydown",
    (e) => {
      if (ctx) {
        // メニュー：↑↓ で選び、↵ で決める、Esc で閉じる
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
          return;
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          const L = [...layer.querySelectorAll<HTMLElement>("[data-pe-act]:not(:disabled)")];
          const i = L.findIndex((b) => b === document.activeElement);
          L[(i + (e.key === "ArrowDown" ? 1 : -1) + L.length) % L.length]?.focus();
          return;
        }
        const act =
          document.activeElement instanceof HTMLElement ? document.activeElement.dataset.peAct : undefined;
        if (e.key === "Enter" && act) {
          e.preventDefault();
          e.stopPropagation();
          menuAct(act);
        } else e.stopPropagation();
        return;
      }
      if (!st || e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "Enter" && inputAt(e, "[data-pe-name]")) {
        e.preventDefault();
        e.stopPropagation();
        save();
      }
    },
    true
  );
  // 外を押すと、やめる
  document.addEventListener("pointerdown", (e) => {
    if (isOpen() && !layer.contains(targetOf(e)) && !(st && anchor?.contains(targetOf(e)))) close();
  });

  return { open, openMenu, close, isOpen };
}
