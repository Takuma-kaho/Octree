// S01 Inbox：タブ（To decide / In progress / Done）、つながる先・エンジンでの絞り込み、1行ずつの一覧
import type { ItemState, Priority } from "@shared/codes";
import type { ItemSummary } from "@shared/model/item";
import type { Settings } from "@shared/model/settings";
import type { Project } from "@shared/model/world";
import type { OpInput, OpOutput } from "@shared/ops";
import { APPS, SOURCES } from "../data/labels";
import { once, store } from "../store";
import { itemSource, sourceMark } from "../shell/item-source";
import { prefs, resumeTime, timeLabel } from "../shell/prefs";
import { captureSegs, playSegs } from "../shell/seg";
import { projMark } from "../shell/project-mark";
import { learnedLine, PRI, PRI_NAME, PRI_ORDER, priMenu } from "../shell/pri-menu";
import { haltBtn } from "../shell/agent-ui";
import { esc, keysOf, must, near, need, oneOf, targetOf } from "../shell/dom";
import { failed, undoFailed } from "../shell/failure";
import { FIELD, onKeys } from "../shell/front";
import { paint, repaint } from "../shell/paint";
import { onePress } from "../shell/press";
import { WORK_NAME } from "../shell/search";
import { toast as notify } from "../shell/toast";
import { newTurn } from "../shell/turn";
import { askWhy, closeWhy } from "../shell/why";

export type TabKey = "decide" | "progress" | "done";
const STATE_OF: Record<TabKey, ItemState> = {
  decide: "needs_decision",
  progress: "in_progress",
  done: "done"
};
const TABS: [key: TabKey, name: string][] = [
  ["decide", "To decide"],
  ["progress", "In progress"],
  ["done", "Done"]
];

