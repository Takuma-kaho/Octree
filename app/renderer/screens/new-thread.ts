// S03 新しいスレッド
// - New thread（上の帯のボタン・N）で、中身の面がまっさらになり、真ん中に依頼の箱が出る
// - 箱は右パネル（Ask）と同じ入力欄。モデルは箱の中の右。箱の下に、左にプロジェクト、右に優先度と任せ方
// - 箱の下にプロンプトの例。プロジェクトで中身が変わり、書き始めると消える
// - 送ると、同じ場所がスレッドの画面になる：題・タグ（In progress・優先度・プロジェクト・任せ方）・頼んだ文・作業の記録
//   作業の記録は、右パネルの答えと同じく流れて出る。考え中もドットと入れ替わる一言
// - 下の真ん中の「Reply…」で、同じ入力欄が出て、続けて頼める
// - 動きと部品は shell/agent-ui.ts（右パネルと共通）
import type { Mode } from "@shared/codes";
import { ITEMS, priOf, PROJECTS, SOURCES, type PriKey } from "../data/demo";
import { DETAILS } from "../data/demo-detail";
import {
  SUGGESTIONS,
  guessProject,
  guessPriority,
  WORK_LOG,
  THINK_STATES,
  REPLY_ANSWER,
  HEARD,
  HISTORY,
  type HistoryEntry,
  type WorkEntry
} from "../data/demo-thread";
import { sourceMark } from "../shell/sidebar-nav";
import { captureSegs, playSegs } from "../shell/seg";
import { PRI_NAME, PRI_ORDER, priBars, type PriChoice } from "../shell/pri-menu";
import { composerHtml as composer, trayHtml as tray, type FileRef, type ImageRef } from "../shell/composer";
import { mountScene } from "../shell/pixel-scene";
import { isSendKey, prefs, timeLabel } from "../shell/prefs";
import {
  REPEAT,
  DAYS,
  daysOf,
  TIMES,
  DATES,
  EVERY,
  freshRepeat,
  repeatLabel,
  repeatShort,
  nextRun,
  dateShort,
  everyName,
  toggleDay,
  timeFromKeys,
  centerCurrent,
  type Repeat,
  type RepeatDraft
} from "../shell/repeat";
import { AUTOMATIONS } from "../data/demo-settings";
import {
  ic,
  IC as BASE_IC,
  av,
  PROVIDERS,
  createModelPicker,
  pickByNumber,
  sendHtml,
  haltBtn,
  bindMotionCleanup,
  thinkHtml,
  swapThinkText,
  wait,
  type Model,
  type ProviderKey
} from "../shell/agent-ui";
import { esc, fieldAt, hits, inputAt, must, near, need, oneOf, targetOf } from "../shell/dom";
import { projMark } from "../shell/project-mark";

const IC = {
  ...BASE_IC,
  folder: ic(
    '<path d="M2.5 4.8a1.2 1.2 0 0 1 1.2-1.2h2.6l1.4 1.5h4.6a1.2 1.2 0 0 1 1.2 1.2v5.4a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2Z"/>'
  ),
  arrow: ic('<path d="M3.5 8h9M9 4.5 12.5 8 9 11.5"/>'),
  repeat: ic('<path d="M3 7V6a2 2 0 0 1 2-2h7.5M10.5 2l2 2-2 2M13 9v1a2 2 0 0 1-2 2H3.5M5.5 14l-2-2 2-2"/>'),
  ext: ic('<path d="M5.5 10.5 10.5 5.5M6.5 5.5h4v4"/>'),
  back: ic('<path d="M10 3.5 5.5 8l4.5 4.5"/>'),
  spark: ic('<path d="M8 2.5 9.2 6.8 13.5 8 9.2 9.2 8 13.5 6.8 9.2 2.5 8 6.8 6.8Z"/>'),
  folders: ic(
    '<path d="M4.5 3.5h2l1 1h4a1 1 0 0 1 1 1v4.5"/><path d="M2.5 6.8a1 1 0 0 1 1-1h2.2l1.1 1.1h3.7a1 1 0 0 1 1 1v3.6a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1Z"/>'
  ),
  copy: ic(
    '<path d="M5.5 3.5v6.2a1.8 1.8 0 0 0 1.8 1.8h0M5.5 6.2h3.2a1.8 1.8 0 0 0 1.8-1.8V3.5"/><circle cx="5.5" cy="3" r="1.2"/><circle cx="10.5" cy="3" r="1.2"/><circle cx="8.6" cy="12.6" r="1.2"/>'
  ),
  check: ic('<path d="M3.5 8.5 6.5 11.5 12.5 5"/>'),
  clock: ic('<circle cx="8" cy="8" r="5.6"/><path d="M8 5v3.2l2 1.3"/>'),
  term: ic('<rect x="2" y="3" width="12" height="10" rx="1.8"/><path d="M4.8 6.4 6.8 8l-2 1.6M8.4 10h2.8"/>')
};

// 任せ方（値はコード定義と同じ）
interface ModeInfo {
  id: Mode;
  name: string;
  desc: string;
  icon: string;
}
const MODES: ModeInfo[] = [
  {
    id: "ask_first",
    name: "Review first",
    desc: "Waits for your OK in To decide",
    icon: ic('<circle cx="8" cy="8" r="5.6"/><path d="M5.6 8.2 7.3 9.9 10.5 6.3"/>')
  },
  {
    id: "act_and_notify",
    name: "Just notify",
    desc: "Finishes, then leaves a summary",
    icon: ic(
      '<path d="M4.5 11V7.6a3.5 3.5 0 0 1 7 0V11l1 1.1h-9Z"/><path d="M6.8 13.7a1.3 1.3 0 0 0 2.4 0"/>'
    )
  },
  {
    id: "background",
    name: "Background",
    desc: "Finishes quietly. Shows up in Done",
    icon: ic('<path d="M12.8 9.9A5.2 5.2 0 1 1 6.1 3.2a4.2 4.2 0 0 0 6.7 6.7Z"/>')
  }
];
const PRI = PRI_ORDER.map((k): [PriKey, string] => [k, PRI_NAME[k]]);

// 作業の記録の見本を、スレッドの1つに直す
const workEntry = (w: WorkEntry): Entry =>
  w[0] === "cmd" ? { k: "cmd", text: w[1], res: w[2], out: w[3] } : { k: w[0], text: w[1] };
