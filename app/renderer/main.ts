import "./shell/migrate";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/sidebar-nav.css";
import "./styles/inbox.css";
import "./styles/item.css";
import "./styles/agent-ui.css";
import "./styles/ask.css";
import "./styles/new-thread.css";
import "./styles/past.css";
import "./styles/settings.css";
import "./styles/search.css";
import "./styles/welcome.css";
import "./styles/tour.css";
import "./styles/platform.css";
import { initSidebar } from "./shell/sidebar";
import { initSidebarNav, type Place, type SidebarNav } from "./shell/sidebar-nav";
import { initSearch } from "./shell/search";
import { initSending } from "./shell/sending";
import { initKeys } from "./shell/keys";
import { FIELD, initFront, onKeys } from "./shell/front";
import { initPress } from "./shell/press";
import { initTip } from "./shell/tip";
import { initToast } from "./shell/toast";
import { tellRule } from "./shell/learned";
import { initChatLoader } from "./shell/chat-loader";
import { newTurn } from "./shell/turn";
import { closeWhy } from "./shell/why";
import { initProjectAdd } from "./shell/project-add";
import { initProjectEditor, type ProjectEditor } from "./shell/project-edit";
import { initFolderPath } from "./shell/folder-path";
import { initInbox, type Inbox, type InboxTitle, type TabKey } from "./screens/inbox";
import { initItem, type ItemChrome, type ItemScreen, type Shown, type Taken } from "./screens/item";
import { isPlainAnswer } from "./screens/item-view";
import { initNewThread, type NewThread, type NewThreadOptions } from "./screens/new-thread";
import { initSettings, INDEX, NAME, type SettingsScreen } from "./screens/settings";
import { initTour, type Tour } from "./screens/tour";
import { initWelcome, type Welcome } from "./screens/welcome";
import type { Settings } from "@shared/model/settings";
import { api } from "./api";
import { store } from "./store";
import { applyLook, prefs } from "./shell/prefs";
import { flushDrafts, moveDraft, pruneDrafts } from "./shell/drafts";
import { typed, whenTyped } from "./shell/paint";
import { covered, whenClear } from "./shell/front";
import { startI18n, setLang } from "./shell/i18n";
import { projMark } from "./shell/project-mark";
import { esc, keysOf, must, near, need, oneOf } from "./shell/dom";

const $ = (id: string): HTMLElement => must(document.getElementById(id), id);
const button = (id: string): HTMLButtonElement => need<HTMLButtonElement>(document, `#${id}`);
document.documentElement.dataset.os = new URLSearchParams(location.search).get("os") || "mac";
// フルスクリーンでは窓のボタンがないので、場所を詰める（platform.css）
api.on("window.changed", ({ fullscreen }) =>
  document.documentElement.toggleAttribute("data-fullscreen", fullscreen)
);

// 窓を開き直したときは、一覧を受け取ってから知らせの先へ進む
let pending: string | null | undefined;
let ready = false;
api.on("notification.open", ({ item_id }) => {
  if (ready) openNotice(item_id);
  else pending = item_id;
});

// 裏から全部を受け取ってから描く。受け取れるまでは、少し間をあけてやり直す
for (;;) {
  try {
    await store.start();
    break;
  } catch {
    await new Promise((done) => setTimeout(done, 500));
  }
}
applyLook();
api.on("rule.learned", (event) => tellRule(event));
// 非表示のものは、はじめの一覧に入っていない。戻したときのために残す。分からなければ、何も捨てない
store.call("list_hidden", {}).then(
  ({ items }) => {
    const hidden = new Set(items.map((x) => x.item.id));
    pruneDrafts((key) => {
      const [kind, id = ""] = key.split(":");
      const state = store.item(id)?.state;
      // スレッドの返信は、終わったあとでも続けて頼める。相談も、作業中と終わったあとに聞ける
      if (kind === "thread") return state !== undefined && state !== "hidden";
      if (kind === "ask") return state !== undefined || hidden.has(id);
      return (
        kind === "new" ||
        kind === "batch" ||
        state === "needs_decision" ||
        state === "hidden" ||
        hidden.has(id)
      );
    });
  },
  () => {}
);
initPress();
initFront();
initToast();
initTip();
const updateChatLoader = initChatLoader();

// 画面の言語：英語で組み立てた画面を、その場で設定の言語に訳す（shell/i18n.ts）
startI18n(prefs().language, document.body);
const itemOpen = (): boolean => !$("item").hidden;
const threadOpen = (): boolean => !$("newThreadView").hidden;
// 進む（→）で開き直すもの
type Forward = { type: "item"; id: string; ids: string[] } | { type: "thread"; id: string } | { type: "new" };
let fwd: Forward | null = null;

