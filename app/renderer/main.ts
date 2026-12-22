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
import "./styles/settings.css";
import "./styles/search.css";
import "./styles/welcome.css";
import "./styles/tour.css";
import "./styles/platform.css";
import { initSidebar } from "./shell/sidebar";
import { initSidebarNav, type Place, type SidebarNav } from "./shell/sidebar-nav";
import { initSearch } from "./shell/search";
import { initSending, type Sending } from "./shell/sending";
import { initKeys } from "./shell/keys";
import { initProjectEditor, type ProjectEditor } from "./shell/project-edit";
import { initInbox, type Inbox, type InboxTitle, type TabKey } from "./screens/inbox";
import { initItem, type ItemChrome, type ItemScreen } from "./screens/item";
import { initNewThread, type NewThread, type NewThreadOptions } from "./screens/new-thread";
import { initSettings, INDEX, NAME, type SettingsScreen } from "./screens/settings";
import { initTour, type Tour } from "./screens/tour";
import { initWelcome, type Welcome } from "./screens/welcome";
import { ITEMS, PROJECTS } from "./data/demo";
import { prefs, applyLook, type PrefKey } from "./shell/prefs";
import { startI18n, setLang } from "./shell/i18n";
import { projMark, PROJ_COLORS } from "./shell/project-mark";
import { esc, keysOf, must, near, need, oneOf } from "./shell/dom";

const $ = (id: string): HTMLElement => must(document.getElementById(id), id);
const button = (id: string): HTMLButtonElement => need<HTMLButtonElement>(document, `#${id}`);
document.documentElement.dataset.os = new URLSearchParams(location.search).get("os") || "mac";

// 画面の言語：英語で組み立てた画面を、その場で設定の言語に訳す（shell/i18n.ts）
startI18n(prefs.lang, document.body);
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
  button("navBack").disabled = true;
  setInboxTitle(inbox.currentTitle());
}
function setInboxTitle({ title, project }: InboxTitle): void {
  if (itemOpen() || threadOpen()) return;
  $("pageTitle").innerHTML = project
    ? `${esc(title)}<span class="sep">/</span>${projMark(project)}${esc(project.name)}`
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
      `<button type="button" class="crumb-link" data-back>Inbox</button><span class="sep">/</span><span class="crumb-now">${esc(o.title)}</span>`;
    $("pager").textContent = `${o.pos} / ${o.total}`;
    button("itemPrev").disabled = !o.canPrev;
    button("itemNext").disabled = !o.canNext;
  }
}

// 新しいスレッド：真ん中に箱。送ると、同じ場所がスレッドの画面になる
const setThreadChrome: NewThreadOptions["onChrome"] = ({ view, title, done }) => {
  setFwd(null);
  $("inbox").hidden = true;
  $("chromeInbox").hidden = false;
  $("chromeItem").hidden = true;
  // 並べ方は一覧だけ。New thread は、もうその画面にいるときは出さない
  $("viewOptions").hidden = true;
  $("newThreadTop").hidden = view === "new";
  button("navBack").disabled = false;
  $("pageTitle").innerHTML =
    view === "new"
      ? `<button type="button" class="crumb-link" data-back>Inbox</button><span class="sep">/</span><span class="crumb-now">New thread</span>`
      : `<button type="button" class="crumb-link" data-back>${done ? "Done" : "In progress"}</button><span class="sep">/</span><span class="crumb-now">${esc(title)}</span>`;
};

// ---------- 画面 ----------
const inbox: Inbox = initInbox({
  root: $("inbox"),
  viewBtn: $("viewOptions"),
  layer: $("toastLayer"),
  onChange: () => nav.renderCounts(),
  onTitleChange: setInboxTitle,
  onOpen: (id, ids) => item.open(id, ids),
  onOpenThread: (id) => thread.openThread(id),
  // 知らせの帯の「Reconnect」：設定の Apps を開いて、そのつながる先を選んでおく
  onNoticeFix: (id) => settings.open({ page: "apps", app: id })
});

const thread: NewThread = initNewThread({
  root: $("newThreadView"),
  onChrome: setThreadChrome,
  onOpenSettings: (page) => settings.open({ page }),
  onChange: () => {
    nav.renderCounts();
    inbox.refresh();
  },
  onExit: (from, id, tab) => {
    $("inbox").hidden = false;
    if (from === "thread") inbox.showTab(tab);
    else inbox.refresh();
    showInboxChrome();
    setFwd(from === "thread" && id ? { type: "thread", id } : { type: "new" });
  }
});