// 頼んだ文から、短い題を作る（デモ）
function titleOf(text: string): string {
  const s = (text.trim().split(/\n/)[0] ?? "")
    .replace(/[。．.!！]+$/, "")
    .replace(/(してください|して欲しい|してほしい|して)$/, "する");
  const cut = s.split(/[、,]/)[0] ?? "";
  return (cut.length >= 6 ? cut : s).slice(0, 26) || "New thread";
}

// onChrome({ view, title })：上の帯を合わせる。onExit(view)：Inbox に戻る。onChange()：件数が変わった
// onOpenSettings(page)：設定を開く（任せ方のメニューの「Automations ↗」と、スレッドの 🔁 のタグ）
export type ThreadView = "new" | "thread";
export interface NewThreadOptions {
  root: HTMLElement;
  onChrome: (o: { view: ThreadView; title: string; done: boolean }) => void;
  onExit: (from: ThreadView, id: string | null, tab: "done" | "progress") => void;
  onChange: () => void;
  onOpenSettings: (page: "automations") => void;
}
export interface NewThread {
  open: (o?: { proj?: string | undefined }) => void;
  openThread: (id: string) => void;
  exit: () => void;
  isOpen: () => boolean;
  focus: () => void;
  view: () => ThreadView;
  current: () => string | null;
  refresh: () => void;
}

type Attached = ImageRef | FileRef;
// スレッドに並ぶ1つ。demo-thread の HISTORY と同じ形で、頭にはモデルの名前まで持つ
type Entry =
  | Exclude<HistoryEntry, { k: "head" | "you" }>
  | { k: "you"; text: string; min?: number; auto?: boolean; refs?: Attached[] }
  | { k: "head"; model: Model; min?: number };
type HeadEntry = Extract<Entry, { k: "head" }>;
// エンジンの1回分（名前の行から、次のあなたの頼みまで）
interface Segment {
  head: HeadEntry;
  list: Entry[];
}
// 箱の下の設定。proj の auto と pri の agent は、送るときに書いた文から決める
interface ThreadSettings {
  proj: string;
  pri: PriChoice;
  mode: Mode;
  folder?: number | "all";
  copy?: boolean;
}
interface Thread extends ThreadSettings {
  id: string;
  title: string;
  pri: PriKey;
  repeat: Repeat | null;
  model: Model;
  // 人とのやり取り
  person: boolean;
  items: Entry[];
  working: boolean;
  // 考え中の一言の番号
  ti: number;
  running: boolean;
  queue: { entry: Entry; delay: number }[];
  // 終わるまで見せずにためているもの（Show the work が When it’s finished のとき）
  held: Entry[];
}
interface HeroSettings extends ThreadSettings {
  folder: number | "all";
  copy: boolean;
  repeat: RepeatDraft | null;
}
type ButtonMenu = "proj" | "pri" | "mode" | "folder";
type MenuKey = "tray" | "model" | ButtonMenu;
const BUTTON_MENUS: ButtonMenu[] = ["proj", "pri", "mode", "folder"];
type RepeatPage = "freq" | "time" | "date" | "every";
const REPEAT_PAGES: RepeatPage[] = ["freq", "time", "date", "every"];