initSidebar({
  root: $("app"),
  sidebar: $("sidebar"),
  handle: $("sidebarResize"),
  edge: $("sidebarEdge"),
  toggle: $("sidebarToggle")
});

// ---------- 上の帯 ----------
function showInboxChrome(): void {
  $("chromeInbox").hidden = false;
  $("chromeItem").hidden = true;
  $("viewOptions").hidden = false;
  $("newThreadTop").hidden = false;
  $("threadMore").hidden = true;
  button("navBack").disabled = true;
  setInboxTitle(inbox.currentTitle());
}
function setInboxTitle({ title, project, group }: InboxTitle): void {
  if (itemOpen() || threadOpen()) return;
  // まとめの中身を並べているあいだは、一覧へ戻れるようにする
  button("navBack").disabled = !group;
  $("viewOptions").hidden = !!group;
  $("pageTitle").innerHTML = group
    ? `<button type="button" class="crumb-link" data-back>${esc(title)}</button><span class="sep">/</span><span class="crumb-now">${esc(group)}</span>`
    : project
      ? `${esc(title)}<span class="sep">/</span>${projMark(project)}<span translate="no">${esc(project.name)}</span>`
      : esc(title);
}
function setItemChrome(o: ItemChrome): void {
  if (o.show) {
    setFwd(null);
    inbox.closeView();
    $("inbox").hidden = true;
    $("chromeInbox").hidden = true;
    $("chromeItem").hidden = false;
    button("navBack").disabled = false;
  } else {
    $("pageTitle").innerHTML =
      `<button type="button" class="crumb-link" data-back>Inbox</button><span class="sep">/</span><span class="crumb-now" translate="no">${esc(o.title)}</span>`;
    $("pager").textContent = `${o.pos} / ${o.total}`;
    button("itemPrev").disabled = !o.canPrev;
    button("itemNext").disabled = !o.canNext;
    button("itemDone").disabled = !o.waits;
  }
}

// 新しいスレッド：真ん中に箱。送ると、同じ場所がスレッドの画面になる
const setThreadChrome: NewThreadOptions["onChrome"] = ({ view, title, at }) => {
  setFwd(null);
  $("inbox").hidden = true;
  $("chromeInbox").hidden = false;
  $("chromeItem").hidden = true;
  // 並べ方は一覧だけ。New thread は、もうその画面にいるときは出さない
  $("viewOptions").hidden = true;
  $("newThreadTop").hidden = view === "new";
  $("threadMore").hidden = view === "new";
  button("navBack").disabled = false;
  $("pageTitle").innerHTML =
    view === "new"
      ? `<button type="button" class="crumb-link" data-back>Inbox</button><span class="sep">/</span><span class="crumb-now">New thread</span>`
      : `<button type="button" class="crumb-link" data-back>${{ decide: "Inbox", progress: "In progress", done: "Done" }[at]}</button><span class="sep">/</span><span class="crumb-now" translate="no">${esc(title)}</span>`;
};

// ---------- 画面 ----------
const inbox: Inbox = initInbox({
  root: $("inbox"),
  viewBtn: $("viewOptions"),
  onTitleChange: setInboxTitle,
  onOpen: (id, ids) => item.open(id, ids),
  onOpenThread: (id) => thread.openThread(id),
  onJump: (id) => navTo({ type: "item", id }),
  onNoticeFix: (id) => settings.reconnect(id)
});

const thread: NewThread = initNewThread({
  root: $("newThreadView"),
  moreBtn: $("threadMore"),
  pickProject: (done) => projectAdd.pick(done),
  onChrome: setThreadChrome,
  onOpenSettings: (page) => settings.open({ page }),
  onSettled: () => showDecision(),
  onExit: (from, id, tab) => {
    plain = null;
    $("inbox").hidden = false;
    if (from === "thread") inbox.showTab(tab);
    else inbox.refresh();
    showInboxChrome();
    setFwd(from === "thread" && id ? { type: "thread", id } : { type: "new" });
  }
});

// New thread を開く（案件を開いていたら閉じてから）
// proj：右クリックの New thread here から（そのプロジェクトを選んだ状態で始める）。なければ、いま見ているプロジェクトから
function openNewThread({ proj }: { proj?: string } = {}): void {
  // 開いている途中の案件やスレッドより、あとから頼んだこちらを出す
  newTurn();
  closeWhy();
  inbox.closeView();
  if (itemOpen()) item.exit();
  if (threadOpen() && thread.view() === "new" && !proj) return thread.focus();
  thread.open({ proj, near: inbox.state().project });
}