// Sort and view の中身。To decide だけ Priority（AI が決めた優先度）で並べられる
type SortKey = Settings["sort_to_decide"];
type GroupKey = Settings["group_by"];
const SORTS: { decide: [SortKey, string][]; other: [Settings["sort_others"], string][] } = {
  decide: [
    ["priority", "Priority"],
    ["newest", "Newest"],
    ["oldest", "Oldest"]
  ],
  other: [
    ["newest", "Newest"],
    ["oldest", "Oldest"]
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
  eye: '<svg viewBox="0 0 16 16"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z"/><circle cx="8" cy="8" r="1.8"/></svg>',
  back: '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M5.5 4 3 6.5 5.5 9M3 6.5h6a3.5 3.5 0 0 1 0 7H7"/></svg>',
  close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  fyi: '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M3 3.5h10v7H7.5L4.5 13v-2.5H3Z"/></svg>',
  reset:
    '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M3.5 8a4.5 4.5 0 1 0 1.3-3.2M3.5 2.8v2.6h2.6"/></svg>'
};

// 見ておくとよいだけのもの（判断待ちの中で、下げて並べる）
const isFyi = (x: ItemSummary): boolean => x.reason === "fyi" || x.reason === "maybe";
const nameOf = (x: ItemSummary): string => itemSource(x).who;
const bars = (p: Priority): string =>
  `<span class="pri-bars p${PRI[p]}" aria-label="Priority: ${PRI_NAME[p]}"><i></i><i></i><i></i><i></i></span>`;

// onOpen(id, ids)：行を開くとき。ids は、いま一覧に見えている順番（案件の画面で前後に移るのに使う）
// onOpenThread(id)：New thread で始めたスレッド（In progress の行）を開くとき
export interface InboxTitle {
  title: string;
  project?: Project | undefined;
}
export interface InboxOptions {
  root: HTMLElement;
  viewBtn: HTMLElement;
  onTitleChange: (title: InboxTitle) => void;
  onOpen: (id: string, ids: string[]) => void;
  onOpenThread: (id: string) => void;
  // 知らせから、案件を開く（ほかの画面にいることもある）
  onJump: (id: string) => void;
  onNoticeFix: (id: string) => void;
}
export interface Inbox {
  closeView: () => boolean;
  setProject: (id: string | null | undefined) => void;
  // はじめから描き直す（ほかの画面から戻ったとき、設定が変わったとき）
  refresh: () => void;
  // 裏からできごとが届いたとき。変わったところだけを直す
  update: () => void;
  showTab: (id: TabKey) => void;
  state: () => { tab: TabKey; project: string | null };
  currentTitle: () => InboxTitle;
}
export function initInbox({
  root,
  viewBtn,
  onTitleChange,
  onOpen,
  onOpenThread,
  onJump,
  onNoticeFix
}: InboxOptions): Inbox {
  let tab: TabKey = "decide";
  let source = "all";
  let project: string | null = null;
  // 「完了」のタブで、非表示の一覧を見ているか
  let hiddenOn = false;
  // 選んでいる行。並びが変わっても、同じ案件を選び続ける
  let sel = -1;
  let selId: string | null = null;
  // ユーザーが自分で選んだ・一覧を変えた回数。操作を待つあいだに増えていたら、選んでいる行を動かさない
  let picks = 0;

  root.innerHTML = `
    <div class="ibx-bar">
      <div class="ibx-tabs" role="tablist" aria-label="Inbox"></div>
      <div class="ibx-chips" aria-label="Filter by source"></div>
      <div class="ibx-hiddenbtn"></div>
    </div>
    <div class="ibx-notices"></div>
    <ul class="ibx-list" role="list"></ul>`;
  const tabsEl = need(root, ".ibx-tabs");
  const chipsEl = need(root, ".ibx-chips");
  const hiddenBtnEl = need(root, ".ibx-hiddenbtn");
  const noticesEl = need(root, ".ibx-notices");
  const listEl = need(root, ".ibx-list");

  const inState = (state: ItemState): ItemSummary[] =>
    store.listed().filter((x) => x.state === state && (!project || x.project_id === project));
  const inTab = (): ItemSummary[] => (hiddenOn ? hiddenItems() : inState(STATE_OF[tab]));

  // ---------- 非表示にしたもの。store には理由も、前に隠したものもないので、変わるたびに一覧を取り直す ----------
  let hidden: OpOutput<"list_hidden">["items"] = [];
  let hiddenKey: string | null = null;
  let hiddenAsked = 0;
  // 新しく隠した順。戻したものは、取り直すのを待たずに外す
  const hiddenItems = (): ItemSummary[] =>
    hidden
      .map((h) => store.item(h.item.id) ?? h.item)
      .filter((x) => x.state === "hidden" && (!project || x.project_id === project));
  function loadHidden(): void {
    const key = store.data.items
      .filter((x) => x.state === "hidden")
      .map((x) => x.id)
      .join();
    if (key === hiddenKey) return;
    hiddenKey = key;
    // 戻したものは忘れる（隠し直したあとに取れなくても、前の理由を出さない）
    hidden = hidden.filter((h) => (store.item(h.item.id) ?? h.item).state === "hidden");
    const mine = ++hiddenAsked;
    store.call("list_hidden", {}).then(
      (out) => {
        // あとから変わっていたら、そちらの答えを使う（同じものを隠し直すと、理由だけが変わる）
        if (hiddenAsked !== mine) return;
        hidden = out.items;
        update();
      },
      () => {
        // 次に何かが変わったときに、もう一度取る
        if (hiddenAsked === mine) hiddenKey = null;
      }
    );
  }
  function restore(id: string): void {
    const x = store.item(id) ?? hidden.find((h) => h.item.id === id)?.item;
    if (!x) return;
    // 戻すと、同じ場所に次の行が来る
    const done = onePress();
    void once(`item:${id}`, () => store.call("unhide", { item_id: id }))
      .then((out) => {
        if (!out) return;
        notify(x.title, "Moved back to To decide", {
          button: '<button type="button" data-sendopen><kbd>O</kbd>Open</button>',
          open: () => onJump(id)
        });
      }, failed(x.title))
      .finally(done);
  }
  // いまの並べ方・まとめ方（プロジェクトで絞っているときは、プロジェクトでまとめない）
  const sortBy = (): SortKey => (tab === "decide" ? prefs().sort_to_decide : prefs().sort_others);
  const groupBy = (): GroupKey =>
    hiddenOn || (prefs().group_by === "project" && project) ? "none" : prefs().group_by;
  const groupKey = (x: ItemSummary): string =>
    groupBy() === "project" ? (x.project_id ?? "") : itemSource(x).key;
  const isDefault = (): boolean =>
    sortBy() === (tab === "decide" ? "priority" : "newest") &&
    prefs().group_by === "none" &&
    (tab !== "decide" || prefs().show_fyi);
  function visible(): ItemSummary[] {
    let L = inTab().filter((x) => source === "all" || itemSource(x).key === source);
    if (hiddenOn) return L;
    if (tab === "decide" && !prefs().show_fyi) L = L.filter((x) => !isFyi(x));
    const s = sortBy();
    const newest = (a: ItemSummary, b: ItemSummary): number => b.arrived_at - a.arrived_at;
    L.sort(
      s === "priority"
        ? (a, b) => PRI[b.priority] - PRI[a.priority] || Number(isFyi(a)) - Number(isFyi(b)) || newest(a, b)
        : s === "oldest"
          ? (a, b) => -newest(a, b)
          : newest
    );
    if (groupBy() === "none") return L;
    // まとまりの順は、いちばん上に来る1件の順（Priority なら急ぎの多いまとまりが上）
    const first = new Map<string, number>();
    L.forEach((x, i) => {
      if (!first.has(groupKey(x))) first.set(groupKey(x), i);
    });
    return L.sort((a, b) => (first.get(groupKey(a)) ?? 0) - (first.get(groupKey(b)) ?? 0));
  }
  const groupName = (name = ""): string =>
    name ? `<span translate="no">${esc(name)}</span>` : "<span>No project</span>";
  // x：まとまりの、いちばん上の1件
  function groupHead(x: ItemSummary, n: number, i: number): string {
    const lead =
      groupBy() === "project"
        ? `${projMark(store.project(x.project_id))}${groupName(store.project(x.project_id)?.name)}`
        : `${itemSource(x).mark}<span>${esc(itemSource(x).name)}</span>`;
    return `<li class="ibx-group" style="--i:${i}">${lead}<em>${n}</em></li>`;
  }

  type Draw = (el: Element, html: string) => void;
  function renderTabs(draw: Draw = paint): void {
    draw(
      tabsEl,
      TABS.map(([id, label]) => {
        const n = id === "done" ? 0 : inState(STATE_OF[id]).length;
        const on = id === tab && !hiddenOn;
        return `<button type="button" class="ibx-tab${on ? " is-on" : ""}" role="tab" aria-selected="${on}" data-tab="${id}">${label}${n ? `<em>${n}</em>` : ""}</button>`;
      }).join("")
    );
  }

  // 絞っていたところの最後の1件が片づいたら、絞り込みもやめる（印が消えて、外せなくなるため）
  // 残っているかは、一覧と同じ決まりで見る（隠している FYI だけが残っていても、一覧は空）
  function freeFilter(): void {
    if (source !== "all" && !visible().length) source = "all";
  }
  function renderChips(draw: Draw = paint): void {
    freeFilter();
    const groups = new Map<string, { mark: string; name: string; n: number }>();
    for (const x of inTab()) {
      const src = itemSource(x);
      const group = groups.get(src.key);
      if (group) group.n++;
      else groups.set(src.key, { mark: src.mark, name: src.name, n: 1 });
    }
    draw(
      chipsEl,
      `<button type="button" class="ibx-chip is-text${source === "all" ? " is-on" : ""}" data-src="all">All</button>` +
        [...new Set([...keysOf(SOURCES), ...groups.keys()])]
          .map((k) => {
            const group = groups.get(k);
            return group
              ? `<button type="button" class="ibx-chip${source === k ? " is-on" : ""}" data-src="${esc(k)}" aria-label="${esc(group.name)}">${group.mark}<em>${group.n}</em></button>`
              : "";
          })
          .join("")
    );
    const n = tab === "done" ? hiddenItems().length : 0;
    draw(
      hiddenBtnEl,
      n || hiddenOn
        ? `<button type="button" class="ibx-chip${hiddenOn ? " is-on" : ""}" data-hidden aria-pressed="${hiddenOn}">${ICON.eye}<span>Hidden items</span><em>${n}</em></button>`
        : ""
    );
  }

  function renderNotices(draw: Draw = paint): void {
    draw(
      noticesEl,
      store.data.notices
        .map(
          // 一覧の行やタブと見分けがつくよう、橙の枠のカードにする（どのアプリか・何が起きるか・直すボタン）
          (n) =>
            `<div class="ibx-notice" role="status" data-notice="${esc(n.connector_id)}"><span class="ibx-notice-ic">${sourceMark(n.service)}<i aria-hidden="true">!</i></span><span class="ibx-notice-tx"><b>${esc(SOURCES[n.service].name)} is disconnected</b><small>${esc(APPS[n.service].lost ?? "Nothing new will come in until you reconnect.")}</small></span><button type="button" class="ibx-notice-fix">Reconnect</button><button type="button" class="ibx-notice-x" data-dismiss="${esc(n.id)}" aria-label="Later">${ICON.close}</button></div>`
        )
        .join("")
    );
  }

  // 止める・続けるボタンが出る行（S が効くのも同じ）
  const canHalt = (x: ItemSummary): boolean => !x.app && tab === "progress" && x.work_state !== "queued";
  function whyHidden(id: string): string {
    const h = hidden.find((x) => x.item.id === id);
    return h?.by === "rule" ? "Hidden by a rule" : h?.reason ? `Reason: ${h.reason}` : "";
  }
  function endHtml(x: ItemSummary): string {
    if (hiddenOn)
      return `<button type="button" class="st-btn is-sm" data-act="restore">${ICON.back}Restore</button>`;
    if (tab === "decide") return bars(x.priority);
    if (tab !== "progress" || !x.work_state) return "";
    const cls = x.work_state === "queued" ? " is-queued" : x.work_state === "stopped" ? " is-stopped" : "";
    return `<span class="ibx-work${cls}">${x.resume_at ? "Continues " + esc(resumeTime(x.resume_at)) : WORK_NAME[x.work_state]}</span>`;
  }
  function renderList(anim = true, draw: Draw = paint): void {
    const V = visible();
    listEl.classList.toggle("is-done", tab === "done" && !hiddenOn);
    listEl.classList.toggle("is-hidden", hiddenOn);
    listEl.classList.toggle("is-two", prefs().inbox_rows === "two_lines"); // 設定の Inbox rows：題の下に AI の一言
    if (!V.length) {
      draw(
        listEl,
        `<li class="ibx-empty">${hiddenOn ? "Nothing is hidden" : tab === "decide" ? "Nothing to decide" : "Nothing here"}</li>`
      );
      return;
    }
    const at = V.findIndex((x) => x.id === selId);
    select(at >= 0 && sel >= 0 ? at : Math.min(sel, V.length - 1), V);
    const grouped = groupBy() !== "none";
    const counts = new Map<string, number>();
    if (grouped) V.forEach((x) => counts.set(groupKey(x), (counts.get(groupKey(x)) || 0) + 1));
    draw(
      listEl,
      V.map((x, i) => {
        const head =
          grouped && (i === 0 || groupKey(V[i - 1] ?? x) !== groupKey(x))
            ? groupHead(x, counts.get(groupKey(x)) ?? 0, i)
            : "";
        const unread = tab === "decide" && x.unread;
        const line = hiddenOn ? whyHidden(x.id) : x.resume_at && x.ai_line === "Stopped" ? null : x.ai_line;
        return `${head}<li class="ibx-row${i === sel ? " is-sel" : ""}${priFor === x.id ? " is-menu" : ""}${isFyi(x) && tab === "decide" ? " is-low" : ""}${unread ? " is-unread" : ""}" data-key="${esc(x.id)}" data-i="${i}" data-id="${esc(x.id)}" style="--i:${i}">
        ${unread ? '<i class="ibx-unread" aria-label="Unread"></i>' : ""}
        <span class="ibx-mark">${itemSource(x).mark}</span>
        <span class="ibx-name"${x.sender ? ' translate="no"' : ""}>${esc(nameOf(x))}</span>
        <span class="ibx-line"><span class="ibx-title" translate="no">${esc(x.title)}</span>${line ? `<span class="ibx-ai">${esc(line)}</span>` : ""}</span>
        <span class="ibx-end">${endHtml(x)}${hiddenOn ? "" : `<span class="ibx-time">${timeLabel(x.arrived_at)}</span>`}</span>
        ${
          tab === "decide"
            ? `<span class="ibx-hover">
                <button type="button" class="ibx-hb${priFor === x.id ? " is-on" : ""}" aria-label="Change priority" aria-haspopup="menu" data-act="pri">${ICON.priority}</button>
                <button type="button" class="ibx-hb" aria-label="Mark done" data-act="done">${ICON.done}</button>
                <button type="button" class="ibx-hb" aria-label="Hide" data-act="hide">${ICON.hide}</button>
              </span>`
            : canHalt(x)
              ? `<span class="ibx-hover">${haltBtn(x.work_state === "stopped", "ibx-hb", 'data-act="halt"')}</span>`
              : ""
        }
      </li>`;
      }).join("")
    );
    if (!anim) return;
    listEl.classList.remove("is-entering");
    void listEl.offsetWidth;
    listEl.classList.add("is-entering");
  }
  function select(i: number, V = visible()): void {
    sel = i;
    selId = V[i]?.id ?? null;
  }

  // ユーザーが選んだ
  function pick(i: number, V = visible()): void {
    picks++;
    select(i, V);
  }

  function currentTitle(): InboxTitle {
    return project ? { title: "Inbox", project: store.project(project) } : { title: "Inbox" };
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
      ${tab === "decide" ? `<div class="hr"></div><button type="button" class="ak-mi" role="menuitemcheckbox" aria-checked="${prefs().show_fyi}" data-vfyi>${ICON.fyi}<span class="tx">Show FYI<small>Reports that don’t need a decision</small></span>${prefs().show_fyi ? '<span class="chk">✓</span>' : ""}</button>` : ""}
      ${isDefault() ? "" : `<div class="hr"></div><button type="button" class="ak-mi is-muted" data-vreset>${ICON.reset}<span class="tx">Reset</span></button>`}
    </div>`;
    playSegs(viewEl, prev);
  }
  type View = OpInput<"set_view">["changes"];
  // Priority で並べられるのは To decide だけ
  const sortTo = (k: SortKey): View =>
    tab === "decide" ? { sort_to_decide: k } : k === "priority" ? {} : { sort_others: k };
  function setView(changes: View): void {
    const at = picks;
    store.call("set_view", { changes }).then(() => {
      if (at === picks) select(-1);
      renderView();
      renderList();
    }, failed("Sort and view"));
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
    if (sort) setView(sortTo(sort));
    else if (group) setView({ group_by: group });
    else if (b.hasAttribute("data-vfyi")) setView({ show_fyi: !prefs().show_fyi });
    else if (b.hasAttribute("data-vreset"))
      setView({ ...sortTo(tab === "decide" ? "priority" : "newest"), group_by: "none", show_fyi: true });
  });
  // メニューの外を押すと閉じる
  document.addEventListener("pointerdown", (e) => {
    if (viewOpen && !viewEl.contains(targetOf(e)) && !viewBtn.contains(targetOf(e))) closeView();
  });

  // ---------- 完了（E）・非表示（X）。案件を開かずに一覧のまま片づける ----------
  // どれも、押したときの案件（x）だけに効く。取り消しは、出した知らせが持つ
  // back：片づけたものを戻したら、元の行（番号）を選び直す
  function toast(
    x: ItemSummary,
    status: string,
    undo_id: string | undefined,
    back?: number,
    title = x.title
  ): void {
    const undo = (): void => {
      const at = picks;
      void once(`undo:${undo_id}`, () => store.call("undo", { undo_id: undo_id ?? "" })).then((out) => {
        if (!out) return;
        shown.close();
        const mine = back !== undefined && at === picks;
        if (mine) {
          selId = out.item.id;
          sel = back;
        }
        renderTabs();
        renderChips();
        renderList(false);
        if (mine) markSelected();
      }, undoFailed(x.title));
    };
    const shown = notify(
      title,
      status,
      undo_id === undefined
        ? {}
        : {
            wrap: title !== x.title,
            button: '<button type="button" data-iundo><kbd>Z</kbd>Undo</button>',
            line: true,
            undo
          }
    );
  }
  const waits = (x: ItemSummary | undefined): x is ItemSummary => x?.state === "needs_decision";
  // 断られたら、行はそのまま残る
  function settle(x: ItemSummary | undefined, reason?: string | null): void {
    if (!waits(x)) return;
    const i = visible().findIndex((y) => y.id === x.id),
      at = picks;
    // 片づくと、同じ場所に次の行が来る
    const done = onePress();
    void once(`item:${x.id}`, () =>
      reason === undefined
        ? store.call("mark_done", { item_id: x.id })
        : store.call("hide", { item_id: x.id, reason })
    )
      .then((out) => {
        if (!out) return;
        freeFilter();
        if (at === picks) select(Math.min(Math.max(i, 0), visible().length - 1));
        renderTabs();
        renderChips();
        renderList(false);
        toast(x, out.item.ai_line ?? "", out.undo?.id, i);
      }, failed(x.title))
      .finally(done);
  }
  // 非表示は、理由を聞いてから（書けば次から同じものを隠す。案件の画面と同じ小窓）
  function openWhy(x: ItemSummary | undefined): void {
    if (waits(x)) askWhy(x.id, "iwhy", (reason) => settle(store.item(x.id), reason));
  }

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
    priEl.innerHTML = priMenu(x.priority, `is-right is-new${up ? " is-up" : ""}`);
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
    const x = store.item(priFor);
    const to = oneOf(PRI_ORDER, b.dataset.setpri);
    priFor = null;
    priEl.innerHTML = "";
    // メニューが閉じると、下から行が出てくる。同じ押し方で、その行を開かないように
    const done = onePress(),
      at = picks;
    if (!x || !to || x.priority === to) {
      renderList(false);
      return done();
    }
    void once(`item:${x.id}`, () => store.call("set_priority", { item_id: x.id, priority: to })).then(
      (out) => {
        done();
        if (!out) return;
        const mine = at === picks;
        if (mine) select(visible().findIndex((y) => y.id === x.id));
        renderList(false);
        if (mine) markSelected();
        toast(
          x,
          `Priority: ${PRI_NAME[to]}`,
          out.undo?.id,
          undefined,
          out.learned ? learnedLine(x, to) : x.title
        );
      },
      (error: unknown) => {
        done();
        renderList(false);
        failed(x.title)(error);
      }
    );
  });
  document.addEventListener("pointerdown", (e) => {
    if (priFor && !priEl.contains(targetOf(e)) && !near(e, ".ibx-hb.is-on")) closePri();
  });

  function markSelected(): void {
    selId = visible()[sel]?.id ?? null;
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
    newTurn();
    closeWhy();
    tab = to;
    hiddenOn = false;
    source = "all";
    pick(-1);
    render();
  });
  hiddenBtnEl.addEventListener("click", (e) => {
    if (!near(e, "[data-hidden]")) return;
    newTurn();
    closeWhy();
    hiddenOn = !hiddenOn;
    source = "all";
    pick(-1);
    render();
  });

  chipsEl.addEventListener("click", (e) => {
    const c = near(e, "[data-src]");
    const to = c?.dataset.src;
    if (!to) return;
    newTurn();
    closeWhy();
    source = to;
    pick(-1);
    renderChips();
    renderList();
  });

  noticesEl.addEventListener("click", (e) => {
    const f = near(e, ".ibx-notice-fix");
    if (f) return onNoticeFix(f.closest<HTMLElement>("[data-notice]")?.dataset.notice ?? "");
    const d = near(e, "[data-dismiss]");
    if (!d) return;
    void store.call("dismiss_notice", { notice_id: d.dataset.dismiss ?? "" }).catch(failed("Inbox"));
  });

  function openRow(i: number): void {
    const V = visible();
    const x = V[i];
    if (!x) return;
    closeWhy();
    pick(i, V);
    if (priFor) {
      priFor = null;
      priEl.innerHTML = "";
    }
    // To decide は案件の画面。In progress・Done は、やり取りと作業の記録を見る画面（スレッドと同じ）
    if (x.state === "needs_decision")
      onOpen(
        x.id,
        V.map((y) => y.id)
      );
    else onOpenThread(x.id);
  }

  function halt(x: ItemSummary): void {
    void once(`run:${x.id}`, () =>
      store.call(x.work_state === "stopped" ? "resume_run" : "stop_run", { item_id: x.id })
    ).catch(failed(x.title, { engine: itemSource(x).engine }));
  }
  listEl.addEventListener("click", (e) => {
    const r = near(e, ".ibx-row");
    if (!r) return;
    const a = near(e, "[data-act]");
    if (hiddenOn) {
      if (a) restore(r.dataset.id ?? "");
      return;
    }
    // 番号ではなく、押した行に書いてある案件
    const at = visible().findIndex((y) => y.id === r.dataset.id),
      x = store.item(r.dataset.id);
    if (a?.dataset.act === "halt") {
      if (x) halt(x);
      return;
    }
    if (a) return a.dataset.act === "pri" ? togglePri(at) : a.dataset.act === "done" ? settle(x) : openWhy(x);
    if (near(e, ".ibx-hb")) return;
    openRow(at);
  });

  // J/K か上下の矢印で行を選び、Enter で開く
  onKeys("menu", (e) => {
    if (e.key === "Escape" && (closePri() || closeView())) e.preventDefault();
  });
  onKeys("screen", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || root.hidden || near(e, FIELD)) return;
    // 非表示の一覧でできるのは、戻すことだけ
    if (hiddenOn) return;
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
      const x = store.item(selId);
      if (e.key === "e") settle(x);
      else openWhy(x);
      return;
    }
    if (e.key.toLowerCase() === "s") {
      const x = store.item(selId);
      if (!x || !canHalt(x)) return;
      e.preventDefault();
      halt(x);
      return;
    }
    if (e.key === "j" || e.key === "ArrowDown") pick(Math.min(n - 1, sel + 1));
    else if (e.key === "k" || e.key === "ArrowUp") pick(Math.max(0, sel - 1));
    else return;
    e.preventDefault();
    closeWhy();
    markSelected();
  });

  // できごとが届いたとき。並べ方のメニューと優先度のメニューは、開いたままにする
  function update(): void {
    loadHidden();
    if (project && (store.project(project)?.archived ?? true)) project = null;
    if (priFor && !visible().some((x) => x.id === priFor)) {
      priFor = null;
      priEl.innerHTML = "";
    }
    renderTabs(repaint);
    renderChips(repaint);
    renderNotices(repaint);
    renderList(false, repaint);
    onTitleChange(currentTitle());
  }
  render();
  loadHidden();
  // 「3m」を進める。変わった行だけが直る
  setInterval(() => {
    if (!root.hidden) renderList(false, repaint);
  }, 30_000);

  return {
    update,
    closeView: () => {
      closePri();
      return closeView();
    },
    setProject(id) {
      closeWhy();
      project = id || null;
      source = "all";
      pick(-1);
      render();
    },
    // 案件の画面から戻ったときや、判断して件数が変わったときに描き直す
    refresh() {
      render();
    },
    // タブを切り替えて描き直す（スレッドから戻ったときは In progress）
    showTab(id) {
      tab = id;
      hiddenOn = false;
      source = "all";
      pick(-1);
      render();
    },
    // いまのタブとプロジェクト（起動したとき前の画面に戻るため）
    state: () => ({ tab, project }),
    currentTitle
  };
}
