// S01 Inbox：タブ（To decide / In progress / Done）、つながる先・エンジンでの絞り込み、1行ずつの一覧
import {
  ITEMS,
  NOTICES,
  priOf,
  PROJECTS,
  SOURCES,
  type Item,
  type ItemState,
  type PriKey,
  type Project,
  type SourceKey
} from "../data/demo";
import { sourceMark } from "../shell/sidebar-nav";
import { prefs, savePrefs, timeLabel, type Prefs } from "../shell/prefs";
import { captureSegs, playSegs } from "../shell/seg";
import { projMark } from "../shell/project-mark";
import { learnFromHide, learnFromPriority } from "../data/demo-settings";
import { PRI, PRI_NAME, PRI_ORDER, priMenu } from "../shell/pri-menu";
import { haltBtn } from "../shell/agent-ui";
import { esc, hits, keysOf, must, near, need, oneOf, targetOf } from "../shell/dom";

export type TabKey = "decide" | "progress" | "done";
const TABS: [key: TabKey, name: string][] = [
  ["decide", "To decide"],
  ["progress", "In progress"],
  ["done", "Done"]
];

// Sort and view の中身。To decide だけ Priority（AI が決めた優先度）で並べられる
type SortKey = Prefs["ibxSort"];
type GroupKey = Prefs["ibxGroup"];
const SORTS: { decide: [SortKey, string][]; other: [Prefs["ibxSortOther"], string][] } = {
  decide: [
    ["pri", "Priority"],
    ["new", "Newest"],
    ["old", "Oldest"]
  ],
  other: [
    ["new", "Newest"],
    ["old", "Oldest"]
  ]
};
const GROUPS: [GroupKey, string][] = [
  ["none", "None"],
  ["project", "Project"],
  ["source", "Source"]
];

const ICON = {
  priority: '<svg viewBox="0 0 16 16"><path d="M4 13V3M4 3h7l-1.5 2.5L11 8H4"/></svg>',
  done: '<svg viewBox="0 0 16 16"><path d="M3 8.5 6.5 12 13 4.5"/></svg>',
  hide: '<svg viewBox="0 0 16 16"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z"/><circle cx="8" cy="8" r="1.8"/><path d="M3 13 13 3"/></svg>',
  close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  fyi: '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M3 3.5h10v7H7.5L4.5 13v-2.5H3Z"/></svg>',
  reset:
    '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M3.5 8a4.5 4.5 0 1 0 1.3-3.2M3.5 2.8v2.6h2.6"/></svg>'
};

const bars = (p: PriKey): string =>
  `<span class="pri-bars p${PRI[p]}" title="Priority: ${PRI_NAME[p]}" aria-label="Priority: ${PRI_NAME[p]}"><i></i><i></i><i></i><i></i></span>`;