// New thread を開く（案件を開いていたら閉じてから）
// proj：右クリックの New thread here から（そのプロジェクトを選んだ状態で始める）
function openNewThread({ proj }: { proj?: string } = {}): void {
  inbox.closeView();
  if (itemOpen()) item.exit();
  if (threadOpen() && thread.view() === "new" && !proj) return thread.focus();
  thread.open({ proj });
}

const item: ItemScreen = initItem({
  root: $("item"),
  layer: $("toastLayer"),
  moreBtn: $("itemMore"),
  onSent: (x) => sending.sent(x),
  onChrome: setItemChrome,
  onChange: () => {
    nav.renderCounts();
    inbox.refresh();
  },
  onExit: (was) => {
    $("inbox").hidden = false;
    inbox.refresh();
    showInboxChrome();
    setFwd(was ? { type: "item", ...was } : null);
  }
});

// 設定：アプリの上に開く小窓。つながる先やプロジェクトを変えたら、サイドバーと Inbox を描き直す
// プロジェクトを作る・直す小窓（サイドバーの + と右クリック、設定の Projects から）
const projectEditor: ProjectEditor = initProjectEditor({
  app: $("app"),
  toastLayer: $("toastLayer"),
  onNewThread: (id) => openNewThread({ proj: id }),
  onChange: () => {
    nav.renderCounts();
    inbox.refresh();
    settings.refresh();
  }
});

const settings: SettingsScreen = initSettings({
  root: $("settings"),
  onPrefs,
  onEditProject: (id, anchor) => projectEditor.open({ id, anchor }),
  // 自動の作業の最初のスレッドを開く
  onOpenThread: (id) => {
    if (itemOpen()) item.exit();
    thread.openThread(id);
  },
  onChange: () => {
    nav.renderCounts();
    inbox.refresh();
    welcome.refresh();
  }
});

// 判断待ちの並び（案件の画面で、前後に移る順）
const decideIds = (): string[] => ITEMS.filter((y) => y.state === "decide").map((y) => y.id);
// サイドバーと検索から、案件・プロジェクト・設定を開く
function navTo({ type, id }: Place): void {
  if (type === "settings") return settings.open();
  if (type === "inbox" || type === "project") {
    if (itemOpen()) item.exit();
    if (threadOpen()) thread.exit();
    setFwd(null);
    inbox.setProject(type === "project" ? id : null);
  } else if (type === "item") {
    const x = ITEMS.find((y) => y.id === id);
    if (x?.state === "decide" && threadOpen()) thread.exit();
    if (x?.state === "decide") item.open(x.id, decideIds());
    // もう決めた案件（In progress・Done）は、やり取りと作業の記録の画面で開く
    else if (x && x.state !== "hidden") {
      if (itemOpen()) item.exit();
      thread.openThread(x.id);
    }
  }
}

const nav: SidebarNav = initSidebarNav({
  root: $("sidebar"),
  onEditProject: (id, anchor) => projectEditor.open({ id, anchor }),
  onProjectMenu: (id, anchor, x, y) => projectEditor.openMenu({ id, anchor, x, y }),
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
  if (f.type === "item" && ITEMS.find((x) => x.id === f.id)?.state === "decide") item.open(f.id, f.ids);
  else if (f.type === "thread") thread.openThread(f.id);
  else if (f.type === "new") openNewThread();
  else setFwd(null);
});

// 上の帯のボタン
$("navBack").addEventListener("click", () => {
  if (threadOpen()) thread.exit();
  else if (itemOpen()) item.exit();
});
$("pageTitle").addEventListener("click", (e) => {
  if (!near(e, "[data-back]")) return;
  if (threadOpen()) thread.exit();
  else item.exit();
});
$("newThreadTop").addEventListener("click", () => openNewThread());
$("itemPrev").addEventListener("click", () => item.go(-1));
$("itemNext").addEventListener("click", () => item.go(1));
$("itemDone").addEventListener("click", () => item.done());

// N で New thread（入力中・検索中は除く）
document.addEventListener("keydown", (e) => {
  if (e.key !== "n" && e.key !== "N") return;
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  if (near(e, "input, textarea, [contenteditable], [role=dialog]")) return;
  if (document.querySelector<HTMLElement>(".search-scrim:not([hidden])")) return;
  e.preventDefault();
  openNewThread();
});

