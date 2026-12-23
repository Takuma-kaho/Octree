// プロジェクトを作る・直す小窓と、右クリックのメニュー
// - + と設定の Edit からは、すぐ小窓。サイドバーのプロジェクトを右クリックすると、先にメニュー（New thread here・Rename… など）
// - 小窓は名前・色・アイコン・フォルダ（エージェントが作業する場所。いくつでも。新しく作ることもできる）。Save で反映、Cancel・Esc・外を押すとやめる
// - 見た目はほかのメニューと同じ部品（.ak-menu）
import { once, store } from "../store";
import { esc, inputAt, near, need, targetOf } from "./dom";
import { failed } from "./failure";
import { onKeys } from "./front";
import { whenTyped } from "./paint";
import { press, wrote } from "./send";
import { PROJ_COLORS, PROJ_ICONS, projMark, safeColor } from "./project-mark";
import { toast } from "./toast";
import { tries } from "./tries";

const ARCH =
  '<svg viewBox="0 0 16 16"><rect x="2.5" y="3" width="11" height="3" rx="1"/><path d="M3.5 6v6.5h9V6M6.5 8.5h3"/></svg>';
const W = 300;
const cap = (k: string): string => k.charAt(0).toUpperCase() + k.slice(1);
const XS = '<svg viewBox="0 0 16 16"><path d="M5 5l6 6M11 5l-6 6"/></svg>';
const PLUS = '<svg viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9"/></svg>';
// 新しいプロジェクトの色は、8色を順番に
export const nextColor = (n = store.data.projects.length): string =>
  PROJ_COLORS[n % PROJ_COLORS.length] ?? PROJ_COLORS[0];