// onOpen(id, ids)：行を開くとき。ids は、いま一覧に見えている順番（案件の画面で前後に移るのに使う）
// onOpenThread(id)：New thread で始めたスレッド（In progress の行）を開くとき
// layer：右上の小さな知らせを出す場所。onChange：完了・非表示で件数が変わったとき
export interface InboxTitle {
  title: string;
  project?: Project | undefined;
}
export interface InboxOptions {
  root: HTMLElement;
  viewBtn: HTMLElement;
  layer: HTMLElement;
  onChange: () => void;
  onTitleChange: (title: InboxTitle) => void;
  onOpen: (id: string, ids: string[]) => void;
  onOpenThread: (id: string) => void;
  onNoticeFix: (id: string) => void;
}
export interface Inbox {
  closeView: () => boolean;
  setProject: (id: string | null | undefined) => void;
  refresh: () => void;
  showTab: (id: TabKey) => void;
  state: () => { tab: TabKey; project: string | null };
  currentTitle: () => InboxTitle;
}
export function initInbox({
  root,
  viewBtn,
  layer,
  onChange,
  onTitleChange,
  onOpen,
  onOpenThread,
  onNoticeFix
}: InboxOptions): Inbox {
  let tab: TabKey = "decide";
  let source: SourceKey | "all" = "all";
  let project: string | null = null;
  let sel = -1;
  const dismissed = new Set<string>();

  root.innerHTML = `
    <div class="ibx-bar">
      <div class="ibx-tabs" role="tablist" aria-label="Inbox"></div>
      <div class="ibx-chips" aria-label="Filter by source"></div>
    </div>
    <div class="ibx-notices"></div>
    <ul class="ibx-list" role="list"></ul>`;
  const tabsEl = need(root, ".ibx-tabs");
  const chipsEl = need(root, ".ibx-chips");
  const noticesEl = need(root, ".ibx-notices");
  const listEl = need(root, ".ibx-list");

  const inTab = (): Item[] => ITEMS.filter((x) => x.state === tab && (!project || x.proj === project));
  // いまの並べ方・まとめ方（プロジェクトで絞っているときは、プロジェクトでまとめない）
  const sortBy = (): SortKey => (tab === "decide" ? prefs.ibxSort : prefs.ibxSortOther);
  const groupBy = (): GroupKey => (prefs.ibxGroup === "project" && project ? "none" : prefs.ibxGroup);
  const groupKey = (x: Item): string => (groupBy() === "project" ? x.proj : x.src);
  const isDefault = (): boolean =>
    sortBy() === (tab === "decide" ? "pri" : "new") &&
    prefs.ibxGroup === "none" &&
    (tab !== "decide" || prefs.ibxFyi);
  function visible(): Item[] {
    let L = inTab().filter((x) => source === "all" || x.src === source);
    if (tab === "decide" && !prefs.ibxFyi) L = L.filter((x) => !x.worth);
    const s = sortBy();
    L.sort(
      s === "pri"
        ? (a, b) => PRI[priOf(b)] - PRI[priOf(a)] || (a.worth ? 1 : 0) - (b.worth ? 1 : 0) || a.min - b.min
        : s === "old"
          ? (a, b) => b.min - a.min
          : (a, b) => a.min - b.min
    );
    if (groupBy() === "none") return L;
    // まとまりの順は、いちばん上に来る1件の順（Priority なら急ぎの多いまとまりが上）
    const first = new Map<string, number>();
    L.forEach((x, i) => {
      if (!first.has(groupKey(x))) first.set(groupKey(x), i);
    });
    return L.sort((a, b) => (first.get(groupKey(a)) ?? 0) - (first.get(groupKey(b)) ?? 0));
  }
  // x：まとまりの、いちばん上の1件
  function groupHead(x: Item, n: number, i: number): string {
    const lead =
      groupBy() === "project"
        ? `${projMark(PROJECTS[x.proj])}<span>${esc(PROJECTS[x.proj]?.name || "No project")}</span>`
        : `${sourceMark(x.src)}<span>${esc(SOURCES[x.src].name)}</span>`;
    return `<li class="ibx-group" style="--i:${i}">${lead}<em>${n}</em></li>`;
  }

  function renderTabs(): void {
    tabsEl.innerHTML = TABS.map(([id, label]) => {
      const n =
        id === "done" ? 0 : ITEMS.filter((x) => x.state === id && (!project || x.proj === project)).length;
      return `<button type="button" class="ibx-tab${id === tab ? " is-on" : ""}" role="tab" aria-selected="${id === tab}" data-tab="${id}">${label}${n ? `<em>${n}</em>` : ""}</button>`;
    }).join("");
  }

  function renderChips(): void {
    const base = inTab();
    chipsEl.innerHTML =
      `<button type="button" class="ibx-chip is-text${source === "all" ? " is-on" : ""}" data-src="all">All</button>` +
      keysOf(SOURCES)
        .map((k) => {
          const n = base.filter((x) => x.src === k).length;
          return n
            ? `<button type="button" class="ibx-chip${source === k ? " is-on" : ""}" data-src="${k}" title="${esc(SOURCES[k].name)}" aria-label="${esc(SOURCES[k].name)}">${sourceMark(k)}<em>${n}</em></button>`
            : "";
        })
        .join("");
  }

  function renderNotices(): void {
    noticesEl.innerHTML = NOTICES.filter((n) => !dismissed.has(n.id))
      .map(
        // 一覧の行やタブと見分けがつくよう、橙の枠のカードにする（どのアプリか・何が起きるか・直すボタン）
        (n) =>
          `<div class="ibx-notice" role="status" data-notice="${n.id}"><span class="ibx-notice-ic">${sourceMark(n.source)}<i aria-hidden="true">!</i></span><span class="ibx-notice-tx"><b>${esc(SOURCES[n.source].name)} is disconnected</b><small>${esc(n.text)}</small></span><button type="button" class="ibx-notice-fix">${esc(n.action)}</button><button type="button" class="ibx-notice-x" data-dismiss="${n.id}" aria-label="Later" title="Later">${ICON.close}</button></div>`
      )
      .join("");
  }

  function renderList(anim = true): void {
    const V = visible();
    listEl.classList.toggle("is-done", tab === "done");
    listEl.classList.toggle("is-two", prefs.rows === "two"); // 設定の Inbox rows：題の下に AI の一言
    if (!V.length) {
      listEl.innerHTML = `<li class="ibx-empty">${tab === "decide" ? "Nothing to decide" : "Nothing here"}</li>`;
      return;
    }
    sel = Math.min(sel, V.length - 1);
    const grouped = groupBy() !== "none";
    const counts = new Map<string, number>();
    if (grouped) V.forEach((x) => counts.set(groupKey(x), (counts.get(groupKey(x)) || 0) + 1));
    listEl.innerHTML = V.map((x, i) => {
      const head =
        grouped && (i === 0 || groupKey(V[i - 1] ?? x) !== groupKey(x))
          ? groupHead(x, counts.get(groupKey(x)) ?? 0, i)
          : "";
      const name = x.who || SOURCES[x.src].name;
      const end =
        tab === "decide"
          ? bars(priOf(x))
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

  function currentTitle(): InboxTitle {
    return project ? { title: "Inbox", project: PROJECTS[project] } : { title: "Inbox" };
  }
  function render(): void {
    if (priFor) {
      priFor = null;
      priEl.innerHTML = "";
    }
    renderTabs();
    renderChips();
    renderNotices();
    renderList();
    renderView();
    onTitleChange(currentTitle());
  }

  // ---------- Sort and view（右上のボタンから出すメニュー） ----------
  let viewOpen = false;
  const viewEl = document.createElement("div");
  must(viewBtn.parentElement, "view button parent").append(viewEl);
  function renderView(anim = false): void {
    viewBtn.classList.toggle("is-set", !isDefault());
    viewBtn.classList.toggle("is-on", viewOpen);
    viewBtn.setAttribute("aria-expanded", String(viewOpen));
    const prev = captureSegs(viewEl);
    if (!viewOpen) {
      viewEl.innerHTML = "";
      return;
    }
    const s = sortBy();
    const seg = <K extends string>(
      name: string,
      items: [K, string][],
      cur: K,
      attr: string,
      off: (k: K) => boolean = () => false
    ): string =>
      `<div class="ak-seg" data-seg="${name}">${items.map(([k, n]) => `<button type="button" class="${cur === k ? "is-on" : ""}" ${attr}="${k}"${off(k) ? " disabled" : ""}>${n}</button>`).join("")}</div>`;
    viewEl.innerHTML = `<div class="ak-menu is-right ibx-view${anim ? " is-new" : ""}" role="menu" aria-label="Sort and view">
      <div class="ibx-vrow"><span>Sort</span>${seg("ibx-sort", tab === "decide" ? SORTS.decide : SORTS.other, s, "data-vsort")}</div>
      <div class="ibx-vrow"><span>Group</span>${seg("ibx-group", GROUPS, groupBy(), "data-vgroup", (k) => k === "project" && !!project)}</div>
      ${tab === "decide" ? `<div class="hr"></div><button type="button" class="ak-mi" role="menuitemcheckbox" aria-checked="${prefs.ibxFyi}" data-vfyi>${ICON.fyi}<span class="tx">Show FYI<small>Reports that don’t need a decision</small></span>${prefs.ibxFyi ? '<span class="chk">✓</span>' : ""}</button>` : ""}
      ${isDefault() ? "" : `<div class="hr"></div><button type="button" class="ak-mi is-muted" data-vreset>${ICON.reset}<span class="tx">Reset</span></button>`}
    </div>`;
    playSegs(viewEl, prev);
  }
  // Priority で並べられるのは To decide だけ
  function setSort(k: SortKey): void {
    if (tab === "decide") prefs.ibxSort = k;
    else if (k !== "pri") prefs.ibxSortOther = k;
  }
  function setView(fn: () => void): void {
    fn();
    savePrefs();
    sel = -1;
    renderView();
    renderList();
  }
  function closeView(): boolean {
    if (!viewOpen) return false;
    viewOpen = false;
    renderView();
    return true;
  }
  viewBtn.addEventListener("click", () => {
    viewOpen = !viewOpen;
    renderView(true);
  });
  viewEl.addEventListener("click", (e) => {
    const b = targetOf(e)?.closest("button");
    if (!b || b.disabled) return;
    const sort = oneOf(
        SORTS.decide.map(([k]) => k),
        b.dataset.vsort
      ),
      group = oneOf(
        GROUPS.map(([k]) => k),
        b.dataset.vgroup
      );
    if (sort) setView(() => setSort(sort));
    else if (group)
      setView(() => {
        prefs.ibxGroup = group;
      });
    else if (b.hasAttribute("data-vfyi"))
      setView(() => {
        prefs.ibxFyi = !prefs.ibxFyi;
      });
    else if (b.hasAttribute("data-vreset"))
      setView(() => {
        setSort(tab === "decide" ? "pri" : "new");
        prefs.ibxGroup = "none";
        prefs.ibxFyi = true;
      });
  });
  // メニューの外を押すと閉じる
  document.addEventListener("pointerdown", (e) => {
    if (viewOpen && !viewEl.contains(targetOf(e)) && !viewBtn.contains(targetOf(e))) closeView();
  });

  // ---------- 完了（E）・非表示（X）。案件を開かずに一覧のまま片づける ----------
  // 直前の1つ（取り消すため）。片づけたか、優先度を変えたか
  type Last =
    | {
        kind: "settle";
        id: string;
        prev: ItemState;
        unread: boolean | undefined;
        sel: number;
        was: Pick<Item, "ai" | "result">;
      }
    | { kind: "pri"; id: string; pri: PriKey; learned: boolean };
  let last: Last | null = null;
  let toastTimer = 0;
  function toast(title: string, status: string): void {
    clearTimeout(toastTimer);
    layer.innerHTML = `<div class="itm-toast"><b>${esc(title)}</b><div class="tr"><span>${esc(status)}</span><span class="grow"></span><button type="button" data-iundo><kbd>Z</kbd>Undo</button></div><span class="line"></span></div>`;
    toastTimer = window.setTimeout(() => {
      layer.innerHTML = "";
    }, 4000);
  }
  function settle(i: number, state: "done" | "hidden", status: string): void {
    const x = visible()[i];
    if (!x || x.state !== "decide") return;
    last = {
      kind: "settle",
      id: x.id,
      prev: x.state,
      unread: x.unread,
      sel: i,
      was: { ai: x.ai, result: x.result }
    };
    x.state = state;
    x.unread = false;
    x.result = status;
    x.ai = status;
    sel = Math.min(i, visible().length - 1);
    onChange();
    renderTabs();
    renderChips();
    renderList(false);
    toast(x.title, status);
  }
  const markDone = (i: number): void => settle(i, "done", "Marked done");
  // 非表示は、理由を聞いてから（書けば次から同じものを隠す。案件の画面と同じ小窓）
  let whyFor: string | null = null;
  function openWhy(i: number): void {
    const x = visible()[i];
    if (!x || x.state !== "decide") return;
    whyFor = x.id;
    clearTimeout(toastTimer);
    layer.innerHTML = `<div class="itm-why"><b>Why didn’t this need you?</b><input data-iwhyin placeholder="Optional" autocomplete="off"><div class="wr"><button type="button" data-iwhycancel>Cancel <kbd>esc</kbd></button><button type="button" class="pri" data-iwhyok>Hide <kbd>↵</kbd></button></div></div>`;
    requestAnimationFrame(() => layer.querySelector<HTMLElement>("[data-iwhyin]")?.focus());
  }
  function closeWhy(ok: boolean): void {
    const w = layer.querySelector<HTMLInputElement>("[data-iwhyin]")?.value.trim();
    layer.innerHTML = "";
    const i = visible().findIndex((x) => x.id === whyFor),
      x = visible()[i];
    whyFor = null;
    if (!ok || !x) return;
    if (w) learnFromHide(x.title, w);
    settle(i, "hidden", w ? "Hidden · rule learned" : "Hidden");
  }
  function undo(): void {
    const l = last;
    const x = l && ITEMS.find((y) => y.id === l.id);
    if (!l || !x) return;
    if (l.kind === "pri") {
      if (l.learned) learnFromPriority(x.who || SOURCES[x.src].name, PRI_NAME[priOf(x)], true);
      x.pri = l.pri;
      last = null;
      clearTimeout(toastTimer);
      layer.innerHTML = "";
      renderList(false);
      return;
    }
    x.state = l.prev;
    x.unread = l.unread;
    Object.assign(x, l.was);
    sel = l.sel;
    last = null;
    clearTimeout(toastTimer);
    layer.innerHTML = "";
    onChange();
    renderTabs();
    renderChips();
    renderList(false);
    markSelected();
  }
  layer.addEventListener("click", (e) => {
    if (near(e, "[data-iundo]")) undo();
    else if (near(e, "[data-iwhycancel]")) closeWhy(false);
    else if (near(e, "[data-iwhyok]")) closeWhy(true);
  });

  // ---------- 優先度（行に乗せたときの旗から）。並びが変わっても、どこに行ったか分かるよう選んだままにする ----------
  let priFor: string | null = null;
  const priEl = document.createElement("div");
  priEl.className = "ibx-prilayer";
  root.append(priEl);
  function togglePri(i: number): void {
    const x = visible()[i];
    if (!x) return;
    if (priFor === x.id) return void closePri();
    priFor = x.id;
    renderList(false);
    // 描き直した行の旗の真下・右端そろえ。下が足りなければ上に出す（アプリ全体の縮みを戻して置く）
    const btn = listEl.querySelector<HTMLElement>('.ibx-row.is-menu [data-act="pri"]');
    if (!btn) return void closePri();
    const k = root.getBoundingClientRect().width / root.offsetWidth || 1;
    const rr = root.getBoundingClientRect(),
      b = btn.getBoundingClientRect();
    const up = (rr.bottom - b.bottom) / k < 250;
    priEl.innerHTML = priMenu(priOf(x), `is-right is-new${up ? " is-up" : ""}`);
    const m = need(priEl, ".pri-menu");
    m.style.right = `${(rr.right - b.right) / k}px`;
    m.style.top = up ? "auto" : `${(b.bottom - rr.top) / k + 6}px`;
    m.style.bottom = up ? `${(rr.bottom - b.top) / k + 6}px` : "auto";
  }
  function closePri(): boolean {
    if (!priFor) return false;
    priFor = null;
    priEl.innerHTML = "";
    renderList(false);
    return true;
  }
  priEl.addEventListener("click", (e) => {
    const b = near(e, "[data-setpri]");
    if (!b) return;
    const x = ITEMS.find((y) => y.id === priFor);
    const to = oneOf(PRI_ORDER, b.dataset.setpri);
    priFor = null;
    priEl.innerHTML = "";
    if (!x || !to || x.pri === to) return renderList(false);
    const prev = priOf(x);
    x.pri = to;
    const r = prefs.learn ? learnFromPriority(x.who || SOURCES[x.src].name, PRI_NAME[to]) : null;
    last = { kind: "pri", id: x.id, pri: prev, learned: prefs.learn };
    sel = visible().findIndex((y) => y.id === x.id);
    renderList(false);
    markSelected();
    toast(x.title, r ? `Priority: ${PRI_NAME[to]} · rule learned` : `Priority: ${PRI_NAME[to]}`);
  });
  document.addEventListener("pointerdown", (e) => {
    if (priFor && !priEl.contains(targetOf(e)) && !near(e, ".ibx-hb.is-on")) closePri();
  });

  function markSelected(): void {
    listEl
      .querySelectorAll<HTMLElement>(".ibx-row")
      .forEach((r, i) => r.classList.toggle("is-sel", i === sel));
    listEl.querySelectorAll<HTMLElement>(".ibx-row")[sel]?.scrollIntoView({ block: "nearest" });
  }

  tabsEl.addEventListener("click", (e) => {
    const t = near(e, "[data-tab]");
    const to = oneOf(
      TABS.map(([k]) => k),
      t?.dataset.tab
    );
    if (!to) return;
    tab = to;
    source = "all";
    sel = -1;
    render();
  });

  chipsEl.addEventListener("click", (e) => {
    const c = near(e, "[data-src]");
    const to = oneOf(["all", ...keysOf(SOURCES)], c?.dataset.src);
    if (!to) return;
    source = to;
    sel = -1;
    renderChips();
    renderList();
  });

  noticesEl.addEventListener("click", (e) => {
    const f = near(e, ".ibx-notice-fix");
    if (f) return onNoticeFix(f.closest<HTMLElement>("[data-notice]")?.dataset.notice ?? "");
    const d = near(e, "[data-dismiss]");
    if (!d) return;
    dismissed.add(d.dataset.dismiss ?? "");
    renderNotices();
  });

  function openRow(i: number): void {
    const V = visible();
    const x = V[i];
    if (!x) return;
    sel = i;
    if (priFor) {
      priFor = null;
      priEl.innerHTML = "";
    }
    // To decide は案件の画面。In progress・Done は、やり取りと作業の記録を見る画面（スレッドと同じ）
    if (x.state === "decide")
      onOpen(
        x.id,
        V.map((y) => y.id)
      );
    else onOpenThread(x.id);
  }

  listEl.addEventListener("click", (e) => {
    const r = near(e, ".ibx-row");
    if (!r) return;
    const a = near(e, "[data-act]");
    if (a?.dataset.act === "halt") {
      const x = visible()[Number(r.dataset.i)];
      if (x) x.work = x.work === "Stopped" ? "Working" : "Stopped";
      return renderList(false);
    }
    if (a)
      return a.dataset.act === "pri"
        ? togglePri(Number(r.dataset.i))
        : a.dataset.act === "done"
          ? markDone(Number(r.dataset.i))
          : openWhy(Number(r.dataset.i));
    if (near(e, ".ibx-hb")) return;
    openRow(Number(r.dataset.i));
  });

  // J/K か上下の矢印で行を選び、Enter で開く
  document.addEventListener("keydown", (e) => {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape" && (closePri() || closeView())) {
      e.preventDefault();
      return;
    }
    if (hits(e, "[data-iwhyin]")) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeWhy(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        closeWhy(true);
      }
      return;
    }
    if (
      root.hidden ||
      root.closest("[hidden]") ||
      near(e, "input, textarea, [contenteditable], [role=dialog]")
    )
      return;
    if (document.querySelector<HTMLElement>(".search-scrim:not([hidden])")) return;
    if (e.key === "z" && layer.querySelector<HTMLElement>("[data-iundo]")) {
      e.preventDefault();
      undo();
      return;
    }
    const n = listEl.querySelectorAll(".ibx-row").length;
    if (!n) return;
    if (e.key === "Enter" && sel >= 0) {
      e.preventDefault();
      // 同じ Enter が、開いたばかりの案件まで決めてしまわないように、ここで止める
      e.stopImmediatePropagation();
      openRow(sel);
      return;
    }
    if (tab === "decide" && sel >= 0 && (e.key === "e" || e.key === "x")) {
      e.preventDefault();
      if (e.key === "e") markDone(sel);
      else openWhy(sel);
      return;
    }
    if (e.key === "j" || e.key === "ArrowDown") sel = Math.min(n - 1, sel + 1);
    else if (e.key === "k" || e.key === "ArrowUp") sel = Math.max(0, sel - 1);
    else return;
    e.preventDefault();
    markSelected();
  });

  render();

  return {
    closeView: () => {
      closePri();
      return closeView();
    },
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
    currentTitle
  };
}