const item: ItemScreen = initItem({
  root: $("item"),
  moreBtn: $("itemMore"),
  pickProject: (done) => projectAdd.pick(done),
  onChrome: setItemChrome,
  onExit: (was) => {
    $("inbox").hidden = false;
    inbox.refresh();
    showInboxChrome();
    setFwd(was ? { type: "item", ...was } : null);
  },
  onReopen: (id, ids) => {
    if (threadOpen()) thread.exit();
    item.open(id, ids);
  }
});

// 設定：アプリの上に開く小窓。つながる先やプロジェクトを変えたら、サイドバーと Inbox を描き直す
// プロジェクトを変えるメニューと、足す小窓（サイドバーと、設定の Projects から）
const projectEditor: ProjectEditor = initProjectEditor({
  app: $("app"),
  onNewThread: (id) => openNewThread({ proj: id })
});
const projectAdd = initProjectAdd({
  app: $("app"),
  onAdded: (id) => (settings.isOpen() ? settings.flash(`proj-${id}`) : nav.flash(id)),
  onLinkGitHub: () => settings.connectApp("github")
});
initFolderPath($("app"));

const settings: SettingsScreen = initSettings({
  root: $("settings"),
  onAddProject: projectAdd.open,
  onProjectMenu: (id, button) => projectEditor.openMenu(id, "settings", button),
  // 自動の作業の最初のスレッドを開く
  onOpenThread: (id) => {
    navTo({ type: "item", id });
  }
});

// 判断待ちの並び（案件の画面で、前後に移る順）
const decideIds = (): string[] =>
  store
    .listed()
    .filter((y) => y.state === "needs_decision")
    .map((y) => y.id);
// サイドバーと検索から、案件・プロジェクト・設定を開く
function navTo({ type, id }: Place): void {
  if (type === "settings") return settings.open();
  closeWhy();
  if (type === "inbox" || type === "project") {
    newTurn();
    if (itemOpen()) item.exit();
    if (threadOpen()) thread.exit();
    setFwd(null);
    inbox.setProject(type === "project" ? id : null);
  } else if (type === "item") {
    const x = store.item(id);
    if (x?.state === "needs_decision") {
      // いま見ているスレッドで、もう答えを読んでいる
      if (threadOpen() && thread.current() === x.id && isReadingPlain(x.id)) return;
      if (threadOpen()) thread.exit();
      item.open(x.id, decideIds());
    }
    // もう決めた案件（In progress・Done）は、やり取りと作業の記録の画面で開く
    else if (x && x.state !== "hidden") {
      if (itemOpen()) item.exit();
      thread.openThread(x.id);
    }
  }
}

// 非表示のきっかけは一覧にないため、ID から直接読み込む
for (const root of [$("newThreadView"), $("item")]) {
  root.addEventListener("click", (e) => {
    const id = near(e, "[data-trigger]")?.dataset.trigger;
    if (!id) return;
    if (store.item(id)?.state === "needs_decision") return navTo({ type: "item", id });
    if (itemOpen()) item.exit();
    thread.openThread(id);
  });
}

const nav: SidebarNav = initSidebarNav({
  root: $("sidebar"),
  onAddProject: projectAdd.open,
  onProjectMenu: (id, x, y) => projectEditor.openMenu(id, "sidebar", { x, y }),
  onSelect: navTo
});

// 進む：戻る（← ・パンくず・Esc）で閉じた案件やスレッドを、もう一度開く。ほかの画面を開いたら消える
function setFwd(v: Forward | null): void {
  fwd = v;
  button("navForward").disabled = !fwd;
}
$("navForward").addEventListener("click", () => {
  const f = fwd;
  if (!f) return;
  if (f.type === "item" && store.item(f.id)?.state === "needs_decision") item.open(f.id, f.ids);
  else if (f.type === "thread") navTo({ type: "item", id: f.id });
  else if (f.type === "new") openNewThread();
  else setFwd(null);
});

// 上の帯のボタン
$("navBack").addEventListener("click", () => {
  if (threadOpen()) thread.exit();
  else if (itemOpen()) item.exit();
  else inbox.back();
});
$("pageTitle").addEventListener("click", (e) => {
  if (!near(e, "[data-back]")) return;
  if (threadOpen()) thread.exit();
  else if (itemOpen()) item.exit();
  else inbox.back();
});
$("newThreadTop").addEventListener("click", () => openNewThread());
$("itemPrev").addEventListener("click", () => item.go(-1));
$("itemNext").addEventListener("click", () => item.go(1));
$("itemDone").addEventListener("click", () => item.done());

