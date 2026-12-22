// S01 Inbox：タブ（To decide / In progress / Done）、つながる先・エンジンでの絞り込み、1行ずつの一覧
import { ITEMS, NOTICES, PROJECTS, SOURCES } from "../data/demo.js";
import { sourceMark } from "../shell/sidebar-nav.js";
import { prefs, savePrefs, timeLabel } from "../shell/prefs.js";
import { captureSegs, playSegs } from "../shell/seg.js";
import { projMark } from "../shell/project-mark.js";
import { learnFromHide, learnFromPriority } from "../data/demo-settings.js";
import { PRI, PRI_NAME, priMenu } from "../shell/pri-menu.js";
import { haltBtn } from "../shell/agent-ui.js";
const TABS = [
  ["decide", "To decide"],
  ["progress", "In progress"],
  ["done", "Done"]
];

// Sort and view の中身。To decide だけ Priority（AI が決めた優先度）で並べられる
const SORTS = { decide: [["pri", "Priority"], ["new", "Newest"], ["old", "Oldest"]], other: [["new", "Newest"], ["old", "Oldest"]] };
const GROUPS = [["none", "None"], ["project", "Project"], ["source", "Source"]];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const ICON = {
  priority: '<svg viewBox="0 0 16 16"><path d="M4 13V3M4 3h7l-1.5 2.5L11 8H4"/></svg>',
  done: '<svg viewBox="0 0 16 16"><path d="M3 8.5 6.5 12 13 4.5"/></svg>',
  hide: '<svg viewBox="0 0 16 16"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z"/><circle cx="8" cy="8" r="1.8"/><path d="M3 13 13 3"/></svg>',
  close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  fyi: '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M3 3.5h10v7H7.5L4.5 13v-2.5H3Z"/></svg>',
  reset: '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M3.5 8a4.5 4.5 0 1 0 1.3-3.2M3.5 2.8v2.6h2.6"/></svg>'
};

const bars = (p) =>
  `<span class="pri-bars p${PRI[p]}" title="Priority: ${PRI_NAME[p]}" aria-label="Priority: ${PRI_NAME[p]}"><i></i><i></i><i></i><i></i></span>`;