// 新しいフォルダの名前（英数字だけにする。日本語の名前なら new-project）
const slugOf = (n: string): string =>
  n
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// app：位置の基準にするアプリの枠。onNewThread(id)：メニューの New thread here
export interface ProjectEditorOptions {
  app: HTMLElement;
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
export function initProjectEditor({ app, onNewThread }: ProjectEditorOptions): ProjectEditor {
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
    const unread = store
      .listed()
      .some((t) => t.project_id === id && t.state === "needs_decision" && t.unread);
    const item = (act: string, name: string, off = false): string =>
      `<button type="button" class="ak-mi" role="menuitem" data-pe-act="${act}"${off ? " disabled" : ""}>${name}</button>`;
    layer.innerHTML = `<div class="ak-menu pe-ctx is-new" role="menu" aria-label="${esc(store.project(id)?.name ?? "")}">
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
    const name = store.project(id)?.name ?? "";
    if (act === "read") void store.call("mark_project_read", { project_id: id }).catch(failed(name));
    if (act === "archive") void archive(id, true);
  }
  // tell：右クリックのメニューからだけ、戻し方を知らせる
  async function archive(id: string, tell = false): Promise<void> {
    const name = store.project(id)?.name ?? "";
    try {
      const done = await once(`archive:${id}`, () => store.call("archive_project", { project_id: id }));
      if (done && tell) toast(`Archived ${name}`, "Restore it in Settings › Projects");
      if (done && !tell) close();
    } catch (error) {
      failed(name)(error);
    }
  }

  // focus：name（はじめ）・look（色とアイコン）・folder。右クリックのメニューから来たときに、そこへ合わせる
  const open: ProjectEditor["open"] = ({ id = null, anchor: a, focus = "name" } = {}) => {
    ctx = null;
    const p = store.project(id);
    st = p
      ? {
          id: p.id,
          name: p.name,
          color: p.color,
          icon: p.icon,
          folders: p.folders.map(({ path }) => ({ path })),
          gh: true
        }
      : { id: null, name: "", color: nextColor(), icon: "dot", folders: [], gh: true };
    // 前に開いたときの番号は、アプリを開き直したあとにも残っている
    tries.forget(keyOf(st));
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
    if (st) tries.forget(keyOf(st));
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
            `<button type="button" class="${k === cur.icon ? "is-on" : ""}" style="--c:${safeColor(cur.color)}" data-pe-icon="${k}" aria-label="${k === "dot" ? "No icon" : cap(k)}" title="${k === "dot" ? "No icon" : cap(k)}">${k === "dot" ? "<i></i>" : `<svg viewBox="0 0 16 16">${svg}</svg>`}</button>`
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

  // 新しいフォルダを先に作り、できた場所でプロジェクトを残す。途中でだめなら、小窓は開いたまま
  // 残すのは、押したときのもの。待っているあいだに直していたら、小窓を閉じずに、続きの直しにする
  const keyOf = (p: DraftProject): string => `project:${p.id ?? "new"}`;
  // 名前もフォルダも消したら、次に書くものは別のプロジェクト
  const noteChange = (p: DraftProject): void =>
    wrote(keyOf(p), { text: p.name, refs: [] }, p.folders.length > 0);
  async function save(): Promise<void> {
    const cur = st;
    if (!cur?.name.trim()) return;
    const sent = press({
        key: keyOf(cur),
        read: () => ({ text: cur.name, refs: [] }),
        write: () => {}
      }),
      { id, color, icon } = cur,
      name = cur.name.trim(),
      folders = [...cur.folders];
    const look = (): unknown[] => [cur.name, cur.color, cur.icon, cur.folders.length, ...cur.folders];
    const before = look(),
      changed = (): boolean => look().length !== before.length || look().some((x, i) => x !== before[i]);
    const redraw = (): void => whenTyped(() => st === cur && render());
    const made: string[] = [];
    try {
      for (const f of folders) {
        if (!f.isNew) continue;
        const { path } = await store.call("create_folder", {
          name: f.path.split("/").pop() ?? "",
          github: cur.gh
        });
        // もう作ったので、次に Save を押したときに、もう一度は作らない
        f.path = path;
        f.isNew = false;
        made.push(path);
      }
    } catch {
      redraw();
      return void toast(name, "Couldn’t create the folder");
    }
    try {
      const out = await sent.send("save_project", () => ({
        id,
        name,
        color,
        icon,
        folders: folders.map((f) => f.path)
      }));
      // 待っているあいだに全部消して書き直していたら、これから作る別のもの
      const other = sent.rewritten && !id;
      if (st === cur && !changed() && !other) close();
      else if (out && !other) cur.id = out.project.id;
      redraw();
    } catch (error) {
      redraw();
      return failed(name)(error);
    }
    // 新しく作ったフォルダ（git の準備まで）。GitHub にも作るなら非公開で
    if (made[0]) toast(`Created ${made[0]}`, cur.gh ? "Also on GitHub · Private" : "Ready to use with Git");
  }
  const saveOnce = (): void => void once("project", save);
  // Mac のフォルダ選びを開く。やめたら何もしない
  async function addFolder(): Promise<void> {
    const cur = st;
    const picked = await once("folder", () => store.call("choose_folder", {})).catch(() => undefined);
    if (!cur || st !== cur || !picked?.path) return;
    if (!cur.folders.some((f) => f.path === picked.path)) cur.folders.push({ path: picked.path });
    whenTyped(() => st === cur && render());
  }
  // 同じ名前のフォルダを2つ作らないように、後ろに番号を付ける
  function newFolder(cur: DraftProject): string {
    const base = `~/Developer/${slugOf(cur.name) || "new-project"}`;
    let path = base;
    for (let n = 2; cur.folders.some((f) => f.path === path); n++) path = `${base}-${n}`;
    return path;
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
    if (b.hasAttribute("data-pe-addf")) return void addFolder();
    if (b.hasAttribute("data-pe-newf")) {
      st.folders.push({ path: newFolder(st), isNew: true });
      return render();
    }
    if (b.dataset.peRmf !== undefined) {
      st.folders.splice(Number(b.dataset.peRmf), 1);
      noteChange(st);
      return render();
    }
    if (b.hasAttribute("data-pe-gh")) {
      st.gh = !st.gh;
      return render();
    }
    if (b.hasAttribute("data-pe-cancel")) return close();
    if (b.hasAttribute("data-pe-save")) return saveOnce();
    if (b.hasAttribute("data-pe-archive") && st.id) void archive(st.id);
  });
  layer.addEventListener("input", (e) => {
    const t = inputAt(e, "[data-pe-name]");
    if (!t || !st) return;
    st.name = t.value;
    noteChange(st);
    const b = layer.querySelector<HTMLButtonElement>("[data-pe-save]");
    if (b) b.disabled = !st.name.trim();
  });
  // 開いているあいだの Esc・Enter はここで受ける
  onKeys("project", (e) => {
    if (e.key === "Escape") close();
    else if (ctx && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      // メニュー：↑↓ で選び、↵ で決める（フォーカスのあるボタンを押す）
      const L = [...layer.querySelectorAll<HTMLElement>("[data-pe-act]:not(:disabled)")];
      const i = L.findIndex((b) => b === document.activeElement);
      L[(i + (e.key === "ArrowDown" ? 1 : -1) + L.length) % L.length]?.focus();
    } else if (st && e.key === "Enter" && inputAt(e, "[data-pe-name]")) saveOnce();
    else return;
    e.preventDefault();
  });
  // 外を押すと、やめる
  document.addEventListener("pointerdown", (e) => {
    if (isOpen() && !layer.contains(targetOf(e)) && !(st && anchor?.contains(targetOf(e)))) close();
  });

  return { open, openMenu, close, isOpen };
}