// N で New thread（入力中は除く）、⌘, で設定
onKeys("screen", (e) => {
  if (e.altKey) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key === ",") settings.open();
  else if (!mod && e.key.toLowerCase() === "n" && !near(e, FIELD)) openNewThread();
  else return;
  e.preventDefault();
});

initSearch({
  trigger: $("searchOpen"),
  scrim: $("search"),
  input: need<HTMLInputElement>(document, "#searchInput"),
  body: $("searchBody"),
  settings: INDEX.map(([page, name, keys, pick]) => [
    pick ? `${page}:${pick}` : page,
    name,
    keys,
    NAME[page]
  ]),
  onOpen: ({ type, id }) => {
    if (type === "settings") {
      const [page = "", pick] = id.split(":");
      return settings.open({ page: oneOf(keysOf(NAME), page), pick });
    }
    if (type === "project") nav.setCurrent("project", id);
    navTo({ type, id });
  }
});

// 任せた相手へ、30秒待って送るもの
const sending = initSending({
  layer: $("toastLayer"),
  onOpen: (id) => navTo({ type: "item", id })
});

// キー一覧（? か サイドバー下の ⌨）。はじめてだけ右上で教える
const keys = initKeys({
  root: $("keys"),
  trigger: $("keysOpen"),
  toastLayer: $("toastLayer"),
  screen: () => (itemOpen() ? "item" : threadOpen() ? "thread" : "inbox")
});

// はじめて開いたとき。練習 → 準備の画面の順で、それぞれ1回だけ出す（設定の Data ですべて消すと、また出る）
const TOUR_KEY = "octree.tour.v1",
  WELCOME_KEY = "octree.welcome.v1";
const welcome: Welcome = initWelcome({
  root: $("welcome"),
  onConnect: (src) => settings.connectApp(src),
  onDone: () => {
    try {
      localStorage.setItem(WELCOME_KEY, "1");
    } catch {
      /* 残せなくても続ける */
    }
    keys.showTip();
  }
});
// 先にサンプルで練習して、終わるか飛ばすと、準備の画面へ。準備の前に閉じたら、次は準備の画面から
const tour: Tour = initTour({
  root: $("tour"),
  onDone: () => {
    try {
      localStorage.setItem(TOUR_KEY, "1");
    } catch {
      /* 残せなくても続ける */
    }
    welcome.open();
  }
});
try {
  if (!localStorage.getItem(WELCOME_KEY)) (localStorage.getItem(TOUR_KEY) ? welcome : tour).open();
} catch {
  /* 残せない環境では出さない */
}

setTimeout(() => {
  if (!welcome.isOpen() && !tour.isOpen()) keys.showTip();
}, 1200);

// ---------- 裏からのできごと ----------
// 文字の大きさ・動き・テーマは画面全体に効かせる。時刻・行・送るキーは、このあとの update で変わったところだけが直る
// （はじめから描き直すと、書いている途中の欄が閉じてしまう）
function onSettings(before: Settings): void {
  const now = prefs();
  const changed = (...keys: (keyof Settings)[]): boolean => keys.some((k) => before[k] !== now[k]);
  if (changed("text_size", "reduce_motion", "theme")) applyLook();
  if (changed("reduce_motion", "theme")) updateChatLoader();
  if (changed("language")) {
    setLang(now.language);
    tour.refresh();
  }
  if (changed("text_size", "reduce_motion", "scenery")) thread.refresh();
}
// 見ているスレッドが判断待ちになったら、そのまま案件の画面にする（決めるところは、案件の画面だけにある）
// 中身がそろうまではスレッドを出したままにし、入れ替えは一度に済ませる。あいだに Inbox が出ると、書いている文字が Inbox のキーになる
// ふつうの答えなら、画面は替えない。見ているあいだは会話のまま続けられ、離れたら、いつもどおり To decide に残る
let turning = false,
  again = false,
  waiting = false;