// onOpen(id, ids)：行を開くとき。ids は、いま一覧に見えている順番（案件の画面で前後に移るのに使う）
// onOpenThread(id)：New thread で始めたスレッド（In progress の行）を開くとき
// layer：右上の小さな知らせを出す場所。onChange：完了・非表示で件数が変わったとき
export function initInbox({ root, viewBtn, layer, onChange, onTitleChange, onOpen, onOpenThread, onNoticeFix }) {
  let tab = "decide";
  let source = "all";
  let project = null;
  let sel = -1;
  const dismissed = new Set();

  root.innerHTML = `
    <div class="ibx-bar">
      <div class="ibx-tabs" role="tablist" aria-label="Inbox"></div>
      <div class="ibx-chips" aria-label="Filter by source"></div>
    </div>
    <div class="ibx-notices"></div>
    <ul class="ibx-list" role="list"></ul>`;
  const tabsEl = root.querySelector(".ibx-tabs");
  const chipsEl = root.querySelector(".ibx-chips");
  const noticesEl = root.querySelector(".ibx-notices");
  const listEl = root.querySelector(".ibx-list");

  const inTab = () => ITEMS.filter((x) => x.state === tab && (!project || x.proj === project));
  // いまの並べ方・まとめ方（プロジェクトで絞っているときは、プロジェクトでまとめない）
  const sortBy = () => (tab === "decide" ? prefs.ibxSort : prefs.ibxSortOther);
  const groupBy = () => (prefs.ibxGroup === "project" && project ? "none" : prefs.ibxGroup);
  const groupKey = (x) => (groupBy() === "project" ? x.proj : x.src);
  const isDefault = () => sortBy() === (tab === "decide" ? "pri" : "new") && prefs.ibxGroup === "none" && (tab !== "decide" || prefs.ibxFyi);
  function visible() {
    let L = inTab().filter((x) => source === "all" || x.src === source);
    if (tab === "decide" && !prefs.ibxFyi) L = L.filter((x) => !x.worth);
    const s = sortBy();
    L.sort(
      s === "pri" ? (a, b) => PRI[b.pri] - PRI[a.pri] || (a.worth ? 1 : 0) - (b.worth ? 1 : 0) || a.min - b.min
        : s === "old" ? (a, b) => b.min - a.min
          : (a, b) => a.min - b.min
    );
    if (groupBy() === "none") return L;
    // まとまりの順は、いちばん上に来る1件の順（Priority なら急ぎの多いまとまりが上）
    const first = new Map();
    L.forEach((x, i) => { if (!first.has(groupKey(x))) first.set(groupKey(x), i); });
    return L.sort((a, b) => first.get(groupKey(a)) - first.get(groupKey(b)));
  }
  function groupHead(k, n, i) {
    const lead = groupBy() === "project"
      ? `${projMark(PROJECTS[k])}<span>${esc(PROJECTS[k]?.name || "No project")}</span>`
      : `${sourceMark(k)}<span>${esc(SOURCES[k].name)}</span>`;
    return `<li class="ibx-group" style="--i:${i}">${lead}<em>${n}</em></li>`;
  }

  function renderTabs() {
    tabsEl.innerHTML = TABS.map(([id, label]) => {
      const n = id === "done" ? 0 : ITEMS.filter((x) => x.state === id && (!project || x.proj === project)).length;
      return `<button type="button" class="ibx-tab${id === tab ? " is-on" : ""}" role="tab" aria-selected="${id === tab}" data-tab="${id}">${label}${n ? `<em>${n}</em>` : ""}</button>`;
    }).join("");
  }

  function renderChips() {
    const base = inTab();
    chipsEl.innerHTML =
      `<button type="button" class="ibx-chip is-text${source === "all" ? " is-on" : ""}" data-src="all">All</button>` +
      Object.keys(SOURCES)
        .map((k) => {
          const n = base.filter((x) => x.src === k).length;
          return n
            ? `<button type="button" class="ibx-chip${source === k ? " is-on" : ""}" data-src="${k}" title="${esc(SOURCES[k].name)}" aria-label="${esc(SOURCES[k].name)}">${sourceMark(k)}<em>${n}</em></button>`
            : "";
        })
        .join("");
  }

  function renderNotices() {
    noticesEl.innerHTML = NOTICES.filter((n) => !dismissed.has(n.id))
      .map(
        // 一覧の行やタブと見分けがつくよう、橙の枠のカードにする（どのアプリか・何が起きるか・直すボタン）
        (n) => `<div class="ibx-notice" role="status" data-notice="${n.id}"><span class="ibx-notice-ic">${sourceMark(n.source)}<i aria-hidden="true">!</i></span><span class="ibx-notice-tx"><b>${esc(SOURCES[n.source].name)} is disconnected</b><small>${esc(n.text)}</small></span><button type="button" class="ibx-notice-fix">${esc(n.action)}</button><button type="button" class="ibx-notice-x" data-dismiss="${n.id}" aria-label="Later" title="Later">${ICON.close}</button></div>`
      )
      .join("");
  }

  function renderList(anim = true) {
    const V = visible();
    listEl.classList.toggle("is-done", tab === "done");
    listEl.classList.toggle("is-two", prefs.rows === "two"); // 設定の Inbox rows：題の下に AI の一言
    if (!V.length) {
      listEl.innerHTML = `<li class="ibx-empty">${tab === "decide" ? "Nothing to decide" : "Nothing here"}</li>`;
      return;
    }
    sel = Math.min(sel, V.length - 1);
    const grouped = groupBy() !== "none";
    const counts = new Map();
    if (grouped) V.forEach((x) => counts.set(groupKey(x), (counts.get(groupKey(x)) || 0) + 1));
    listEl.innerHTML = V.map((x, i) => {
      const head = grouped && (i === 0 || groupKey(V[i - 1]) !== groupKey(x)) ? groupHead(groupKey(x), counts.get(groupKey(x)), i) : "";
      const name = x.who || SOURCES[x.src].name;
      const end =
        tab === "decide"
          ? bars(x.pri)
          : tab === "progress"
            ? `<span class="ibx-work${x.work === "Queued" ? " is-queued" : x.work === "Stopped" ? " is-stopped" : ""}">${x.work}</span>`
            : "";
      const unread = tab === "decide" && x.unread;
      return `${head}<li class="ibx-row${i === sel ? " is-sel" : ""}${priFor === x.id ? " is-menu" : ""}${x.worth ? " is-low" : ""}${unread ? " is-unread" : ""}" data-i="${i}" data-id="${x.id}" style="--i:${i}">
        ${unread ? '<i class="ibx-unread" aria-label="Unread"></i>' : ""}
        <span class="ibx-mark">${sourceMark(x.src)}</span>
        <span class="ibx-name">${esc(name)}</span>
        <span class="ibx-line"><span class="ibx-title">${esc(x.title)}</span>${x.ai ? `<span class="ibx-ai">${esc(x.ai)}</span>` : ""}</span>
        <span class="ibx-end">${end}<span class="ibx-time">${timeLabel(x.min)}</span></span>
        ${
          tab === "decide"
            ? `<span class="ibx-hover">
                <button type="button" class="ibx-hb${priFor === x.id ? " is-on" : ""}" title="Change priority" aria-label="Change priority" aria-haspopup="menu" data-act="pri">${ICON.priority}</button>
                <button type="button" class="ibx-hb" title="Mark done  E" aria-label="Mark done" data-act="done">${ICON.done}</button>
                <button type="button" class="ibx-hb" title="Hide  X" aria-label="Hide" data-act="hide">${ICON.hide}</button>
              </span>`
            : tab === "progress" && x.work !== "Queued"
              ? `<span class="ibx-hover">${haltBtn(x.work === "Stopped", "ibx-hb", 'data-act="halt"')}</span>`
              : ""
        }
      </li>`;
    }).join("");
    if (!anim) return;
    listEl.classList.remove("is-entering");
    void listEl.offsetWidth;
    listEl.classList.add("is-entering");
  }

  function render() {
    if (priFor) { priFor = null; priEl.innerHTML = ""; }
    renderTabs();
    renderChips();
    renderNotices();
    renderList();
    renderView();
    onTitleChange?.(project ? { title: "Inbox", project: PROJECTS[project] } : { title: "Inbox" });
  }

  // ---------- Sort and view（右上のボタンから出すメニュー） ----------
  let viewOpen = false;
  const viewEl = document.createElement("div");
  viewBtn?.parentElement.append(viewEl);
  function renderView(anim = false) {
    if (!viewBtn) return;
    viewBtn.classList.toggle("is-set", !isDefault());
    viewBtn.classList.toggle("is-on", viewOpen);
    viewBtn.setAttribute("aria-expanded", String(viewOpen));
    const prev = captureSegs(viewEl);
    if (!viewOpen) { viewEl.innerHTML = ""; return; }
    const s = sortBy();
    const seg = (name, items, cur, attr, off = () => false) =>
      `<div class="ak-seg" data-seg="${name}">${items.map(([k, n]) => `<button type="button" class="${cur === k ? "is-on" : ""}" ${attr}="${k}"${off(k) ? " disabled" : ""}>${n}</button>`).join("")}</div>`;
    viewEl.innerHTML = `<div class="ak-menu is-right ibx-view${anim ? " is-new" : ""}" role="menu" aria-label="Sort and view">
      <div class="ibx-vrow"><span>Sort</span>${seg("ibx-sort", tab === "decide" ? SORTS.decide : SORTS.other, s, "data-vsort")}</div>
      <div class="ibx-vrow"><span>Group</span>${seg("ibx-group", GROUPS, groupBy(), "data-vgroup", (k) => k === "project" && !!project)}</div>
      ${tab === "decide" ? `<div class="hr"></div><button type="button" class="ak-mi" role="menuitemcheckbox" aria-checked="${prefs.ibxFyi}" data-vfyi>${ICON.fyi}<span class="tx">Show FYI<small>Reports that don’t need a decision</small></span>${prefs.ibxFyi ? '<span class="chk">✓</span>' : ""}</button>` : ""}
      ${isDefault() ? "" : `<div class="hr"></div><button type="button" class="ak-mi is-muted" data-vreset>${ICON.reset}<span class="tx">Reset</span></button>`}
    </div>`;
    playSegs(viewEl, prev);
  }
  function setView(fn) {
    fn();
    savePrefs();
    sel = -1;
    renderView();
    renderList();
  }
  function closeView() {
    if (!viewOpen) return false;
    viewOpen = false;
    renderView();
    return true;
  }
  viewBtn?.addEventListener("click", () => { viewOpen = !viewOpen; renderView(true); });
  viewEl.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    if (b.dataset.vsort) setView(() => { prefs[tab === "decide" ? "ibxSort" : "ibxSortOther"] = b.dataset.vsort; });
    else if (b.dataset.vgroup) setView(() => { prefs.ibxGroup = b.dataset.vgroup; });
    else if (b.hasAttribute("data-vfyi")) setView(() => { prefs.ibxFyi = !prefs.ibxFyi; });
    else if (b.hasAttribute("data-vreset")) setView(() => { prefs[tab === "decide" ? "ibxSort" : "ibxSortOther"] = tab === "decide" ? "pri" : "new"; prefs.ibxGroup = "none"; prefs.ibxFyi = true; });
  });
  // メニューの外を押すと閉じる
  document.addEventListener("pointerdown", (e) => {
    if (viewOpen && !viewEl.contains(e.target) && !viewBtn.contains(e.target)) closeView();
  });

  // ---------- 完了（E）・非表示（X）。案件を開かずに一覧のまま片づける ----------
  let last = null;
  let toastTimer = 0;
  function toast(title, status) {
    clearTimeout(toastTimer);
    layer.innerHTML = `<div class="itm-toast"><b>${esc(title)}</b><div class="tr"><span>${esc(status)}</span><span class="grow"></span><button type="button" data-iundo><kbd>Z</kbd>Undo</button></div><span class="line"></span></div>`;
    toastTimer = setTimeout(() => { layer.innerHTML = ""; }, 4000);
  }
  function settle(i, state, status) {
    const x = visible()[i];
    if (!x || x.state !== "decide") return;
    last = { id: x.id, prev: x.state, unread: x.unread, sel: i, was: { ai: x.ai, result: x.result } };
    x.state = state;
    x.unread = false;
    x.result = status;
    x.ai = status;
    sel = Math.min(i, visible().length - 1);
    onChange?.();
    renderTabs();
    renderChips();
    renderList(false);
    toast(x.title, status);
  }
  const markDone = (i) => settle(i, "done", "Marked done");
  // 非表示は、理由を聞いてから（書けば次から同じものを隠す。案件の画面と同じ小窓）
  let whyFor = null;
  function openWhy(i) {
    const x = visible()[i];
    if (!x || x.state !== "decide") return;
    whyFor = x.id;
    clearTimeout(toastTimer);
    layer.innerHTML = `<div class="itm-why"><b>Why didn’t this need you?</b><input data-iwhyin placeholder="Optional" autocomplete="off"><div class="wr"><button type="button" data-iwhycancel>Cancel <kbd>esc</kbd></button><button type="button" class="pri" data-iwhyok>Hide <kbd>↵</kbd></button></div></div>`;
    requestAnimationFrame(() => layer.querySelector("[data-iwhyin]")?.focus());
  }
  function closeWhy(ok) {
    const w = layer.querySelector("[data-iwhyin]")?.value.trim();
    layer.innerHTML = "";
    const i = visible().findIndex((x) => x.id === whyFor);
    whyFor = null;
    if (!ok || i < 0) return;
    if (w) learnFromHide(visible()[i].title, w);
    settle(i, "hidden", w ? "Hidden · rule learned" : "Hidden");
  }
  function undo() {
    if (!last) return;
    const x = ITEMS.find((y) => y.id === last.id);
    if (last.pri) {
      if (last.learned) learnFromPriority(x.who || SOURCES[x.src].name, PRI_NAME[x.pri], true);
      x.pri = last.pri;
      last = null;
      clearTimeout(toastTimer);
      layer.innerHTML = "";
      renderList(false);
      return;
    }
    x.state = last.prev;
    x.unread = last.unread;
    Object.assign(x, last.was);
    sel = last.sel;
    last = null;
    clearTimeout(toastTimer);
    layer.innerHTML = "";
    onChange?.();
    renderTabs();
    renderChips();
    renderList(false);
    markSelected();
  }
  layer?.addEventListener("click", (e) => {
    if (e.target.closest("[data-iundo]")) undo();
    else if (e.target.closest("[data-iwhycancel]")) closeWhy(false);
    else if (e.target.closest("[data-iwhyok]")) closeWhy(true);
  });

  // ---------- 優先度（行に乗せたときの旗から）。並びが変わっても、どこに行ったか分かるよう選んだままにする ----------
  let priFor = null;
  const priEl = document.createElement("div");
  priEl.className = "ibx-prilayer";
  root.append(priEl);
  function togglePri(i) {
    const x = visible()[i];
    if (!x) return;
    if (priFor === x.id) return closePri();
    priFor = x.id;
    renderList(false);
    // 描き直した行の旗の真下・右端そろえ。下が足りなければ上に出す（アプリ全体の縮みを戻して置く）
    const btn = listEl.querySelector('.ibx-row.is-menu [data-act="pri"]');
    if (!btn) return closePri();
    const k = root.getBoundingClientRect().width / root.offsetWidth || 1;
    const rr = root.getBoundingClientRect(), b = btn.getBoundingClientRect();
    const up = (rr.bottom - b.bottom) / k < 250;
    priEl.innerHTML = priMenu(x.pri, `is-right is-new${up ? " is-up" : ""}`);
    const m = priEl.firstElementChild;
    m.style.right = `${(rr.right - b.right) / k}px`;
    m.style.top = up ? "auto" : `${(b.bottom - rr.top) / k + 6}px`;
    m.style.bottom = up ? `${(rr.bottom - b.top) / k + 6}px` : "auto";
  }
  function closePri() {
    if (!priFor) return false;
    priFor = null;
    priEl.innerHTML = "";
    renderList(false);
    return true;
  }
  priEl.addEventListener("click", (e) => {
    const b = e.target.closest("[data-setpri]");
    if (!b) return;
    const x = ITEMS.find((y) => y.id === priFor);
    const to = b.dataset.setpri;
    priFor = null;
    priEl.innerHTML = "";
    if (!x || x.pri === to) return renderList(false);
    const prev = x.pri;
    x.pri = to;
    const r = prefs.learn ? learnFromPriority(x.who || SOURCES[x.src].name, PRI_NAME[to]) : null;
    last = { id: x.id, pri: prev, learned: prefs.learn };
    sel = visible().findIndex((y) => y.id === x.id);
    renderList(false);
    markSelected();
    toast(x.title, r ? `Priority: ${PRI_NAME[to]} · rule learned` : `Priority: ${PRI_NAME[to]}`);
  });
  document.addEventListener("pointerdown", (e) => {
    if (priFor && !priEl.contains(e.target) && !e.target.closest(".ibx-hb.is-on")) closePri();
  });

  function markSelected() {
    listEl.querySelectorAll(".ibx-row").forEach((r, i) => r.classList.toggle("is-sel", i === sel));
    listEl.querySelectorAll(".ibx-row")[sel]?.scrollIntoView({ block: "nearest" });
  }

  tabsEl.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab]");
    if (!t) return;
    tab = t.dataset.tab;
    source = "all";
    sel = -1;
    render();
  });

  chipsEl.addEventListener("click", (e) => {
    const c = e.target.closest("[data-src]");
    if (!c) return;
    source = c.dataset.src;
    sel = -1;
    renderChips();
    renderList();
  });

  noticesEl.addEventListener("click", (e) => {
    const f = e.target.closest(".ibx-notice-fix");
    if (f) return onNoticeFix?.(f.closest("[data-notice]").dataset.notice);
    const d = e.target.closest("[data-dismiss]");
    if (!d) return;
    dismissed.add(d.dataset.dismiss);
    renderNotices();
  });

  function openRow(i) {
    const V = visible();
    const x = V[i];
    if (!x) return;
    sel = i;
    if (priFor) { priFor = null; priEl.innerHTML = ""; }
    // To decide は案件の画面。In progress・Done は、やり取りと作業の記録を見る画面（スレッドと同じ）
    if (x.state === "decide") onOpen?.(x.id, V.map((y) => y.id));
    else onOpenThread?.(x.id);
  }

  listEl.addEventListener("click", (e) => {
    const r = e.target.closest(".ibx-row");
    if (!r) return;
    const a = e.target.closest("[data-act]");
    if (a?.dataset.act === "halt") { const x = visible()[Number(r.dataset.i)]; x.work = x.work === "Stopped" ? "Working" : "Stopped"; return renderList(false); }
    if (a) return a.dataset.act === "pri" ? togglePri(Number(r.dataset.i)) : a.dataset.act === "done" ? markDone(Number(r.dataset.i)) : openWhy(Number(r.dataset.i));
    if (e.target.closest(".ibx-hb")) return;
    openRow(Number(r.dataset.i));
  });

  // J/K か上下の矢印で行を選び、Enter で開く
  document.addEventListener("keydown", (e) => {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape" && (closePri() || closeView())) { e.preventDefault(); return; }
    if (e.target.matches?.("[data-iwhyin]")) {
      if (e.key === "Escape") { e.preventDefault(); closeWhy(false); }
      else if (e.key === "Enter") { e.preventDefault(); closeWhy(true); }
      return;
    }
    if (root.hidden || root.closest("[hidden]") || e.target.closest("input, textarea, [contenteditable], [role=dialog]")) return;
    if (document.querySelector(".search-scrim:not([hidden])")) return;
    if (e.key === "z" && layer?.querySelector("[data-iundo]")) { e.preventDefault(); undo(); return; }
    const n = listEl.querySelectorAll(".ibx-row").length;
    if (!n) return;
    if (e.key === "Enter" && sel >= 0) { e.preventDefault(); openRow(sel); return; }
    if (tab === "decide" && sel >= 0 && (e.key === "e" || e.key === "x")) { e.preventDefault(); e.key === "e" ? markDone(sel) : openWhy(sel); return; }
    if (e.key === "j" || e.key === "ArrowDown") sel = Math.min(n - 1, sel + 1);
    else if (e.key === "k" || e.key === "ArrowUp") sel = Math.max(0, sel - 1);
    else return;
    e.preventDefault();
    markSelected();
  });

  render();

  return {
    closeView: () => { closePri(); return closeView(); },
    setProject(id) {
      project = id || null;
      source = "all";
      sel = -1;
      render();
    },
    // 案件の画面から戻ったときや、判断して件数が変わったときに描き直す
    refresh() {
      render();
    },
    // タブを切り替えて描き直す（スレッドから戻ったときは In progress）
    showTab(id) {
      tab = id;
      source = "all";
      sel = -1;
      render();
    },
    // いまのタブとプロジェクト（起動したとき前の画面に戻るため）
    state: () => ({ tab, project }),
    currentTitle() {
      return project ? { title: "Inbox", project: PROJECTS[project] } : { title: "Inbox" };
    }
  };
}
