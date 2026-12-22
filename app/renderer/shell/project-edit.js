// プロジェクトを作る・直す小窓と、右クリックのメニュー
// - + と設定の Edit からは、すぐ小窓。サイドバーのプロジェクトを右クリックすると、先にメニュー（New thread here・Rename… など）
// - 小窓は名前・色・アイコン・フォルダ（エージェントが作業する場所。いくつでも。新しく作ることもできる）。Save で反映、Cancel・Esc・外を押すとやめる
// - 見た目はほかのメニューと同じ部品（.ak-menu）
import { ITEMS, PROJECTS } from "../data/demo.js";
import { PROJ_COLORS, PROJ_ICONS, projMark } from "./project-mark.js";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const ARCH = '<svg viewBox="0 0 16 16"><rect x="2.5" y="3" width="11" height="3" rx="1"/><path d="M3.5 6v6.5h9V6M6.5 8.5h3"/></svg>';
const W = 300;
const cap = (k) => k[0].toUpperCase() + k.slice(1);
const XS = '<svg viewBox="0 0 16 16"><path d="M5 5l6 6M11 5l-6 6"/></svg>';
const PLUS = '<svg viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9"/></svg>';
// 新しいフォルダの名前（英数字だけにする。日本語の名前なら new-project）
const slugOf = (n) => n.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// app：位置の基準にするアプリの枠。onChange()：プロジェクトが増えた・変わったとき
// onNewThread(id)：メニューの New thread here。toastLayer：アーカイブしたときの知らせ
export function initProjectEditor({ app, onChange, onNewThread, toastLayer }) {
  const layer = document.createElement("div");
  layer.className = "pe-layer";
  app.append(layer);
  let st = null; // 書きかけ { id, name, color, icon, folders: [{ path, isNew }], gh }
  let anchor = null;
  let ctx = null; // 右クリックのメニュー { id, x, y }

  const isOpen = () => !!st || !!ctx;

  // ---------- 右クリックのメニュー ----------
  function openMenu({ id, anchor: a, x, y }) {
    close();
    ctx = { id, x, y };
    anchor = a || null;
    anchor?.classList.add("is-editing");
    const unread = ITEMS.some((t) => t.proj === id && t.state === "decide" && t.unread);
    const item = (act, name, off = false) => `<button type="button" class="ak-mi" role="menuitem" data-pe-act="${act}"${off ? " disabled" : ""}>${name}</button>`;
    layer.innerHTML = `<div class="ak-menu pe-ctx is-new" role="menu" aria-label="${esc(PROJECTS[id].name)}">
      ${item("thread", "New thread here")}${item("read", "Mark all as read", !unread)}
      <div class="hr"></div>
      ${item("rename", "Rename…")}${item("look", "Color and icon…")}${item("folder", "Folder…")}
      <div class="hr"></div>
      ${item("archive", "Archive")}
    </div>`;
    const box = layer.firstElementChild;
    const ar = app.getBoundingClientRect();
    const k = ar.width / app.offsetWidth || 1;
    let left = (x - ar.left) / k + 2, top = (y - ar.top) / k + 2;
    if (left + box.offsetWidth > app.offsetWidth - 8) left = app.offsetWidth - box.offsetWidth - 8;
    if (top + box.offsetHeight > app.offsetHeight - 8) top = Math.max(8, top - box.offsetHeight - 4);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    box.querySelector("[data-pe-act]:not(:disabled)")?.focus({ preventScroll: true });
  }
  function menuAct(act) {
    const id = ctx.id, a = anchor;
    if (act === "rename" || act === "look" || act === "folder") return open({ id, anchor: a, focus: act });
    close();
    if (act === "thread") return onNewThread?.(id);
    if (act === "read") { ITEMS.forEach((t) => { if (t.proj === id) t.unread = false; }); return onChange?.(id); }
    if (act === "archive") {
      PROJECTS[id].archived = true;
      onChange?.(id);
      if (toastLayer) {
        toastLayer.innerHTML = `<div class="itm-toast"><b>Archived ${esc(PROJECTS[id].name)}</b><div class="tr"><span>Restore it in Settings › Projects</span></div></div>`;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { toastLayer.innerHTML = ""; }, 4000);
      }
    }
  }
  let toastTimer = 0;

  // focus：name（はじめ）・look（色とアイコン）・folder。右クリックのメニューから来たときに、そこへ合わせる
  function open({ id = null, anchor: a, focus = "name" } = {}) {
    ctx = null;
    const p = id ? PROJECTS[id] : null;
    st = p
      ? { id, name: p.name, color: p.color, icon: p.icon || "dot", folders: (p.folders || []).map((path) => ({ path })), gh: true }
      : { id: null, name: "", color: PROJ_COLORS[Object.keys(PROJECTS).length % PROJ_COLORS.length], icon: "dot", folders: [], gh: true };
    anchor?.classList.remove("is-editing");
    anchor = a || null;
    anchor?.classList.add("is-editing");
    render(true);
    if (focus === "look") layer.querySelector("[data-pe-icon].is-on")?.focus();
    else if (focus === "folder") layer.querySelector("[data-pe-addf]")?.focus();
    else { const inp = layer.querySelector("[data-pe-name]"); inp?.focus(); inp?.select(); }
  }
  function close() {
    st = null;
    ctx = null;
    anchor?.classList.remove("is-editing");
    anchor = null;
    layer.innerHTML = "";
  }

  function render(anim = false) {
    if (!st) return;
    const keepName = layer.querySelector("[data-pe-name]");
    const focused = document.activeElement === keepName;
    layer.innerHTML = `<div class="ak-menu pe${anim ? " is-new" : ""}" role="dialog" aria-label="${st.id ? "Edit project" : "New project"}">
      <div class="pe-top">${projMark(st, "pe-mark")}<input class="pe-name" data-pe-name value="${esc(st.name)}" placeholder="Project name" aria-label="Project name" autocomplete="off" spellcheck="false"></div>
      <h5>Color</h5>
      <div class="pe-sw">${PROJ_COLORS.map((c) => `<button type="button" class="${c === st.color ? "is-on" : ""}" style="--c:${c}" data-pe-color="${c}" aria-label="Color ${c}"></button>`).join("")}</div>
      <h5>Icon</h5>
      <div class="pe-ics">${Object.entries(PROJ_ICONS).map(([k, svg]) => `<button type="button" class="${k === st.icon ? "is-on" : ""}" style="--c:${st.color}" data-pe-icon="${k}" aria-label="${k === "dot" ? "No icon" : cap(k)}" title="${k === "dot" ? "No icon" : cap(k)}">${k === "dot" ? "<i></i>" : `<svg viewBox="0 0 16 16">${svg}</svg>`}</button>`).join("")}</div>
      <h5>Folders <small>Where agents work</small></h5>
      <div class="pe-fl">
        ${st.folders.length ? st.folders.map((f, i) => `<div class="pe-folder"><span>${esc(f.path)}</span>${f.isNew ? '<em class="pe-new">New</em>' : ""}<button type="button" class="x" data-pe-rmf="${i}" aria-label="Remove" title="Remove">${XS}</button></div>`).join("") : '<div class="pe-folder"><span class="is-none">Not set</span></div>'}
        <div class="pe-fadd"><button type="button" data-pe-addf>${PLUS}Add folder…</button><button type="button" data-pe-newf>${PLUS}Create new…</button></div>
        ${st.folders.some((f) => f.isNew) ? `<button type="button" class="pe-gh${st.gh ? " is-on" : ""}" data-pe-gh role="checkbox" aria-checked="${st.gh}"><i></i>Also create on GitHub<small>Private</small></button>` : ""}
      </div>
      <div class="hr"></div>
      <div class="pe-foot">${st.id ? `<button type="button" class="pe-arch" data-pe-archive>${ARCH}Archive</button>` : ""}<span class="grow"></span><button type="button" class="pe-btn" data-pe-cancel>Cancel</button><button type="button" class="pe-btn is-pri" data-pe-save${st.name.trim() ? "" : " disabled"}>${st.id ? "Save" : "Create"}</button></div>
    </div>`;
    place();
    if (focused) { const i = layer.querySelector("[data-pe-name]"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  }

  // アプリが縮めて表示されていても合うように、アプリの枠を基準に置く
  function place() {
    const box = layer.firstElementChild;
    if (!box || !anchor) return;
    const ar = app.getBoundingClientRect();
    const k = ar.width / app.offsetWidth || 1;
    const r = anchor.getBoundingClientRect();
    const appW = app.offsetWidth, appH = app.offsetHeight;
    let left = (r.right - ar.left) / k + 8;
    let top = (r.top - ar.top) / k - 6;
    if (left + W > appW - 8) { left = (r.right - ar.left) / k - W; top = (r.bottom - ar.top) / k + 6; }
    top = Math.max(8, Math.min(top, appH - box.offsetHeight - 8));
    box.style.left = `${Math.max(8, left)}px`;
    box.style.top = `${top}px`;
  }

  function save() {
    if (!st?.name.trim()) return;
    let id = st.id;
    if (!id) { id = `p${Date.now()}`; PROJECTS[id] = {}; }
    const made = st.folders.filter((f) => f.isNew).map((f) => f.path);
    const gh = st.gh;
    Object.assign(PROJECTS[id], { name: st.name.trim(), color: st.color, icon: st.icon === "dot" ? null : st.icon, folders: st.folders.map((f) => f.path) });
    close();
    // 新しく作ったフォルダ（git の準備まで）。GitHub にも作るなら非公開で
    if (made.length) {
      toastLayer.innerHTML = `<div class="itm-toast"><b>Created ${esc(made[0])}</b><div class="tr"><span>${gh ? "Also on GitHub · Private" : "Ready to use with Git"}</span></div></div>`;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toastLayer.innerHTML = ""; }, 4000);
    }
    onChange?.(id);
  }

  layer.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b && ctx && b.dataset.peAct) return menuAct(b.dataset.peAct);
    if (!b || !st) return;
    if (b.dataset.peColor) { st.color = b.dataset.peColor; return render(); }
    if (b.dataset.peIcon) { st.icon = b.dataset.peIcon; return render(); }
    // デモ：本物は Mac のフォルダ選びが開く（Add）／名前と場所を決めて作る（Create）
    if (b.hasAttribute("data-pe-addf")) { st.folders.push({ path: `~/Developer/folder-${st.folders.length + 1}` }); return render(); }
    if (b.hasAttribute("data-pe-newf")) { st.folders.push({ path: `~/Developer/${slugOf(st.name) || "new-project"}`, isNew: true }); return render(); }
    if (b.dataset.peRmf !== undefined) { st.folders.splice(Number(b.dataset.peRmf), 1); return render(); }
    if (b.hasAttribute("data-pe-gh")) { st.gh = !st.gh; return render(); }
    if (b.hasAttribute("data-pe-cancel")) return close();
    if (b.hasAttribute("data-pe-save")) return save();
    if (b.hasAttribute("data-pe-archive")) { PROJECTS[st.id].archived = true; const id = st.id; close(); onChange?.(id); }
  });
  layer.addEventListener("input", (e) => {
    if (!e.target.matches("[data-pe-name]") || !st) return;
    st.name = e.target.value;
    const b = layer.querySelector("[data-pe-save]");
    if (b) b.disabled = !st.name.trim();
  });
  // 開いているあいだの Esc・Enter はここで受ける（後ろの画面や設定には渡さない）
  document.addEventListener("keydown", (e) => {
    if (ctx) {
      // メニュー：↑↓ で選び、↵ で決める、Esc で閉じる
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); e.stopPropagation();
        const L = [...layer.querySelectorAll("[data-pe-act]:not(:disabled)")];
        const i = L.indexOf(document.activeElement);
        L[(i + (e.key === "ArrowDown" ? 1 : -1) + L.length) % L.length]?.focus();
        return;
      }
      if (e.key === "Enter" && document.activeElement?.dataset?.peAct) { e.preventDefault(); e.stopPropagation(); menuAct(document.activeElement.dataset.peAct); }
      else e.stopPropagation();
      return;
    }
    if (!st || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Enter" && e.target.matches?.("[data-pe-name]")) { e.preventDefault(); e.stopPropagation(); save(); }
  }, true);
  // 外を押すと、やめる
  document.addEventListener("pointerdown", (e) => {
    if (isOpen() && !layer.contains(e.target) && !(st && anchor?.contains(e.target))) close();
  });

  return { open, openMenu, close, isOpen };
}