// 見ているスレッドで、そのまま読ませている答え（proposals の id）
let plain: string | null = null;
function isReadingPlain(id: string): boolean {
  const d = plain === null ? undefined : store.detail(id);
  return !!d && d.proposal?.id === plain && isPlainAnswer(d);
}
// 見ているスレッドが判断待ちで、いま替えてよければ、その案件
function toDecide(): string | null {
  const id = threadOpen() && thread.view() === "thread" ? thread.current() : null;
  return id && !thread.isSending() && !covered() && store.item(id)?.state === "needs_decision" ? id : null;
}
function showDecision(): void {
  whenTyped(() => {
    // 設定などを重ねているあいだは替えない。閉じたときに、カーソルが元の欄へ戻れるように
    if (covered() && threadOpen()) {
      if (waiting) return;
      waiting = true;
      return whenClear(() => {
        waiting = false;
        showDecision();
      });
    }
    const id = toDecide();
    if (!id) return;
    // 替えている途中で変わったことは、終わってから見直す
    if (turning) {
      again = true;
      return;
    }
    if (isReadingPlain(id)) return;
    turning = true;
    const next = (retry = false): void => {
      turning = false;
      // 待っているあいだに何かを重ねていたら、閉じてから替える
      if (!again && !retry && !covered()) return;
      again = false;
      showDecision();
    };
    // 中身を取れなかったら、少し待ってからやり直す（できごとのたびに、くり返さない）
    void turnTo(id).then((shown) => (shown === "failed" ? void setTimeout(next, 3000, true) : next()));
  });
}
async function turnTo(id: string): Promise<Shown> {
  const fits = (): boolean => toDecide() === id;
  const d = await store.load(id).catch(() => null);
  if (!d) return "failed";
  await typed();
  if (!fits()) return "late";
  const now = store.detail(id) ?? d;
  if (thread.sawWork() && isPlainAnswer(now)) {
    plain = now.proposal?.id ?? null;
    thread.answered();
    return "shown";
  }
  const take = (): Taken => {
    closeWhy();
    return thread.handOver(() => moveDraft(`thread:${id}`, `reply:${id}`, () => item.update()));
  };
  return item.takeOver(id, decideIds(), take, fits);
}
let wiped = false;
store.on((change) => {
  if (change.type === "deleted") {
    // すべて消したら、この窓に覚えたものも消して、はじめの練習から開き直す
    wiped = true;
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith("octree."))
        .forEach((k) => localStorage.removeItem(k));
    } catch {
      /* 消せなくても開き直す */
    }
    return location.reload();
  }
  if (change.type === "detail") {
    item.update();
    thread.update();
    showDecision();
    return;
  }
  if (change.type === "settings") onSettings(change.before);
  nav.renderCounts();
  inbox.update();
  item.update();
  thread.update();
  showDecision();
  settings.update();
  welcome.refresh();
  sending.update();
});

// ---------- Open to：起動したとき、前に開いていた画面に戻る ----------
const LAST_KEY = "octree.last.v1";
// 閉じたときの画面。スレッドなら、もう残っていないこともある
type Where =
  { type: "item" | "thread"; id: string | null } | { type: "inbox"; tab: TabKey; project: string | null };
function saveLast(): void {
  if (wiped) return;
  flushDrafts();
  const where: Where = itemOpen()
    ? { type: "item", id: item.current() }
    : threadOpen() && thread.current()
      ? { type: "thread", id: thread.current() }
      : { type: "inbox", ...inbox.state() };
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(where));
  } catch {
    /* 残せなくても続ける */
  }
}
window.addEventListener("pagehide", saveLast);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) saveLast();
});
function restoreLast(): void {
  let w: Where | null;
  try {
    w = JSON.parse(localStorage.getItem(LAST_KEY) || "null") as Where | null;
  } catch {
    w = null;
  }
  if (!w) return;
  // 種類のない古い記録は、Inbox のタブとプロジェクトとして読む
  if ("id" in w) {
    const { id } = w;
    const x = id ? store.item(id) : undefined;
    if (x?.state === "needs_decision") item.open(x.id, decideIds());
    else if (x && (x.state === "in_progress" || x.state === "done")) thread.openThread(x.id);
    return;
  }
  const last = store.project(w.project);
  if (w.project && last && !last.archived) {
    inbox.setProject(w.project);
    nav.setCurrent("project", w.project);
  }
  if (w.tab && w.tab !== "decide") inbox.showTab(w.tab);
}

showInboxChrome();
if (prefs().open_to === "last") restoreLast();

function openNotice(id: string | null) {
  if (settings.isOpen()) settings.close();
  if (id) navTo({ type: "item", id });
  else {
    navTo({ type: "inbox" });
    nav.setCurrent("inbox");
    inbox.showTab("decide");
  }
}
ready = true;
if (pending !== undefined) openNotice(pending);