// ⌘, で設定（開いているあいだのキーは設定の中で受ける）
document.addEventListener("keydown", (e) => {
  if (e.key !== "," || !(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing) return;
  e.preventDefault();
  settings.open();
});

// Inbox に戻ったあとでも、Z / O で直前の判断を取り消せる
document.addEventListener("keydown", (e) => {
  if (itemOpen() || threadOpen() || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  if (near(e, "input, textarea, [contenteditable]")) return;
  if ((e.key === "z" || e.key === "o") && $("toastLayer").querySelector<HTMLElement>("[data-undo]"))
    item.undo();
});

initSearch({
  trigger: $("searchOpen"),
  scrim: $("search"),
  input: need<HTMLInputElement>(document, "#searchInput"),
  body: $("searchBody"),
  settings: INDEX.map(([page, name, keys]) => [page, name, keys, NAME[page]]),
  onOpen: ({ type, id }) => {
    if (type === "settings") return settings.open({ page: oneOf(keysOf(NAME), id) });
    if (type === "project") nav.setCurrent("project", id);
    navTo({ type, id });
  }
});

// 任せた相手から次が届いたとき（デモ）
const sending: Sending = initSending({
  layer: $("toastLayer"),
  onChange: () => {
    nav.renderCounts();
    inbox.refresh();
  },
  onOpen: (id) => navTo({ type: "item", id })
});

// キー一覧（? か サイドバー下の ⌨）。はじめてだけ右上で教える
const keys = initKeys({
  root: $("keys"),
  trigger: $("keysOpen"),
  toastLayer: $("toastLayer"),
  screen: () => (itemOpen() ? "item" : threadOpen() ? "thread" : "inbox"),
  blocked: () => settings.isOpen() || !!document.querySelector<HTMLElement>(".search-scrim:not([hidden])")
});

// はじめて開いたとき。練習 → 準備の画面の順で、それぞれ1回だけ出す（設定の Data ですべて消すと、また出る）
const TOUR_KEY = "octree.tour.v1",
  WELCOME_KEY = "octree.welcome.v1";
const welcome: Welcome = initWelcome({
  root: $("welcome"),
  onConnect: (src) => settings.connectApp(src),
  onDone: (folders) => {
    // まだどのプロジェクトにもないフォルダだけ、フォルダの名前で新しく作る
    folders
      .filter((f) => !Object.values(PROJECTS).some((p) => p.folders?.includes(f)))
      .forEach((f) => {
        const n = Object.keys(PROJECTS).length;
        PROJECTS[`w${n}`] = {
          name: f.split("/").pop() ?? f,
          color: PROJ_COLORS[n % PROJ_COLORS.length] ?? PROJ_COLORS[0],
          folders: [f]
        };
      });
    nav.renderCounts();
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

// ---------- 設定を画面に効かせる ----------
// 文字の大きさ・動き・時刻・Inbox の行・送るキー。言語は全部の画面を描き直す
function onPrefs(k: PrefKey): void {
  if (k === "size" || k === "motion") {
    applyLook();
    return thread.refresh();
  }
  if (k === "scenery") return thread.refresh();
  if (k === "lang") {
    setLang(prefs.lang);
    tour.refresh();
  }
  if (k === "rows" || k === "time" || k === "send" || k === "lang") {
    inbox.refresh();
    item.refresh();
    thread.refresh();
  }
}
applyLook();

// ---------- Open to：起動したとき、前に開いていた画面に戻る ----------
const LAST_KEY = "octree.last.v1";
// 閉じたときの画面。スレッドなら、もう残っていないこともある
type Where =
  { type: "item" | "thread"; id: string | null } | { type: "inbox"; tab: TabKey; project: string | null };
function saveLast(): void {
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
    const { type, id } = w;
    if (type === "item" && id && ITEMS.find((x) => x.id === id)?.state === "decide")
      item.open(id, decideIds());
    // スレッドはこの試作では残らないので、Inbox に戻す
    return;
  }
  const last = w.project && PROJECTS[w.project];
  if (w.project && last && !last.archived) {
    inbox.setProject(w.project);
    nav.setCurrent("project", w.project);
  }
  if (w.tab && w.tab !== "decide") inbox.showTab(w.tab);
}

showInboxChrome();
if (prefs.openTo === "last") restoreLast();