export function initNewThread({
  root,
  onChrome,
  onExit,
  onChange,
  onOpenSettings
}: NewThreadOptions): NewThread {
  const picker = createModelPicker();
  const threads: Record<string, Thread> = {}; // 始めたスレッド（id ごと）
  let seq = 0;
  let view: ThreadView = "new";
  let cur: string | null = null; // 見ているスレッドの id
  // 箱の下の設定。はじめの優先度と任せ方は、設定の Threads から（優先度ははじめ Agent decides）
  const freshSet = (): HeroSettings => ({
    proj: "auto",
    pri: prefs.pri || "agent",
    mode: prefs.defMode || "ask_first",
    folder: 0,
    copy: true,
    repeat: null
  });
  let set = freshSet();
  let draft = "";
  let refs: Attached[] = []; // つけたもの（画像・ファイル）
  let rec = false;
  let menu: MenuKey | null = null;
  let shownMenu: MenuKey | null = null;
  let popin = false;
  let entering = false;
  let dockOpen = false;
  let dockFresh = false;
  let thinkTimer = 0;
  let heroKeep: { draft: string; refs: Attached[]; set: HeroSettings } | null = null; // 送らずに閉じた箱の中身（もう一度開いたら戻す）
  // 続けてやる（Automate tasks like this）：任せ方のメニューの中で頻度を選ぶ。決めると箱の下に 🔁 の印。送ると今すぐ1回目が動いて、Automations に入る
  let repStep = false; // 任せ方のメニューが「頻度を選ぶ」中身になっている
  let repDraft: RepeatDraft = freshRepeat(); // 選んでいる途中の頻度
  let repPage: RepeatPage | null = null; // 頻度の小窓で、同じ場所に切り替えて出している一覧
  let autoSeq = 900;

  const isOpen = (): boolean => !root.hidden;
  // 新しく頼む画面の飾り（ドット絵の景色）。描き直しで消えないよう、画面の外側に置く
  const sceneHost = document.createElement("div");
  sceneHost.className = "nt-scene";
  sceneHost.hidden = true;
  root.before(sceneHost);
  const scene = mountScene(sceneHost, "forest");
  const syncScene = (): void => scene.show(isOpen() && view === "new" && prefs.scenery);
  new MutationObserver(syncScene).observe(root, { attributes: true, attributeFilter: ["hidden"] });
  const current = (): Thread | undefined => (cur === null ? undefined : threads[cur]);
  const T = (): Thread => must(current(), "current thread");
  const opts = (): HeroSettings | Thread => (view === "new" ? set : T());

  // ---------- 部品 ----------
  const trayHtml = (anim: boolean): string =>
    tray({ anim, imgAttr: 'data-ntpick="image"', fileAttr: 'data-ntpick="file"' });

  // 入力欄（右パネルと同じ部品）。hero は真ん中の大きい形、dock はスレッドの下に出る形
  function composerHtml(kind: "hero" | "dock", anim: boolean): string {
    return composer({
      cls: `nt-cmp is-${kind}${kind === "dock" && dockFresh ? " is-in" : ""}`,
      input: "data-ntin",
      text: draft,
      placeholder: kind === "hero" ? "Describe the task…" : "Reply…",
      aria: kind === "hero" ? "What do you need done?" : "Reply",
      refs,
      unrefAttr: "data-ntunref",
      rec,
      tray: menu === "tray" ? trayHtml(anim) : "",
      trayOn: menu === "tray",
      picker,
      modelOn: menu === "model",
      anim,
      file: "data-ntfile",
      halt: kind === "dock" ? haltHtml(T(), "ak-send") : ""
    });
  }

  const projLabel = (p: string): string =>
    p === "auto" ? `${IC.folder}Auto` : `${projMark(PROJECTS[p])}${esc(PROJECTS[p]?.name ?? "")}`;
  const check = (on: boolean): string => (on ? '<span class="chk">✓</span>' : "");
  function menuHtml(kind: ButtonMenu, anim: boolean, right: boolean): string {
    const o = opts();
    const cls = `ak-menu${right ? " is-right" : ""}${anim ? " is-new" : ""}`;
    if (kind === "proj") {
      return `<div class="${cls}" role="menu"><h5>Project</h5>${Object.entries(PROJECTS)
        .filter(([, p]) => !p.archived)
        .map(
          ([k, p]) =>
            `<button type="button" class="ak-mi" data-ntset="proj|${k}">${projMark(p)}<span class="tx">${esc(p.name)}</span>${check(o.proj === k)}</button>`
        )
        .join(
          ""
        )}${view === "new" ? `<div class="hr"></div><button type="button" class="ak-mi" data-ntset="proj|auto">${IC.spark}<span class="tx">Auto<small>Sort it from what you write</small></span>${check(o.proj === "auto")}</button>` : ""}</div>`;
    }
    if (kind === "pri") {
      // 送る前だけ「Agent decides」（送ると、書いた文から決まった優先度になる）
      return `<div class="${cls}" style="min-width:220px" role="menu"><h5>Priority</h5>${PRI.map(([k, n]) => `<button type="button" class="ak-mi" data-ntset="pri|${k}">${priBars(k)}<span class="tx">${n}</span>${check(o.pri === k)}</button>`).join("")}${view === "new" ? `<div class="hr"></div><button type="button" class="ak-mi" data-ntset="pri|agent">${priBars("agent")}<span class="tx">Agent decides<small>Set from what you write</small></span>${check(o.pri === "agent")}</button>` : ""}</div>`;
    }
    // 作業するフォルダ（プロジェクトにいくつかあるとき）と、別のコピーで作業するか
    if (kind === "folder") {
      const F = PROJECTS[o.proj]?.folders || [];
      return `<div class="${cls} is-wide" role="menu"><h5>Folder</h5>${F.map((f, i) => `<button type="button" class="ak-mi" data-ntset="folder|${i}">${IC.folder}<span class="tx nt-mono">${esc(f)}</span>${check(o.folder === i)}</button>`).join("")}${F.length > 1 ? `<button type="button" class="ak-mi" data-ntset="folder|all">${IC.folders}<span class="tx">All folders<small>The agent can read and change each of them</small></span>${check(o.folder === "all")}</button>` : ""}<div class="hr"></div><button type="button" class="ak-mi" role="menuitemcheckbox" aria-checked="${!!o.copy}" data-ntset="copy|toggle">${IC.copy}<span class="tx">Work in a separate copy<small>Threads running at the same time won’t step on each other</small></span>${check(!!o.copy)}</button></div>`;
    }
    if (view === "new" && repStep) return repeatMenuHtml(cls);
    const link =
      view === "new"
        ? `<button type="button" class="nt-mlk" data-ntautolink>Automations${IC.ext}</button>`
        : "";
    const auto =
      view === "new"
        ? `<div class="hr"></div><button type="button" class="ak-mi" data-ntrep>${IC.repeat}<span class="tx">Automate tasks like this<small>${set.repeat ? esc(repeatLabel(set.repeat)) : "Do it now, then keep doing it"}</small></span>${set.repeat ? check(true) : `<span class="nt-go">${IC.arrow}</span>`}</button>`
        : "";
    return `<div class="${cls} is-wide" role="menu"><h5 class="nt-mh">When it’s done${link}</h5>${MODES.map((m) => `<button type="button" class="ak-mi" data-ntset="mode|${m.id}">${m.icon}<span class="tx">${m.name}<small>${m.desc}</small></span>${check(o.mode === m.id)}</button>`).join("")}${auto}</div>`;
  }
  // 頻度を選ぶ（同じメニューの中身が入れ替わる）。Set で箱の下に印が付く。まだ登録はしない
  function repeatMenuHtml(cls: string): string {
    const r = repDraft;
    const back = `<button type="button" class="nt-mback" data-ntrepback aria-label="Back">${IC.back}</button>`;
    // 行を押すと、同じ場所で一覧に切り替わる（メニューの決まり）。選ぶと戻る
    const list = (
      title: string,
      items: [value: string, name: string][],
      attr: string,
      cur: string,
      scroll = false
    ): string =>
      `<div class="${cls} nt-rep-menu" role="menu"><h5 class="nt-mh">${back}${title}</h5><div class="nt-rep-list${scroll ? " is-scroll" : ""}" data-ntlist>${items.map(([v, n]) => `<button type="button" class="ak-mi${cur === v ? " is-cur" : ""}" ${attr}="${v}"><span class="tx nt-num">${esc(n)}</span>${check(cur === v)}</button>`).join("")}</div></div>`;
    if (repPage === "freq")
      return list(
        "Repeat",
        REPEAT.map(([k, n]) => [k, n]),
        "data-ntrepf",
        r.freq
      );
    if (repPage === "time")
      return list(
        "Time",
        TIMES.map((t) => [t, t]),
        "data-ntrept",
        r.time,
        true
      );
    if (repPage === "date")
      return list(
        "Date",
        DATES.map((d) => [d, dateShort(d)]),
        "data-ntrepdt",
        r.date,
        true
      );
    if (repPage === "every")
      return list(
        "Interval",
        EVERY.map((n) => [n, everyName(n)]),
        "data-ntrepe",
        r.every
      );
    const row = (label: string, page: RepeatPage, value: string): string =>
      `<button type="button" class="nt-rep-row is-btn" data-ntreppage="${page}"><span>${label}</span><b>${esc(value)}</b><i class="nt-rep-go">${IC.chev}</i></button>`;
    const days = daysOf(r);
    return `<div class="${cls} nt-rep-menu" role="menu"><h5 class="nt-mh">${back}Keep doing this</h5>
      ${row("Repeat", "freq", REPEAT.find((x) => x[0] === r.freq)?.[1] ?? "")}
      ${r.freq === "week" ? `<div class="nt-rep-row"><span>Days</span><div class="nt-days">${DAYS.map(([k, n]) => `<button type="button" class="${days.includes(k) ? "is-on" : ""}" aria-pressed="${days.includes(k)}" data-ntrepd="${k}">${n}</button>`).join("")}</div></div>` : ""}
      ${r.freq === "month" ? row("Date", "date", dateShort(r.date)) : ""}
      ${r.freq === "hours" ? row("Interval", "every", everyName(r.every)) : ""}
      ${r.freq !== "hours" && r.freq !== "like" ? row("Time", "time", r.time) : ""}
      <div class="hr"></div>
      <div class="nt-rep-foot"><button type="button" class="nt-rep-set" data-ntrepset>Set</button></div>
    </div>`;
  }

  // 箱の下の 🔁 の印（押すと頻度を選び直す。× で外す）
  const repChip = (): string =>
    set.repeat
      ? `<span class="nt-repchip"><button type="button" data-ntrepedit title="${esc(repeatLabel(set.repeat))}">${IC.repeat}${esc(repeatShort(set.repeat))}</button><button type="button" class="x" data-ntrepx aria-label="Don’t repeat" title="Don’t repeat">${IC.x}</button></span>`
      : "";
  // 設定のボタン（箱の下では文字だけ、スレッドでは丸いタグ）
  function setBtns(
    cls: string,
    anim: boolean,
    rightSide: boolean
  ): Record<"folder" | "proj" | "pri" | "mode", string> {
    const o = opts();
    const m = must(
      MODES.find((x) => x.id === o.mode),
      "mode"
    );
    const p = PRI.find((x) => x[0] === o.pri);
    const btn = (kind: ButtonMenu, inner: string, title: string, right: boolean): string =>
      `<span class="nt-anc"><button type="button" class="${cls}${menu === kind ? " is-on" : ""}" data-ntmenu="${kind}" title="${title}" aria-expanded="${menu === kind}">${inner}</button>${menu === kind ? menuHtml(kind, anim, right) : ""}</span>`;
    const F = o.proj !== "auto" ? PROJECTS[o.proj]?.folders || [] : [];
    const fname =
      o.folder === "all" ? "All folders" : ((F[o.folder ?? 0] || F[0] || "").split("/").pop() ?? "");
    return {
      folder:
        view === "new" && F.length
          ? btn(
              "folder",
              `${o.folder === "all" ? IC.folders : IC.folder}<span class="nt-mono">${esc(fname)}</span>${o.copy ? `<span class="nt-copy" title="Separate copy">${IC.copy}</span>` : ""}`,
              "Folder",
              false
            )
          : "",
      proj: btn("proj", projLabel(o.proj), "Project", false),
      pri: btn("pri", `${priBars(o.pri)}${p ? p[1] : "Agent decides"}`, "Priority", rightSide),
      mode: btn("mode", `${m.icon}${m.name}`, "When it’s done", rightSide)
    };
  }

  // ---------- 画面 ----------
  function heroHtml(anim: boolean): string {
    const b = setBtns("nt-opt", anim, true);
    const sug =
      set.proj === "auto"
        ? Object.entries(SUGGESTIONS).map(([k, L]): [string, string] => [k, L[0] ?? ""])
        : must(SUGGESTIONS[set.proj], "suggestions").map((t): [string, string] => [set.proj, t]);
    return `<div class="nt-hero"><div class="in${entering ? " is-entering" : ""}">
      <h1>What do you need done?</h1>
      ${composerHtml("hero", anim)}
      <div class="nt-opts">${b.proj}${b.folder}${repChip()}<span class="grow"></span>${b.pri}${b.mode}</div>
      <div class="nt-sugg${draft.trim() ? " is-hidden" : ""}">${sug.map(([k, t]) => `<button type="button" class="nt-sg" data-ntsug="${k}|${esc(t)}">${projMark(PROJECTS[k])}${esc(t)}${IC.arrow}</button>`).join("")}</div>
    </div></div>`;
  }

  // 何分前か（min がなければ「たった今」）
  const ago = (min?: number): string =>
    min === undefined || min < 1 ? "just now" : timeLabel(min, { suffix: " ago" });
  function entryHtml(e: Entry): string {
    // 相手からのメッセージ（Gmail・Slack など）と、あなたが送った返事
    if (e.k === "from")
      return `<div class="nt-you is-from"><div class="nt-who">${sourceMark(e.src)}<b>${esc(e.who)}</b><span class="t">${ago(e.min)}</span></div><p>${esc(e.text)}</p></div>`;
    if (e.k === "sent")
      return `<div class="nt-you"><div class="nt-who"><span class="nt-me"></span><b>You</b><span class="t">To ${esc(e.to)} · ${ago(e.min)}</span></div><p>${esc(e.text)}</p></div>`;
    // 終わったときの一行（Merged・Replied など）と、順番待ちの理由
    if (e.k === "done")
      return `<div class="nt-end is-done">${IC.check}<span>${esc(e.text)}</span><span class="t">${ago(e.min)}</span></div>`;
    if (e.k === "wait") return `<div class="nt-end is-wait">${IC.clock}<span>${esc(e.text)}</span></div>`;
    if (e.k === "you")
      return `<div class="nt-you"><div class="nt-who"><span class="nt-me"></span><b>You</b><span class="t">${e.auto ? "Automation · " : ""}${ago(e.min)}</span></div>${e.refs?.length ? `<div class="ak-attrow">${e.refs.map((r) => (r.kind === "img" ? `<span class="ak-thumb" style="background-image:url('${r.url}')"></span>` : `<span class="ak-ref is-art">${IC.doc}${esc(r.name)}</span>`)).join("")}</div>` : ""}${e.text ? `<p>${esc(e.text)}</p>` : ""}</div>`;
    if (e.k === "head")
      return `<div class="nt-who is-agent">${av(e.model.p)}<b>${PROVIDERS[e.model.p].name}</b><span class="t">${esc(e.model.name)} · ${ago(e.min)}</span></div>`;
    if (e.k === "s") return `<div class="nt-step">${esc(e.text)}</div>`;
    // 実行したコマンド：1行で出し、押すと出力（読むだけ）
    if (e.k === "cmd")
      return `<details class="nt-cmd"><summary>${IC.term}<span class="tx">Ran</span><code>${esc(e.text)}</code><span class="res${e.bad ? " is-bad" : ""}">${esc(e.res)}</span>${IC.chev}</summary><pre class="nt-term" translate="no"><span class="pr">$</span> ${esc(e.text)}
${e.out.map(esc).join("\n")}</pre></details>`;
    return `<p class="nt-p">${esc(e.text)}</p>`;
  }

  // 作業の記録は流さない。エンジンの最新の一文だけを「いま」として出し、ほかの記録は1行にたたむ（押すと全部）
  function logHtml(t: Thread, st: ThreadStatus): string {
    const items = st === "done" ? t.items.filter((e) => e.k !== "done") : t.items;
    const parts: (Segment | { entry: Entry })[] = [];
    let seg: Segment | null = null;
    for (const e of items) {
      if (e.k === "head") {
        seg = { head: e, list: [] };
        parts.push(seg);
        continue;
      }
      if (seg && (e.k === "p" || e.k === "s" || e.k === "cmd")) {
        seg.list.push(e);
        continue;
      }
      seg = null;
      parts.push({ entry: e });
    }
    const end = parts.at(-1),
      lastSeg = end && "head" in end ? end : null;
    let html = parts
      .map((x) => ("head" in x ? segHtml(x, t.working && x === lastSeg, t) : entryHtml(x.entry)))
      .join("");
    if (t.working && !lastSeg) html += `<div data-ntthink>${thinkHtml(THINK_STATES, t.ti)}</div>`;
    return html;
  }
  function segHtml(seg: Segment, live: boolean, t: Thread): string {
    const ps = seg.list.filter((e) => e.k === "p");
    const now = ps[ps.length - 1];
    const rest = seg.list.filter((e) => e !== now);
    const steps = rest.filter((e) => e.k === "s" || e.k === "cmd");
    const sum = (steps.length ? steps : rest.slice(0, 1))
      .map((e) =>
        e.k === "head"
          ? ""
          : e.k === "cmd"
            ? `<span><code>${esc(e.text)}</code> <span class="res${e.bad ? " is-bad" : ""}">${esc(e.res)}</span></span>`
            : `<span>${esc(e.text)}</span>`
      )
      .join("<i>·</i>");
    const nowHtml = now
      ? `<p class="nt-p nt-now${live ? " is-live" : ""}">${live ? '<span class="nt-pulse"></span>' : ""}<span>${esc(now.text)}</span></p>`
      : live
        ? `<div data-ntthink>${thinkHtml(THINK_STATES, t.ti)}</div>`
        : "";
    const restHtml = rest.length
      ? `<details class="nt-steps"><summary><span class="ln">${sum}</span>${IC.chev}</summary><div class="nt-steps-in">${rest.map(entryHtml).join("")}</div></details>`
      : "";
    return entryHtml(seg.head) + nowHtml + restHtml;
  }

  // 止める・続ける（動いている作業は、いつでもここで止められる）
  const haltHtml = (t: Thread, cls = "nt-halt"): string => {
    const s = statusOf(t.id);
    return t.person || !(t.working || s === "stopped") ? "" : haltBtn(s === "stopped", cls, "data-nthalt");
  };

  function threadHtml(anim: boolean): string {
    const t = T();
    const b = setBtns("nt-tag", anim, false);
    const st = statusOf(t.id);
    // 人とのやり取りで終わったもの（返事を送った・完了にした）は、ここからは続けない
    const dock =
      t.person && st === "done"
        ? ""
        : dockOpen
          ? composerHtml("dock", anim)
          : `<button type="button" class="nt-replypill${dockFresh ? " is-in" : ""}" data-ntdock>Reply…</button>${haltHtml(t)}`;
    const endE = st === "done" ? t.items.find((e) => e.k === "done") : null;
    const tag =
      st === "done"
        ? `<span class="nt-tag is-done">${IC.check}${esc(endE?.text || "Done")}</span>`
        : st === "queued"
          ? `<span class="nt-tag is-queued">${IC.clock}Queued</span>`
          : st === "stopped"
            ? '<span class="nt-tag is-stopped">Stopped</span>'
            : '<span class="nt-tag is-status">In progress</span>';
    return `<div class="nt-scroll"><div class="nt-doc${entering ? " is-entering" : ""}">
        <h1 class="nt-title">${esc(t.title)}</h1>
        <div class="nt-tags">${tag}${b.pri}${b.proj}${t.person ? "" : b.mode}${t.repeat ? `<button type="button" class="nt-tag is-repeat" data-ntautolink title="${esc(repeatLabel(t.repeat))} · Open in Automations">${IC.repeat}${esc(repeatShort(t.repeat))}</button>` : ""}</div>
        <div class="nt-log">${logHtml(t, st)}</div>
      </div></div>
      <div class="nt-dock">${dock}</div>`;
  }

  // 開いたメニューが窓の下にはみ出すなら、上に開く
  function flipMenus(): void {
    const bottom = root.getBoundingClientRect().bottom - 8;
    const top = root.getBoundingClientRect().top + 8;
    // 下に入らなければ、空いているほうに開く。それでも入らなければ、中をスクロール
    root.querySelectorAll<HTMLElement>(".ak-menu").forEach((m) => {
      const r = m.getBoundingClientRect();
      if (r.bottom <= bottom) return;
      const k = r.height / m.offsetHeight || 1;
      const btn = must(m.parentElement, "menu anchor").getBoundingClientRect();
      const below = bottom - btn.bottom - 6,
        above = btn.top - top - 6;
      if (above > below) m.classList.add("is-up");
      const room = Math.max(below, above);
      if (r.height > room) {
        m.style.maxHeight = `${room / k}px`;
        m.style.overflowY = "auto";
      }
    });
  }
  function render(focus = false): void {
    const ta0 = root.querySelector<HTMLTextAreaElement>("[data-ntin]");
    const caret = ta0 && document.activeElement === ta0 ? ta0.selectionStart : null;
    const anim = menu !== shownMenu; // メニューは開いたときだけ動かす（右パネルと同じ）
    shownMenu = menu;
    if (menu !== "model") picker.close();
    const prev = captureSegs(root);
    root.innerHTML = view === "new" ? heroHtml(anim) : threadHtml(anim);
    playSegs(root, prev);
    picker.afterRender(root);
    centerCurrent(root.querySelector<HTMLElement>("[data-ntlist].is-scroll"));
    flipMenus();
    entering = false;
    dockFresh = false;
    const ta = root.querySelector<HTMLTextAreaElement>("[data-ntin]");
    if (ta) {
      fit(ta);
      if (popin) {
        popin = false;
        ta.classList.add("is-popin");
      }
      if (focus || caret !== null) {
        ta.focus({ preventScroll: true });
        const c = caret ?? ta.value.length;
        ta.setSelectionRange(c, c);
      }
    }
    onChrome({
      view,
      title: view === "thread" ? T().title : "",
      done: view === "thread" && statusOf(cur) === "done"
    });
    syncScene();
    syncThink();
  }
  function fit(t: HTMLElement): void {
    t.style.height = "auto";
    t.style.height = `${Math.min(t.closest<HTMLElement>(".is-hero") ? 220 : 140, t.scrollHeight)}px`;
  }
  const scrollEnd = (): void => {
    const s = root.querySelector<HTMLElement>(".nt-scroll");
    if (s) s.scrollTop = s.scrollHeight;
  };

  // ---------- 作業が流れる（右パネルの答えと同じ出方） ----------
  function syncThink(): void {
    const on = isOpen() && view === "thread" && current()?.working;
    if (on && !thinkTimer) {
      thinkTimer = window.setInterval(() => {
        const t = current();
        const box = root.querySelector<HTMLElement>("[data-ntthink] .t-think");
        if (!t || !box) return;
        t.ti = (t.ti + 1) % THINK_STATES.length;
        swapThinkText(box, THINK_STATES[t.ti] ?? "");
      }, 1300);
    }
    if (!on && thinkTimer) {
      clearInterval(thinkTimer);
      thinkTimer = 0;
    }
  }
  async function pump(t: Thread): Promise<void> {
    if (t.running) return;
    t.running = true;
    for (let q = t.queue[0]; q && statusOf(t.id) !== "stopped"; q = t.queue[0]) {
      const { entry: e, delay } = q;
      await wait(delay);
      if (statusOf(t.id) === "stopped") break; // 止めたら、続けるまで先へ進まない
      t.queue.shift();
      // 設定の Show the work が When it’s finished なら、終わるまでためておく（考え中だけ出す）
      if (prefs.stream === "done") {
        t.held.push(e);
        continue;
      }
      t.items.push(e);
      if (!(isOpen() && view === "thread" && cur === t.id)) continue;
      const sc = root.querySelector<HTMLElement>(".nt-scroll");
      const near = sc && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 200;
      const opened = [...root.querySelectorAll<HTMLDetailsElement>(".nt-steps")].map((d) => d.open);
      render();
      root.querySelectorAll<HTMLDetailsElement>(".nt-steps").forEach((d, i) => {
        if (opened[i]) d.open = true;
      });
      if (near) scrollEnd();
    }
    t.running = false;
    if (t.held.length) {
      t.items.push(...t.held);
      t.held = [];
      if (isOpen() && view === "thread" && cur === t.id) {
        render();
        scrollEnd();
      }
    }
  }

  // ---------- 送る ----------
  function send(): void {
    const text = draft.trim();
    if (!text && !refs.length) return;
    const model = { ...picker.model };
    const sentRefs = refs;
    const sent: Entry = { k: "you", text, refs: sentRefs };
    draft = "";
    refs = [];
    menu = null;
    rec = false;
    if (view === "thread") {
      const t = T();
      // Done から続きを頼んだら、In progress に戻す
      const x = ITEMS.find((y) => y.id === t.id);
      if (x?.work === "Stopped") {
        x.work = "Working";
        t.working = true;
        onChange();
      } // 返事を送ったら、続きから動く
      if (x && x.state !== "progress") {
        x.state = "progress";
        x.work = "Working";
        x.ai = text.slice(0, 40) || x.ai;
        t.working = true;
        onChange();
      }
      if (x?.work === "Queued") t.working = false;
      t.items.push(sent);
      t.queue.push(
        { entry: { k: "head", model }, delay: 900 },
        { entry: { k: "p", text: REPLY_ANSWER }, delay: 1500 }
      );
      dockOpen = false;
      dockFresh = true;
      render();
      const you = [...root.querySelectorAll(".nt-you")];
      you.at(-1)?.classList.add("is-new");
      scrollEnd();
      void pump(t);
      return;
    }
    const proj = set.proj === "auto" ? guessProject(text) : set.proj;
    const pri = set.pri === "agent" ? guessPriority(text) : set.pri;
    const id = `T${String(++seq).padStart(2, "0")}`;
    const title = titleOf(text || sentRefs[0]?.name || "");
    heroKeep = null;
    const t: Thread = {
      id,
      title,
      proj,
      pri,
      mode: set.mode,
      repeat: set.repeat,
      model,
      person: false,
      items: [sent],
      working: true,
      ti: 0,
      running: false,
      held: [],
      queue: [
        { entry: { k: "head", model }, delay: 500 },
        ...WORK_LOG.map((w, i) => ({ entry: workEntry(w), delay: i === 0 ? 1500 : 1300 }))
      ]
    };
    threads[id] = t;
    // Inbox の In progress に入る
    ITEMS.push({
      id,
      state: "progress",
      src: model.p === "claude" ? "cc" : "codex",
      proj,
      title,
      work: "Working",
      min: 0,
      pri,
      mode: set.mode,
      thread: true
    });
    // 今の1回目はこのスレッド。次からは自動で始まる（設定の Automations に並ぶ）
    if (set.repeat) {
      const r = set.repeat;
      AUTOMATIONS.unshift({
        id: ++autoSeq,
        text: text || title,
        kind: r.freq === "like" ? "like" : "sched",
        repeat: r,
        when: repeatLabel(r),
        status: ["Last ran just now", nextRun(r)].filter(Boolean).join(" · "),
        mode: set.mode,
        refs: sentRefs,
        engine: picker.snapshot(),
        on: true,
        thread: id
      });
    }
    onChange();
    cur = id;
    view = "thread";
    entering = true;
    dockOpen = false;
    render();
    void pump(t);
  }

  // 設定を変える（スレッドでは、Inbox の行にも反映）
  function setOpt(key: string, val: string): void {
    const o = opts();
    const x = view === "thread" ? ITEMS.find((y) => y.id === cur) : undefined;
    if (key === "copy") o.copy = !o.copy;
    else if (key === "folder") o.folder = val === "all" ? "all" : Number(val);
    else if (key === "proj") {
      o.folder = 0;
      o.proj = val;
      if (x) x.proj = val;
    } else if (key === "pri") {
      const pri = oneOf(PRI_ORDER, val);
      if (pri) o.pri = pri;
      else if (view === "new") set.pri = "agent";
      if (x && pri) x.pri = pri;
    } else if (key === "mode") {
      o.mode =
        oneOf(
          MODES.map((m) => m.id),
          val
        ) ?? o.mode;
      if (x) x.mode = o.mode;
    }
    if (x) onChange();
  }

  // ---------- つけるもの ----------
  function addFiles(files: Iterable<File>, kind?: string): void {
    [...files].forEach((f) => {
      if (f.type.startsWith("image/"))
        refs.push({ kind: "img", url: URL.createObjectURL(f), name: f.name || "image.png" });
      else if (kind !== "image") refs.push({ kind: "file", name: f.name });
    });
  }

  // ---------- 開く・閉じる ----------
  // proj：プロジェクトの右クリック（New thread here）から来たとき、そのプロジェクトを選んでおく
  function open({ proj }: { proj?: string | undefined } = {}): void {
    view = "new";
    cur = null;
    set = heroKeep?.set || freshSet();
    if (proj) set = { ...set, proj };
    draft = heroKeep?.draft || "";
    refs = heroKeep?.refs || [];
    rec = false;
    menu = null;
    dockOpen = false;
    entering = true;
    root.hidden = false;
    render(true);
  }
  // In progress・Done の行から開くとき、その案件からスレッドの形を作る
  // HISTORY にあればそれを、この画面で決めた案件なら「問い → 決めたこと → そのあと」を並べる
  type ThreadStatus = "done" | "queued" | "stopped" | "progress";
  function statusOf(id: string | null): ThreadStatus {
    const x = ITEMS.find((y) => y.id === id);
    return x?.state === "done"
      ? "done"
      : x?.work === "Queued"
        ? "queued"
        : x?.work === "Stopped"
          ? "stopped"
          : "progress";
  }
  function fromItem(id: string): Thread | null {
    const x = ITEMS.find((y) => y.id === id);
    if (!x || (x.state !== "progress" && x.state !== "done")) return null;
    const p = x.src === "codex" ? "codex" : "claude";
    const person = !(x.src === "cc" || x.src === "codex");
    const modelOf = (q: ProviderKey): Model => ({ p: q, name: PROVIDERS[q].models[0], effort: "Medium" });
    const model = modelOf(p);
    const who = x.who || SOURCES[x.src].name;
    const items = (HISTORY[id] || []).map((e): Entry =>
      e.k === "head" ? { k: "head", min: e.min, model: modelOf(e.p) } : { ...e }
    );
    if (!items.length) {
      const turn = DETAILS[id]?.turns?.slice(-1)[0];
      if (person) items.push({ k: "from", who, src: x.src, text: turn?.text || x.title, min: x.min });
      else items.push({ k: "head", min: x.min, model }, { k: "p", text: turn?.q || x.title });
      if (x.reply)
        items.push(
          person
            ? { k: "sent", to: DETAILS[id]?.draft?.to || who, text: x.reply }
            : { k: "you", text: x.reply }
        );
      else if (x.chose) items.push({ k: "you", text: x.chose });
      items.push(
        x.state === "done"
          ? { k: "done", text: x.result || "Marked done" }
          : { k: "s", text: x.result || "Working" }
      );
    }
    return {
      id,
      title: x.title,
      proj: x.proj,
      pri: priOf(x),
      mode: x.mode || "ask_first",
      repeat: null,
      model,
      person,
      items,
      working: x.state === "progress" && x.work === "Working",
      ti: 0,
      running: false,
      queue: [],
      held: []
    };
  }
  function openThread(id: string): void {
    const t = threads[id] ?? fromItem(id);
    if (!t) return;
    threads[id] = t;
    // 一覧で止めた・続けたあとに開いたとき
    {
      const x = ITEMS.find((y) => y.id === id);
      if (x?.state === "progress") t.working = x.work === "Working";
    }
    // 続けて頼むときのモデルは、そのスレッドを動かしているもの
    if (!t.person) picker.model = { ...t.model };
    view = "thread";
    cur = id;
    draft = "";
    refs = [];
    rec = false;
    menu = null;
    dockOpen = false;
    entering = true;
    root.hidden = false;
    render();
    scrollEnd();
  }
  function exit(): void {
    const from = view;
    if (view === "new") heroKeep = draft.trim() || refs.length ? { draft, refs, set } : null;
    menu = null;
    rec = false;
    root.hidden = true;
    syncThink();
    onExit(from, cur, from === "thread" && statusOf(cur) === "done" ? "done" : "progress");
  }

  // ---------- 操作 ----------
  root.addEventListener("click", (e) => {
    const t = targetOf(e);
    if (!t) return;
    if (t.closest("[data-ak-model]")) {
      menu = menu === "model" ? null : "model";
      picker.open();
      return render();
    }
    if (picker.click(t, menu === "model")) return render();
    if (t.closest("[data-ntautolink]")) {
      menu = null;
      repStep = false;
      repPage = null;
      render();
      return onOpenSettings("automations");
    }
    if (t.closest("[data-ntrep]")) {
      repStep = true;
      repPage = null;
      repDraft = { ...freshRepeat(), ...set.repeat };
      shownMenu = null;
      return render();
    }
    if (t.closest("[data-ntrepback]")) {
      if (repPage) {
        repPage = null;
        return render();
      }
      repStep = false;
      shownMenu = null;
      return render();
    }
    const rpg = t.closest<HTMLElement>("[data-ntreppage]");
    if (rpg) {
      repPage = oneOf(REPEAT_PAGES, rpg.dataset.ntreppage) ?? null;
      return render();
    }
    const rdt = t.closest<HTMLElement>("[data-ntrepdt]");
    if (rdt) {
      repDraft.date = rdt.dataset.ntrepdt ?? repDraft.date;
      repPage = null;
      return render();
    }
    const rev = t.closest<HTMLElement>("[data-ntrepe]");
    if (rev) {
      repDraft.every = rev.dataset.ntrepe ?? repDraft.every;
      repPage = null;
      return render();
    }
    const rf = t.closest<HTMLElement>("[data-ntrepf]");
    if (rf) {
      repDraft.freq =
        oneOf(
          REPEAT.map(([k]) => k),
          rf.dataset.ntrepf
        ) ?? repDraft.freq;
      repPage = null;
      return render();
    }
    const rd = t.closest<HTMLElement>("[data-ntrepd]");
    if (rd) {
      const day = oneOf(
        DAYS.map(([k]) => k),
        rd.dataset.ntrepd
      );
      if (day) toggleDay(repDraft, day);
      return render();
    }
    const rt = t.closest<HTMLElement>("[data-ntrept]");
    if (rt) {
      repDraft.time = rt.dataset.ntrept ?? repDraft.time;
      repPage = null;
      return render();
    }
    if (t.closest("[data-ntrepset]")) {
      set.repeat = { ...repDraft };
      repStep = false;
      menu = null;
      return render(true);
    }
    if (t.closest("[data-ntrepedit]")) {
      menu = "mode";
      repStep = true;
      repDraft = { ...freshRepeat(), ...set.repeat };
      return render();
    }
    if (t.closest("[data-ntrepx]")) {
      set.repeat = null;
      return render(true);
    }
    const mb = t.closest<HTMLElement>("[data-ntmenu]");
    if (mb) {
      const to = oneOf(BUTTON_MENUS, mb.dataset.ntmenu) ?? null;
      menu = menu === to ? null : to;
      repStep = false;
      return render();
    }
    const st = t.closest<HTMLElement>("[data-ntset]");
    if (st) {
      const [k = "", v = ""] = (st.dataset.ntset ?? "").split("|");
      setOpt(k, v);
      menu = null;
      return render(view === "new");
    }
    const sg = t.closest<HTMLElement>("[data-ntsug]");
    if (sg) {
      const [k = "", s = ""] = (sg.dataset.ntsug ?? "").split("|");
      draft = s;
      set.proj = k;
      return render(true);
    }
    if (t.closest("[data-ak-send]")) return send();
    if (t.closest("[data-ak-mic]")) {
      if (!rec) {
        rec = true;
        menu = null;
        return render();
      }
      rec = false;
      const heard = view === "new" ? HEARD.hero : HEARD.reply;
      draft = draft ? `${draft.trimEnd()} ${heard}` : heard;
      popin = true;
      return render(true);
    }
    if (t.closest("[data-ak-attach]")) {
      menu = menu === "tray" ? null : "tray";
      return render();
    }
    const pk = t.closest<HTMLElement>("[data-ntpick]");
    if (pk) {
      const input = need<HTMLInputElement>(root, "[data-ntfile]");
      input.accept = pk.dataset.ntpick === "image" ? "image/*" : "";
      input.dataset.kind = pk.dataset.ntpick;
      menu = null;
      render();
      return need(root, "[data-ntfile]").click();
    }
    const ur = t.closest<HTMLElement>("[data-ntunref]");
    if (ur) {
      refs.splice(Number(ur.dataset.ntunref), 1);
      return render(true);
    }
    if (t.closest("[data-nthalt]")) {
      const th = T(),
        x = ITEMS.find((y) => y.id === th.id);
      if (!x) return;
      x.work = x.work === "Stopped" ? "Working" : "Stopped";
      th.working = x.work === "Working";
      onChange();
      render();
      if (th.working) void pump(th);
      return;
    }
    if (t.closest("[data-ntdock]")) {
      dockOpen = true;
      dockFresh = true;
      draft = "";
      return render(true);
    }
    if (menu && !t.closest(".ak-menu, .ak-pop, .ak-tray")) {
      menu = null;
      repStep = false;
      repPage = null;
      render();
    }
  });

  // 外を押したら、メニューを閉じる
  document.addEventListener("click", (e) => {
    if (isOpen() && menu && !e.composedPath().includes(root)) {
      menu = null;
      repStep = false;
      repPage = null;
      render();
    }
  });

  root.addEventListener("input", (e) => {
    const t = fieldAt(e, "input, textarea");
    if (!t || picker.input(t, root) || !t.matches("[data-ntin]")) return;
    draft = t.value;
    fit(t);
    const s = root.querySelector<HTMLButtonElement>("[data-ak-send], .ak-tool [data-nthalt]");
    const halt = view === "thread" && !draft.trim() && !refs.length ? haltHtml(T(), "ak-send") : "";
    if (s && (halt || s.matches("[data-nthalt]"))) s.outerHTML = halt || sendHtml(true);
    else if (s) s.disabled = !draft.trim() && !refs.length;
    root.querySelector(".nt-sugg")?.classList.toggle("is-hidden", !!draft.trim());
  });

  root.addEventListener("change", (e) => {
    const t = inputAt(e, "[data-ntfile]");
    if (!t) return;
    addFiles(t.files ?? [], t.dataset.kind);
    render(true);
  });
  root.addEventListener("paste", (e) => {
    if (!hits(e, "[data-ntin]")) return;
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    addFiles(files, "image");
    render(true);
  });
  root.addEventListener("dragover", (e) => {
    const c = near(e, "[data-ak-comp]");
    if (!c) return;
    e.preventDefault();
    c.classList.add("is-drag");
  });
  root.addEventListener("dragleave", (e) => near(e, "[data-ak-comp]")?.classList.remove("is-drag"));
  root.addEventListener("drop", (e) => {
    if (!near(e, "[data-ak-comp]")) return;
    e.preventDefault();
    addFiles(e.dataTransfer?.files ?? []);
    render(true);
  });
  bindMotionCleanup(root);

  // ---------- キー ----------
  document.addEventListener("keydown", (e) => {
    if (!isOpen() || e.isComposing || e.keyCode === 229) return;
    if (document.querySelector<HTMLElement>(".search-scrim:not([hidden])")) return;
    if (menu === "model" && pickByNumber(e, root)) return;
    if (repPage === "time" && /^\d$/.test(e.key)) {
      const tm = timeFromKeys(e.key),
        b = tm && root.querySelector<HTMLElement>(`[data-ntrept="${tm}"]`);
      if (b) {
        e.preventDefault();
        b.focus();
        const L = must(b.closest<HTMLElement>("[data-ntlist]"), "time list");
        L.scrollTop = b.offsetTop - L.clientHeight / 2;
      }
      return;
    }
    if (hits(e, "[data-ak-mq]") && e.key === "Escape") {
      e.preventDefault();
      menu = null;
      render(true);
      return;
    }
    if (hits(e, "[data-ntin]")) {
      if (isSendKey(e)) {
        e.preventDefault();
        send();
        return;
      }
      if (e.key !== "Escape") return;
    } else if (hits(e, "input, textarea, [contenteditable='true']")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Esc は内側から順に閉じる：聞き取り → メニュー → 返事の欄 → Inbox へ戻る
    if (e.key === "Escape") {
      e.preventDefault();
      if (rec) {
        rec = false;
        render(true);
      } else if (menu && repStep) {
        repStep = false;
        shownMenu = null;
        render();
      } else if (menu) {
        menu = null;
        render(view === "new");
      } else if (dockOpen) {
        dockOpen = false;
        dockFresh = true;
        draft = "";
        render();
      } else exit();
      return;
    }
    if (view === "thread" && !dockOpen && (e.key === "r" || e.key === "R")) {
      e.preventDefault();
      dockOpen = true;
      dockFresh = true;
      draft = "";
      render(true);
    }
  });

  return {
    open,
    openThread,
    exit,
    isOpen,
    focus: () => root.querySelector<HTMLElement>("[data-ntin]")?.focus(),
    view: () => view,
    current: () => (isOpen() && view === "thread" ? cur : null),
    refresh: () => {
      if (isOpen()) render();
      syncScene();
    }
  };
}
