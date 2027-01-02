import { markdown, rich } from "../shell/markdown";
// S03 新しいスレッド
// - New thread（上の帯のボタン・N）で、中身の面がまっさらになり、真ん中に依頼の箱が出る
// - 箱は右パネル（Ask）と同じ入力欄。モデルは箱の中の右。箱の下に、左にプロジェクト、右に優先度と任せ方
// - 箱の下にプロンプトの例。プロジェクトで中身が変わり、書き始めると消える
// - 送ると、同じ場所がスレッドの画面になる：題・タグ（In progress・優先度・プロジェクト・任せ方）・頼んだ文・作業の記録
//   作業の記録は、右パネルの答えと同じく流れて出る。考え中もドットと「Thinking」
// - 下の真ん中の「Reply…」で、同じ入力欄が出て、続けて頼める
// - 動きと部品は shell/agent-ui.ts（右パネルと共通）
// - スレッドの中身（1通ずつ）は裏が持つ。ここが持つのは、書きかけと、箱の下で選んでいる途中のものだけ
import type { Engine, Mode, Priority } from "@shared/codes";
import type { AgentWork, DiffComment, Doing, ItemDetail, ItemSummary, Message } from "@shared/model/item";
import { eatKey, fitTalk, startTalk, type Talk } from "../shell/talk";
import { appendSpeech, dictate, type Dictation } from "../shell/voice";
import { DOING, SUGGESTIONS } from "../data/labels";
import { once, store } from "../store";
import { itemSource, sourceMark } from "../shell/item-source";
import { captureSegs, playSegs } from "../shell/seg";
import { PRI_NAME, PRI_ORDER, priBars, newProjectRow, tellLearned } from "../shell/pri-menu";
import { readBoxChoices, type BoxSettings } from "../shell/box-choices";
import {
  imageUrl,
  commentsHtml,
  composerHtml as composer,
  toAttachments,
  trayHtml as tray,
  viewHtml,
  type ChatRef,
  type FileRef
} from "../shell/composer";
import { attachTo } from "../shell/attach";
import { draftBox, draftOf, setDraft } from "../shell/drafts";
import { failed, undoFailed } from "../shell/failure";
import { onKeys } from "../shell/front";
import { fillField, keepFocus, paint, repaint, whenTyped } from "../shell/paint";
import { mountScene } from "../shell/pixel-scene";
import { COLS } from "../locales/strings";
import { CANCEL_RESUME } from "../locales/thread";
import { isSendKey, isStill, minutesAgo, prefs, resumeTime, timeLabel } from "../shell/prefs";
import {
  bubbleHtml,
  compactedHtml,
  exchangesHtml,
  initPast,
  isCompacted,
  LATEST,
  type Exchange,
  type Said
} from "../shell/past";
import { onePress } from "../shell/press";
import { awaitsChecks, checksText } from "../shell/search";
import { isReading, press, type Press } from "../shell/send";
import { actBtn } from "../shell/item-acts";
import { toast, toastShown } from "../shell/toast";
import { here, newTurn } from "../shell/turn";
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
  dateShort,
  everyName,
  toggleDay,
  trimRepeat,
  timeFromKeys,
  centerCurrent,
  type RepeatDraft
} from "../shell/repeat";
import {
  modelLabel,
  ic,
  IC as BASE_IC,
  av,
  createModelPicker,
  engineName,
  pickByNumber,
  sendHtml,
  haltBtn,
  keepInside,
  bindMotionCleanup,
  drawingLabel,
  genHtml,
  thinkHtml,
  swapThinkText
} from "../shell/agent-ui";
import { blurActive, esc, fieldAt, hits, inputAt, must, near, need, oneOf, targetOf } from "../shell/dom";
import { moveHold, moveTo } from "../shell/move";
import { initMoreMenu } from "../shell/more-menu";
import { linkFiles, onFiles, pressedFile, type FileAt } from "../shell/file-links";
import type { PickProject } from "../shell/project-add";
import { projMark } from "../shell/project-mark";
import { calendarHtml, eventLabel, eventPlanHtml, skipEvent } from "./calendar";
import type { Taken } from "./item";
import {
  bodyHtml,
  changeCount,
  codeChange,
  isPullAsk,
  madeImage,
  toggleBody,
  triggerHtml
} from "./item-view";
import { initThreadAsk } from "./thread-ask";
import { initThreadDiff } from "./thread-diff";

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
  agent: ic(
    '<circle cx="8" cy="3.6" r="1.6"/><circle cx="3.8" cy="12" r="1.6"/><circle cx="12.2" cy="12" r="1.6"/><path d="M8 5.2v3M8 8.2 4.6 10.6M8 8.2l3.4 2.4"/>'
  ),
  ask: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.8"/><path d="M6.4 6.4a1.7 1.7 0 1 1 2.4 1.6c-.5.2-.8.6-.8 1.1v.3"/><circle cx="8" cy="11.3" r=".5" fill="currentColor"/></svg>',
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
const PRI = PRI_ORDER.map((k): [Priority, string] => [k, PRI_NAME[k]]);

// onChrome({ view, title })：上の帯を合わせる。onExit(view)：Inbox に戻る
// onOpenSettings(page)：設定を開く（任せ方のメニューの「Automations ↗」と、スレッドの 🔁 のタグ）
export type ThreadView = "new" | "thread";
export type ThreadTab = "decide" | "progress" | "done";
export interface NewThreadOptions {
  pickProject: PickProject;
  root: HTMLElement;
  // 右上の ⋯
  moreBtn: HTMLElement;
  // at：いまの案件が並んでいる、一覧のタブ
  onChrome: (o: { view: ThreadView; title: string; at: ThreadTab }) => void;
  onExit: (from: ThreadView, id: string | null, tab: ThreadTab) => void;
  onOpenSettings: (page: "automations") => void;
  // 送り終わったか、断られた（送っているあいだに答えが届いていれば、ここで画面を替える）
  onSettled: () => void;
}
export interface NewThread {
  open: (o?: { proj?: string | undefined; near?: string | null }) => void;
  openThread: (id: string) => void;
  // 裏からできごとが届いたとき。変わったところだけを直す
  update: () => void;
  exit: () => void;
  isOpen: () => boolean;
  focus: () => void;
  view: () => ThreadView;
  current: () => string | null;
  // 送ったものを、裏が受けるのを待っているところ
  isSending: () => boolean;
  // いまのスレッドの作業を、開いているあいだに見ていた（はじめから判断待ちだったものは false）
  sawWork: () => boolean;
  // 見ているあいだに、ふつうの答えが届いた。画面を替えずに、ここで続ける
  answered: () => void;
  // 見ているスレッドを、案件の画面に渡して閉じる。moved：書きかけを移し、移した文がはじまるところを返す
  handOver: (moved: () => number) => Taken;
  refresh: () => void;
}

// スレッドに並ぶ1つ。裏の1通（Message）を、見せる形に直したもの
type Entry =
  // chosen：書いた文ではなく、選んだボタンの名前。画面の言葉として訳す
  | {
      k: "you";
      chosen?: boolean;
      trigger?: ItemDetail["trigger"];
      text: string;
      at: number;
      auto: boolean;
      refs: Message["attachments"];
      notes: DiffComment[];
    }
  | { k: "plan"; html: string }
  | { k: "head"; engine: Engine; model: string; at: number }
  // q：大きく出す一文（問い、報告の題）。text には入れない
  | { k: "p" | "s"; text: string; q?: string }
  | { k: "cmd"; text: string; res: string; out: string; bad: boolean }
  // 手分けで動いた助手（サブエージェント）
  | { k: "agents"; text: string; list: AgentWork[] }
  // 作業中に作った画像。src が null のあいだは、描いている途中
  | { k: "browser"; id: string; text: string; steps: string[]; src: string | null }
  | { k: "img"; id: string; name: string; src: string | null }
  // 相手からのメッセージと、あなたが送った返事
  | { k: "from"; calendar?: string; who: string; text: string; at: number }
  | { k: "sent"; to: string; text: string; at: number }
  // 終わったときの一行と、順番待ちの理由
  | { k: "done"; text: string; at: number }
  | { k: "wait"; text: string; merges?: boolean }
  // エンジンが会話を要約した記録
  | { k: "compacted"; html: string }
  // 別のプロジェクトへ移した記録
  | { k: "moved"; name: string; path: string };
type TextEntry = Extract<Entry, { k: "p" | "s" }>;
type AgentsEntry = Extract<Entry, { k: "agents" }>;
type HeadEntry = Extract<Entry, { k: "head" }>;
// エンジンの1回分（名前の行から、次のあなたの頼みまで）。途中で画像ができたら、そこで分ける（後ろは名前の行なし）
interface Segment {
  head: HeadEntry | null;
  list: (TextEntry | AgentsEntry | Extract<Entry, { k: "cmd" }>)[];
}
// 裏の1通を、並べる形に直す。エンジンの名前の行は、話し手が変わったところに足す
// picks：選んだボタン。文は残らないので、選んだ時刻のところに入れる
function entries(messages: Message[], d: ItemDetail, picks: ItemDetail["picks"] = []): Entry[] {
  const x = d.item;
  const change = d.proposal ? d.proposal.options.find((o) => o.event)?.event : d.change;
  const proposal = change && d.messages.findLast((m) => m.kind === "proposal");
  const out: Entry[] = [];
  let speaking = false;
  const waiting = [...picks];
  const pick = (until: number): void => {
    while (waiting[0] && waiting[0].at < until) {
      const { label, own, at } = waiting.shift()!;
      speaking = false;
      out.push({ k: "you", chosen: !own, text: label, at, auto: false, refs: [], notes: [] });
    }
  };
  for (const m of messages) {
    if (m.kind === "draft") continue;
    pick(m.at);
    if (isCompacted(m)) {
      out.push({ k: "compacted", html: compactedHtml(m) });
      continue;
    }
    const text = [m === proposal ? null : m.headline, m.body].filter(Boolean).join("\n\n");
    if (x.app && (m.author_kind === "agent" || m.author_kind === "person")) {
      out.push({ k: "from", who: x.app.name, text, at: m.at });
      continue;
    }
    if (m.author_kind === "agent") {
      // 本文のない報告は、名前の行だけ（これから書きはじめる）
      if (!speaking || (!text && !m.image))
        out.push({
          k: "head",
          engine: m.engine ?? itemSource(x).engine ?? "claude_code",
          model: m.model ?? "",
          at: m.at
        });
      speaking = true;
      if (m.command)
        out.push({
          k: "cmd",
          text: m.command.line,
          res: m.command.summary,
          out: m.command.output,
          bad: !!m.command.exit_code
        });
      else if (m.work?.agents) out.push({ k: "agents", text, list: m.work.agents });
      else if (m.work?.kind === "used_browser")
        out.push({ k: "browser", id: m.id, text, steps: m.work.steps ?? [], src: m.image?.src ?? null });
      else if (m.image) out.push({ k: "img", id: m.id, ...m.image });
      else if (m.failed) out.push({ k: "s", text });
      else if (m !== proposal && m.kind !== "work_log" && m.headline && m.body)
        out.push({ k: "p", q: m.headline, text: m.body });
      else if (text) out.push({ k: m.kind === "work_log" ? "s" : "p", text });
      if (m === proposal && change)
        out.push({ k: "plan", html: eventPlanHtml(change, (text) => bodyHtml(m, text.split(/\n{2,}/))) });
      continue;
    }
    speaking = false;
    if (m.work?.kind === "moved") out.push({ k: "moved", name: m.label ?? "", path: m.body ?? "" });
    else if (m.kind === "outcome") out.push({ k: "done", text, at: m.at });
    else if (m.author_kind === "person") out.push({ k: "from", who: m.author_name ?? "", text, at: m.at });
    else if (m.author_kind === "user")
      out.push(
        m.to
          ? { k: "sent", to: m.to, text, at: m.at }
          : {
              k: "you",
              text,
              at: m.at,
              auto: m.label === "Automation",
              refs: m.attachments,
              notes: m.comments
            }
      );
    else if (text) out.push({ k: "s", text });
  }
  pick(Infinity);
  return out;
}
// PR の様子から Octree が書いた問いだけは、画面の言葉で出す
const keep = (text: string): string => (isPullAsk(text) ? "" : ' translate="no"');
const mergeText = ({ pull }: ItemSummary): string =>
  `Merges when checks pass${pull?.total ? ` · ${pull.passed} / ${pull.total}` : ""}`;
// 開いた案件のスレッド。この画面で決めた案件なら、「問い → 決めたこと → そのあと」を並べる
function threadOf(d: ItemDetail): Entry[] {
  const { item: x, messages, decision, run } = d;
  const waits: Entry[] = awaitsChecks(x)
    ? [{ k: "wait", text: x.pull?.auto_merge ? mergeText(x) : checksText(x), merges: !!x.pull?.auto_merge }]
    : x.work_state === "queued" && run?.waiting_for
      ? [{ k: "wait", text: run.waiting_for }]
      : [];
  const change = !d.proposal && d.change;
  // エンジンの案件は、やり取りを全部並べる（ふだん見せるのは、最後の入力から。logHtml）
  if (itemSource(x).engine && !change) {
    const quiet =
      !!decision &&
      !messages.some((m) => m.kind === "outcome") &&
      messages.filter((m) => m.kind !== "draft" && m.at >= decision.at).length <=
        (decision.reply_text === null ? 0 : 1);
    return [
      ...entries(messages, d, d.picks),
      ...(quiet && x.state === "done"
        ? [{ k: "done" as const, text: x.ai_line ?? "Marked done", at: x.state_changed_at }]
        : quiet && !awaitsChecks(x)
          ? [{ k: "s" as const, text: x.ai_line ?? "Working" }]
          : []),
      ...waits
    ];
  }
  if (!decision || (!change && messages.some((m) => m.kind === "outcome")))
    return [...entries(messages, d), ...waits];
  const person = !x.app && !itemSource(x).engine;
  const asked = messages.filter((m) => m.kind !== "draft" && m.at < decision.at);
  const after = messages.filter((m) => m.kind !== "draft" && m.at >= decision.at);
  const last = asked.findLast((m) => (person ? m.author_kind === "person" : m.author_kind === "agent"));
  // 返信は、エンジンへ頼んだものなら1通として残っている（付けたものも一緒に）
  const said = after.find((m) => m.author_kind === "user" && m.body === (decision.reply_text ?? ""));
  const question: Entry[] = change
    ? entries(asked, d)
    : person
      ? [{ k: "from", who: x.sender ?? "", text: last?.body ?? x.title, at: x.arrived_at }]
      : last
        ? entries([{ ...last, body: last.headline ?? last.body, headline: null }], d)
        : [];
  const answer: Entry[] = said
    ? entries([said], d)
    : decision.reply_text
      ? person
        ? [
            {
              k: "sent",
              to: d.draft?.to || x.sender || "",
              text: decision.reply_text,
              at: decision.at
            }
          ]
        : [{ k: "you", text: decision.reply_text, at: decision.at, auto: false, refs: [], notes: [] }]
      : decision.chosen_label
        ? [
            {
              k: "you",
              chosen: true,
              text:
                change && !skipEvent.includes(decision.chosen_label)
                  ? eventLabel(change)
                  : decision.chosen_label,
              at: decision.at,
              auto: false,
              refs: [],
              notes: []
            }
          ]
        : [];
  const later = after.filter((m) => m !== said);
  // 決めた結果の一行。続きを頼んだあとは、案件の一言が変わっているので出さない
  const result: Entry[] =
    x.state === "done"
      ? [{ k: "done", text: x.ai_line ?? "Marked done", at: x.state_changed_at }]
      : later.length
        ? []
        : [{ k: "s", text: x.ai_line ?? "Working" }];
  const original = d.trigger && asked.find((m) => m.author_kind === "user");
  return [
    ...(original && !change ? entries([original], d) : []),
    ...question,
    ...answer,
    ...result,
    ...entries(later, d),
    ...waits
  ];
}

// スレッドに並ぶもの。増えたら、下へ送る
const LINES = ".nt-p, .nt-step, .nt-cmd, .nt-ag, .nt-you, .nt-who, .nt-img";
const isMine = (e: Entry): e is Extract<Entry, { k: "you" | "sent" }> => e.k === "you" || e.k === "sent";
// ふだん見せるのは、最後の自分の入力から。終わった案件で、そのあとに答えがなければ、答えのあるところから
function shownFrom(items: Entry[], done: boolean): number {
  const last = items.findLastIndex(isMine);
  const answered = items.slice(last + 1).some((e) => ["p", "from", "img", "browser", "plan"].includes(e.k));
  return Math.max(0, done && !answered ? items.slice(0, Math.max(0, last)).findLastIndex(isMine) : last);
}
type ButtonMenu = "proj" | "pri" | "mode" | "folder";
type MenuKey = "tray" | "model" | ButtonMenu;
const BUTTON_MENUS: ButtonMenu[] = ["proj", "pri", "mode", "folder"];
type RepeatPage = "freq" | "time" | "date" | "every";
const REPEAT_PAGES: RepeatPage[] = ["freq", "time", "date", "every"];

export function initNewThread({
  pickProject,
  root,
  moreBtn,
  onChrome,
  onExit,
  onOpenSettings,
  onSettled
}: NewThreadOptions): NewThread {
  const picker = createModelPicker();
  let view: ThreadView = "new";
  let cur: string | null = null; // 見ているスレッドの id
  // 箱の下の設定。はじめの優先度と任せ方は、設定の Threads から（優先度ははじめ Agent decides）
  const freshSet = (): BoxSettings => ({
    proj: "auto",
    pri: prefs().default_priority,
    mode: prefs().default_mode,
    folder: null,
    copy: true,
    repeat: null
  });
  let set = freshSet();
  // 書きかけ（文とつけたもの）は窓に覚えておき、閉じても残す。真ん中の箱と、スレッドごとの返信は別のもの
  // 真ん中の箱は、箱の下で選んだものとモデルも一緒に残す
  const NEW = "new";
  const boxKey = (): string => (view === "thread" ? `thread:${cur}` : NEW);
  // スレッドの返信には、相談のチャットも付けられる
  type BoxRef = FileRef | ChatRef;
  const box = (key = boxKey()): { text: string; refs: BoxRef[] } => {
    const d = draftOf(key);
    return {
      text: d.text,
      refs: d.refs.filter((r) => r.kind === "image" || r.kind === "file" || r.kind === "chat")
    };
  };
  const setBox = (change: { text?: string; refs?: BoxRef[] }): void => {
    setDraft(boxKey(), change);
    keepChoices();
  };
  function keepChoices(): void {
    const { text, refs } = draftOf(NEW);
    if (view === "new" && (text || refs.length || isReading(NEW)))
      setDraft(NEW, { choices: { set: { ...set }, choice: picker.choice() } });
  }
  let rec: Dictation | null = null;
  let talk: Talk | null = null; // 下の帯で話しているところ
  let menu: MenuKey | null = null;
  let shownMenu: MenuKey | null = null;
  let popin = false;
  let entering = false;
  let dockOpen = false;
  let dockFresh = false;
  let nowText = ""; // いま出している「何をしているか」（訳す前の文）
  let sending = false; // 裏に渡しているところ。答えが来るまで、もう一度は送らない
  // 続けてやる（Automate tasks like this）：任せ方のメニューの中で頻度を選ぶ。決めると箱の下に 🔁 の印。送ると今すぐ1回目が動いて、Automations に入る
  let repStep = false; // 任せ方のメニューが「頻度を選ぶ」中身になっている
  let repDraft: RepeatDraft = freshRepeat(); // 選んでいる途中の頻度
  let repPage: RepeatPage | null = null; // 頻度の小窓で、同じ場所に切り替えて出している一覧

  const isOpen = (): boolean => !root.hidden;
  const past = initPast({
    root,
    scroll: () => root.querySelector<HTMLElement>(".nt-scroll"),
    redraw: () => render()
  });
  // 新しく頼む画面の飾り（ドット絵の景色）。描き直しで消えないよう、画面の外側に置く
  const sceneHost = document.createElement("div");
  sceneHost.className = "nt-scene";
  sceneHost.hidden = true;
  root.before(sceneHost);
  const scene = mountScene(sceneHost, "forest");
  const syncScene = (): void => scene.show(isOpen() && view === "new" && prefs().scenery);
  new MutationObserver(syncScene).observe(root, { attributes: true, attributeFilter: ["hidden"] });
  // 開いているスレッド
  const thread = (): ItemDetail | undefined => (cur === null ? undefined : store.detail(cur));
  const T = (): ItemDetail => must(thread(), "current thread");
  const working = (d: ItemDetail): boolean =>
    d.item.state === "in_progress" && d.item.work_state === "working";
  // 人やサービスとのやり取り。終わったら、ここからは続けない
  const isPerson = (x: ItemSummary): boolean => !itemSource(x).engine;
  // メニューで選んでいるもの
  const opts = (): Pick<BoxSettings, "proj" | "pri" | "mode" | "folder" | "copy"> => {
    if (view === "new") return set;
    const x = T().item;
    return {
      proj: x.project_id ?? "none",
      pri: x.priority,
      mode: x.mode ?? "ask_first",
      folder: null,
      copy: false
    };
  };

  // 横の相談。スレッドを替えるか閉じると、閉じる（書きかけと会話は残る）
  const ask = initThreadAsk({
    root,
    item: () => (isOpen() && view === "thread" ? thread()?.item : undefined),
    onToggle: () => isOpen() && quiet(),
    // 相談の答えを、作業への返信に使う。書きかけがあれば、その後ろに足す
    onPromote: (text) => {
      const now = box().text.trimEnd();
      setBox({ text: now ? `${now}\n${text}` : text });
      openDock();
    },
    onAttach: (chat) => {
      setBox({ refs: [...box().refs.filter((r) => r.kind !== "chat" || r.id !== chat.id), chat] });
      openDock();
    }
  });

  const diff = initThreadDiff({
    root,
    detail: () => (isOpen() && view === "thread" ? thread() : undefined),
    onToggle: () => isOpen() && quiet()
  });
  // 相談と差分は、どちらか1つだけを横に出す。先に出ていたほうを閉じてから開く（幅を取り合わないように）
  function toggleAsk(): void {
    menu = null;
    if (ask.isOpen) return ask.close();
    diff.close();
    ask.open();
  }
  function openDiff(): void {
    menu = null;
    ask.close();
    diff.open();
  }
  function openFile(at: FileAt): void {
    menu = null;
    ask.close();
    diff.openFile(at);
  }
  onFiles(() => isOpen() && view === "thread" && update());
  const more = initMoreMenu({
    btn: moreBtn,
    detail: () => (isOpen() && view === "thread" ? thread() : undefined),
    pickProject,
    setPri: (to) => setOpt("pri", to),
    setProj: (to) => setOpt("proj", to)
  });

  function openDock(): void {
    keepTalk();
    dockOpen = true;
    dockFresh = true;
    render(true);
  }

  // ---------- 部品 ----------
  const trayHtml = (anim: boolean): string => tray({ anim });

  // 入力欄（右パネルと同じ部品）。hero は真ん中の大きい形、dock はスレッドの下に出る形
  function composerHtml(kind: "hero" | "dock", anim: boolean): string {
    const { text, refs } = box();
    return composer({
      cls: `nt-cmp is-${kind}${kind === "dock" && dockFresh ? " is-in" : ""}`,
      input: "data-ntin",
      text,
      placeholder: kind === "hero" ? "Describe the task…" : "Reply…",
      aria: kind === "hero" ? "What do you need done?" : "Reply",
      refs,
      unrefAttr: "data-ntunref",
      rec: !!rec,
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
    p === "none"
      ? projMark(undefined) + "No project"
      : p === "auto"
        ? `${IC.folder}Auto`
        : `${projMark(store.project(p))}<span translate="no">${esc(store.project(p)?.name ?? "")}</span>`;
  const check = (on: boolean): string => (on ? '<span class="chk">✓</span>' : "");
  function menuHtml(kind: ButtonMenu, anim: boolean, right: boolean): string {
    const o = opts();
    const cls = `ak-menu${right ? " is-right" : ""}${anim ? " is-new" : ""}`;
    if (kind === "proj") {
      const hold = view === "thread" ? moveHold(T()) : "";
      return `<div class="${cls}" role="menu"><h5>Project</h5>${store.data.projects
        .filter((p) => !p.archived)
        .map(
          ({ id: k, ...p }) =>
            `<button type="button" class="ak-mi" data-ntset="proj|${esc(k)}"${hold && o.proj !== k ? " disabled" : ""}>${projMark(p)}<span class="tx" translate="no">${esc(p.name)}</span>${check(o.proj === k)}</button>`
        )
        .join(
          ""
        )}${view === "new" ? `<div class="hr"></div><button type="button" class="ak-mi" data-ntset="proj|auto">${IC.spark}<span class="tx">Auto<small>Sort it from what you write</small></span>${check(o.proj === "auto")}</button>` : ""}<button type="button" class="ak-mi" data-ntset="proj|none"${hold && o.proj !== "none" ? " disabled" : ""}>${projMark(undefined)}<span class="tx">No project</span>${check(o.proj === "none")}</button>${newProjectRow(hold)}</div>`;
    }
    if (kind === "pri") {
      // 送る前だけ「Agent decides」（送ると、書いた文から決まった優先度になる）
      return `<div class="${cls}" style="min-width:220px" role="menu"><h5>Priority</h5>${PRI.map(([k, n]) => `<button type="button" class="ak-mi" data-ntset="pri|${k}">${priBars(k)}<span class="tx">${n}</span>${check(o.pri === k)}</button>`).join("")}${view === "new" ? `<div class="hr"></div><button type="button" class="ak-mi" data-ntset="pri|agent_decides">${priBars("agent_decides")}<span class="tx">Agent decides<small>Set from what you write</small></span>${check(o.pri === "agent_decides")}</button>` : ""}</div>`;
    }
    // 作業するフォルダ（プロジェクトにいくつかあるとき）と、別のコピーで作業するか
    if (kind === "folder") {
      const F = store.project(o.proj)?.folders ?? [];
      const at = o.folder ?? F[0]?.id;
      return `<div class="${cls} is-wide" role="menu"><h5>Folder</h5>${F.map((f) => `<button type="button" class="ak-mi" data-ntset="folder|${esc(f.id)}">${IC.folder}<span class="tx nt-mono">${esc(f.path)}</span>${check(at === f.id)}</button>`).join("")}${F.length > 1 ? `<button type="button" class="ak-mi" data-ntset="folder|all">${IC.folders}<span class="tx">All folders<small>The agent can read and change each of them</small></span>${check(at === "all")}</button>` : ""}<div class="hr"></div><button type="button" class="ak-mi" role="menuitemcheckbox" aria-checked="${!!o.copy}" data-ntset="copy|toggle">${IC.copy}<span class="tx">Work in a separate copy<small>Threads running at the same time won’t step on each other</small></span>${check(!!o.copy)}</button></div>`;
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
      items: [value: string | number, name: string][],
      attr: string,
      cur: string | number,
      scroll = false
    ): string =>
      `<div class="${cls} nt-rep-menu" role="menu"><h5 class="nt-mh">${back}${title}</h5><div class="nt-rep-list${scroll ? " is-scroll" : ""}" data-ntlist>${items.map(([v, n]) => `<button type="button" class="ak-mi${cur === v ? " is-cur" : ""}" ${attr}="${v}"><span class="tx nt-num">${esc(n)}</span>${check(cur === v)}</button>`).join("")}</div></div>`;
    if (repPage === "freq")
      return list(
        "Repeat",
        REPEAT.map(([k, n]) => [k, n]),
        "data-ntrepf",
        r.kind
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
      `<button type="button" class="nt-rep-row is-btn" data-ntreppage="${page}"><span>${label}</span><b data-full>${esc(value)}</b><i class="nt-rep-go">${IC.chev}</i></button>`;
    const days = daysOf(r);
    return `<div class="${cls} nt-rep-menu" role="menu"><h5 class="nt-mh">${back}Keep doing this</h5>
      ${row("Repeat", "freq", REPEAT.find((x) => x[0] === r.kind)?.[1] ?? "")}
      ${r.kind === "weekly" ? `<div class="nt-rep-row"><span>Days</span><div class="nt-days">${DAYS.map(([k, n]) => `<button type="button" class="${days.includes(k) ? "is-on" : ""}" aria-pressed="${days.includes(k)}" data-ntrepd="${k}">${n}</button>`).join("")}</div></div>` : ""}
      ${r.kind === "monthly" ? row("Date", "date", dateShort(r.date)) : ""}
      ${r.kind === "hourly" ? row("Interval", "every", everyName(r.every)) : ""}
      ${r.kind !== "hourly" && r.kind !== "similar" ? row("Time", "time", r.time) : ""}
      <div class="hr"></div>
      <div class="nt-rep-foot"><button type="button" class="nt-rep-set" data-ntrepset>Set</button></div>
    </div>`;
  }

  // 箱の下の 🔁 の印（押すと頻度を選び直す。× で外す）
  const repChip = (): string =>
    set.repeat
      ? `<span class="nt-repchip${set.repeat.kind === "similar" ? " is-arrival" : ""}"><button type="button" data-ntrepedit aria-label="${esc(repeatLabel(set.repeat))}">${IC.repeat}<span data-full>${esc(repeatShort(set.repeat))}</span></button><button type="button" class="x" data-ntrepx aria-label="Don’t repeat">${IC.x}</button></span>`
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
    const btn = (kind: ButtonMenu, inner: string, right: boolean): string =>
      `<span class="nt-anc"><button type="button" class="${cls}${menu === kind ? " is-on" : ""}" data-ntmenu="${kind}" aria-expanded="${menu === kind}">${inner}</button>${menu === kind ? menuHtml(kind, anim, right) : ""}</span>`;
    const F = store.project(o.proj)?.folders ?? [];
    const fname =
      o.folder === "all"
        ? "All folders"
        : ((F.find((f) => f.id === o.folder) ?? F[0])?.path.split("/").pop() ?? "");
    return {
      folder:
        view === "new" && F.length
          ? btn(
              "folder",
              `${o.folder === "all" ? IC.folders : IC.folder}<span class="nt-mono">${esc(fname)}</span>${o.copy ? `<span class="nt-copy" role="img" aria-label="Separate copy">${IC.copy}</span>` : ""}`,
              false
            )
          : "",
      proj: btn("proj", projLabel(o.proj), false),
      pri: btn("pri", `${priBars(o.pri)}${p ? p[1] : "Agent decides"}`, rightSide),
      mode: btn("mode", `${m.icon}${m.name}`, rightSide)
    };
  }

  // ---------- 画面 ----------
  function heroHtml(anim: boolean): string {
    const b = setBtns("nt-opt", anim, true);
    // 例は見本のプロジェクトの分だけ。自分で作ったプロジェクトでは、何も出さない
    const sug: [string, string][] =
      set.proj === "auto"
        ? Object.entries(SUGGESTIONS)
            .filter(([k]) => store.project(k)?.archived === false)
            .map(([k, L]) => [k, L[0] ?? ""])
        : (SUGGESTIONS[set.proj] ?? []).map((t) => [set.proj, t]);
    return `<div class="nt-hero"><div class="in${entering ? " is-entering" : ""}">
      <h1>What do you need done?</h1>
      ${composerHtml("hero", anim)}
      <div class="nt-opts">${b.proj}${b.folder}${repChip()}<span class="grow"></span>${b.pri}${b.mode}</div>
      <div class="nt-sugg${box().text.trim() ? " is-hidden" : ""}">${sug.map(([k, t]) => `<button type="button" class="nt-sg" data-ntsug="${esc(k)}|${esc(t)}">${projMark(store.project(k))}${esc(t)}${IC.arrow}</button>`).join("")}</div>
    </div></div>`;
  }

  const ago = (at: number): string => (minutesAgo(at) < 1 ? "just now" : timeLabel(at, { suffix: " ago" }));
  // 「やめる」は、画面の言葉ごとに言い方がちがうので、この場で選ぶ
  const cancelBtn = (attr: string): string =>
    `<button type="button" class="st-btn is-sm is-ghost" ${attr} translate="no">${esc(CANCEL_RESUME[COLS.indexOf(prefs().language)]!)}</button>`;
  function entryHtml(e: Entry): string {
    // 相手からのメッセージ（Gmail・Slack など）と、あなたが送った返事
    if (e.k === "plan" || e.k === "compacted") return e.html;
    if (e.k === "from")
      return `<div class="nt-you is-from"><div class="nt-who">${itemSource(T().item).mark}<b translate="no">${esc(e.who)}</b><span class="t">${ago(e.at)}</span></div>${e.calendar ?? `<p translate="no">${esc(e.text)}</p>`}</div>`;
    if (e.k === "sent")
      return bubbleHtml(`To ${esc(e.to)} · ${ago(e.at)}`, `<p translate="no">${esc(e.text)}</p>`, " nt-you");
    // 終わったときの一行（Merged・Replied など）と、順番待ちの理由
    if (e.k === "done")
      return `<div class="nt-end is-done">${IC.check}<span>${esc(e.text)}</span><span class="t">${ago(e.at)}</span></div>`;
    if (e.k === "wait")
      return `<div class="nt-end is-wait">${IC.clock}<span>${esc(e.text)}</span>${e.merges ? cancelBtn("data-nt-cancel-merge") : ""}</div>`;
    if (e.k === "moved")
      return `<div class="nt-end">${projMark(store.data.projects.find((p) => p.name === e.name))}<span>Moved to ${esc(e.name)}</span><code>${esc(e.path)}</code><span>Works here from your next message</span></div>`;
    if (e.k === "you")
      return (
        bubbleHtml(
          `${e.auto ? "Automation · " : ""}${ago(e.at)}`,
          `${e.refs.length ? `<div class="ak-attrow">${e.refs.map((r) => viewHtml(r, r.kind === "pin" ? r.name : undefined)).join("")}</div>` : ""}${e.text ? `<p${e.chosen ? "" : ' translate="no"'}>${esc(e.text)}</p>` : ""}${commentsHtml(e.notes)}`,
          " nt-you"
        ) + triggerHtml(e.trigger ?? null)
      );
    if (e.k === "browser") {
      const url = imageUrl(e.src);
      const shot = url ? `<img class="nt-shot" data-key="${esc(e.id)}" data-shot="${esc(url)}" alt="">` : "";
      if (working(T()) && T().run?.doing?.browser_id === e.id) return shot;
      const steps = e.steps.map((text) => entryHtml({ k: "s", text })).join("");
      return `<details class="nt-steps" data-key="${esc(e.id)}"><summary><span class="ln">${esc(e.text)}</span>${IC.chev}</summary><div class="nt-steps-in">${steps}${shot}</div></details>`;
    }
    if (e.k === "img") {
      const made = e.src !== null;
      const label = made ? "" : working(T()) ? drawingLabel() : "<span>Stopped</span>";
      return `<div class="ak-gen nt-img${made ? " is-revealed" : working(T()) ? "" : " is-stopped"}" data-key="${esc(e.id)}">${genHtml(e.src === null ? "" : madeImage({ name: e.name, src: e.src }), label)}</div>`;
    }
    if (e.k === "head")
      return `<div class="nt-who is-agent">${av(e.engine)}<b>${engineName(e.engine)}</b><span class="t">${esc(modelLabel(e.engine, e.model))} · ${ago(e.at)}</span></div>`;
    if (e.k === "s") return `<div class="nt-step">${esc(e.text)}</div>`;
    if (e.k === "agents") return e.list.map(agentHtml).join("");
    // 実行したコマンド：1行で出し、押すと出力（読むだけ）
    if (e.k === "cmd")
      return `<details class="nt-cmd"><summary>${IC.term}<span class="tx">Ran</span><code>${esc(e.text)}</code><span class="res${e.bad ? " is-bad" : ""}">${esc(e.res)}</span>${IC.chev}</summary><pre class="nt-term" translate="no"><span class="pr">$</span> ${esc(e.text)}
${esc(e.out)}</pre></details>`;
    return rich(e.text)
      ? `<div class="nt-p md-report" translate="no">${linkFiles(markdown(e.text), T())}</div>`
      : `<p class="nt-p"${keep(e.text)}>${esc(e.text)}</p>`;
  }

  // ---------- 手分け（エンジンが自分で動かす助手） ----------
  const agentName = ({ name }: AgentWork): string =>
    name ? `<span class="nm" translate="no">${esc(name)}</span>` : '<span class="nm">Agent</span>';
  // かかった時間。動いているあいだは、5秒ごとに進める
  function spentText(from: number, to: number | null): string {
    const s = Math.max(0, Math.round(((to ?? Date.now()) - from) / 1000));
    if (s < 60) return `${to ? s : s - (s % 5)}s`;
    return s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`;
  }
  const spent = ({ started_at, ended_at }: AgentWork): string =>
    `<span class="t"${ended_at ? "" : ` data-since="${started_at}"`}>${spentText(started_at, ended_at)}</span>`;
  // 時間の文字だけを替える。画面ごと描き直すと、書いている返事やボタンに触ってしまう
  setInterval(() => {
    if (!isOpen()) return;
    for (const el of root.querySelectorAll<HTMLElement>(".nt-ag[open] [data-since]"))
      el.textContent = spentText(Number(el.dataset.since), null);
  }, 5000);
  const AGENT_END = { done: "Done", failed: "Failed", stopped: "Stopped" };
  // 終わったあとの記録。押すと、返してきた文
  function agentHtml(a: AgentWork): string {
    const end = a.state === "failed" || a.state === "stopped" ? AGENT_END[a.state] : "",
      head = `${IC.agent}${agentName(a)}${end ? `<span class="res${a.state === "failed" ? " is-bad" : " is-off"}">${end}</span>` : ""}${spent(a)}`;
    return a.result
      ? `<details class="nt-cmd is-ag" data-key="${esc(a.id)}"><summary>${head}${IC.chev}</summary><div class="nt-agr md-report" translate="no">${linkFiles(markdown(a.result), T())}</div></details>`
      : `<div class="nt-cmd is-ag" data-key="${esc(a.id)}"><div class="nt-agh">${head}</div></div>`;
  }
  // 動いているあいだは「いま何をしているか」の代わりに1行で出す。押すと、それぞれが何をしているか
  const isBusy = (e: Entry): e is AgentsEntry =>
    e.k === "agents" && e.list.some((a) => a.state === "working") && working(T());
  function busyHtml(items: Entry[]): string {
    const list = items.filter(isBusy).flatMap((e) => e.list),
      n = list.filter((a) => a.state === "working").length;
    if (!n) return "";
    const row = (a: AgentWork): string => {
      const on = a.state === "working",
        doing = a.state === "working" ? doingText(a.doing) : AGENT_END[a.state];
      return `<div class="is-${a.state}" data-key="${esc(a.id)}">${on ? "<i></i>" : a.state === "done" ? IC.check : IC.x}${agentName(a)}<span class="do"${on && a.doing?.kind === "note" ? ' translate="no"' : ""}>${esc(doing)}</span>${spent(a)}</div>`;
    };
    return `<details class="nt-ag"><summary>${thinkHtml(`${n} ${n === 1 ? "agent" : "agents"} working`)}${IC.chev}</summary><div class="nt-agl">${list.map(row).join("")}</div></details>`;
  }

  // 作業の記録は流さない。エンジンの最新の一文だけを「いま」として出し、ほかの記録は1行にたたむ（押すと全部）。
  // 作業中は、いちばん下に「いま何をしているか」を出す（中身は showNow が入れる）
  const itemsOf = (d: ItemDetail, st: ThreadStatus): Entry[] =>
    threadOf(d).filter((e) => st !== "done" || e.k !== "done");
  const saidIn = (items: Entry[]): Said[] =>
    items.filter(isMine).map((e) => ({
      text: e.text || (e.k === "you" ? (e.refs[0]?.name ?? e.notes[0]?.body ?? "") : ""),
      at: e.at,
      own: e.k === "sent" || !e.chosen
    }));
  // 開いたときに見えていた、はじめの入力。そこから下は、続きを頼んでもたたまない（読んでいた答えが消えないように）
  let since: number | null = null;
  function seenFrom(items: Entry[], done: boolean): number {
    const last = shownFrom(items, done),
      first = items[last];
    since ??= first && isMine(first) ? first.at : null;
    const seen = items.findIndex((e) => isMine(e) && e.at === since);
    return seen < 0 ? last : Math.min(seen, last);
  }
  // 開閉のボタン。前のやり取りがなければ、何も出さない
  function pastButton(d: ItemDetail, st: ThreadStatus): string {
    const items = itemsOf(d, st),
      before = items.slice(0, seenFrom(items, st === "done"));
    const marks = new Map<string, string>(),
      from = itemSource(d.item);
    for (const e of before) {
      if (e.k === "from") marks.set(from.key, from.mark);
      else if (e.k === "head") marks.set(e.engine, sourceMark(e.engine));
    }
    return past.button(marks.size || before.some(isMine) ? marks : null);
  }
  function logHtml(d: ItemDetail, st: ThreadStatus): string {
    const items = itemsOf(d, st);
    const last = items.findLast((e) => e.k === "from");
    if (last && d.event) last.calendar = calendarHtml(d.event, d.item.title, last.text);
    const first = items.find((e) => e.k === "you");
    if (first) first.trigger = d.trigger;
    const groups: Entry[][] = [];
    for (const e of past.open ? items : items.slice(seenFrom(items, st === "done"))) {
      const group = groups.at(-1);
      if (group && !isMine(e)) group.push(e);
      else groups.push([e]);
    }
    const list = groups.map((list): Exchange => {
      const [mine] = list,
        at = list.find((e) => "at" in e);
      return {
        said: mine && isMine(mine) ? { text: mine.text, at: mine.at, own: true } : null,
        at: at && "at" in at ? at.at : d.item.arrived_at,
        engine: list.find((e): e is HeadEntry => e.k === "head")?.engine,
        html: partsHtml(raiseCompacted(list.filter((e) => !isBusy(e))))
      };
    });
    const tail =
      st === "stopped" && d.item.resume_at
        ? `<div class="nt-end is-wait">${IC.clock}<span>Continues at ${esc(resumeTime(d.item.resume_at))}</span>${cancelBtn("data-nt-cancel-resume")}</div>`
        : working(d)
          ? busyHtml(items) || '<div class="nt-think"></div>'
          : "";
    // 会話のあいだは、いまの1往復に1画面ぶんの高さを取る。頼んだ文を上に置いたまま、答えが下に伸びる
    return talking && !past.open && list.length > 1
      ? `${exchangesHtml(list.slice(0, -1), false)}<div class="nt-last">${exchangesHtml(list.slice(-1), false)}${tail}</div>`
      : exchangesHtml(list, past.open) + tail;
  }
  // 会話の要約は、頼んだ文のすぐ下に1行だけ出す。起きたところに出すと、作業の記録が2つに割れる
  function raiseCompacted(list: Entry[]): Entry[] {
    const note = list.findLast((e) => e.k === "compacted");
    if (!note) return list;
    const rest = list.filter((e) => e.k !== "compacted"),
      n = rest[0] && isMine(rest[0]) ? 1 : 0;
    return [...rest.slice(0, n), note, ...rest.slice(n)];
  }
  function partsHtml(items: Entry[]): string {
    const parts: (Segment | { entry: Entry })[] = [];
    let seg: Segment | null = null;
    for (const e of items) {
      if (e.k === "head") {
        seg = { head: e, list: [] };
        parts.push(seg);
        continue;
      }
      if (seg && (e.k === "p" || e.k === "s" || e.k === "cmd" || e.k === "agents")) {
        seg.list.push(e);
        continue;
      }
      seg = null;
      parts.push({ entry: e });
      if (e.k === "img" || e.k === "browser") parts.push((seg = { head: null, list: [] }));
    }
    return parts.map((x) => ("head" in x ? segHtml(x) : entryHtml(x.entry))).join("");
  }
  function segHtml(seg: Segment): string {
    const ps = seg.list.filter((e): e is TextEntry => e.k === "p");
    const now = ps[ps.length - 1];
    const rest = seg.list.filter((e) => e !== now);
    const steps = rest.filter((e) => e.k !== "p");
    const sum = (steps.length ? steps : rest.slice(0, 1))
      .map((e) =>
        e.k === "cmd"
          ? `<span><code>${esc(e.text)}</code> <span class="res${e.bad ? " is-bad" : ""}">${esc(e.res)}</span></span>`
          : `<span${e.k === "p" ? keep(e.text) : ""}>${esc(e.text)}</span>`
      )
      .join("<i>·</i>");
    // 段落や箇条書きのある答えは、整えて出す
    const nowHtml = !now
      ? ""
      : `${now.q ? `<p class="itm-q" translate="no">${esc(now.q)}</p>` : ""}${
          rich(now.text) || now.text.trim().includes("\n")
            ? `<div class="nt-p nt-now md-report" translate="no">${linkFiles(markdown(now.text), T())}</div>`
            : `<p class="nt-p nt-now"${keep(now.text)}><span>${esc(now.text)}</span></p>`
        }`;
    const restHtml = rest.length
      ? `<details class="nt-steps"><summary><span class="ln">${sum}</span>${IC.chev}</summary><div class="nt-steps-in">${rest.map(entryHtml).join("")}</div></details>`
      : "";
    return (seg.head ? entryHtml(seg.head) : "") + nowHtml + restHtml;
  }

  // 止める・続ける（動いている作業は、いつでもここで止められる）
  const haltHtml = ({ item: x }: ItemDetail, cls = "itm-ib"): string => {
    const s = statusOf(x.id);
    return isPerson(x) || !(x.work_state === "working" || s === "stopped")
      ? ""
      : haltBtn(s === "stopped", cls, "data-nthalt", "S");
  };

  // 横で聞く（案件の画面の相談と同じ印）。作業は止まらない
  const askHtml = (): string =>
    `<button type="button" class="itm-ib itm-askb${ask.isOpen ? " is-on" : ""}" data-ntask aria-label="Ask" data-tip="Ask|A">${IC.ask}</button>`;

  // 途中でも、もう要らない作業は終わりにできる
  const canFinish = (x: ItemSummary): boolean =>
    ["in_progress", "needs_decision"].includes(x.state) && !x.app;

  function threadHtml(anim: boolean): string {
    const t = T(),
      x = t.item,
      person = isPerson(x);
    const b = setBtns("nt-tag", anim, false);
    const st = statusOf(x.id);
    if (st !== "waiting" && st !== "done") worked = true;
    const auto = store.automation(t.automation_id);
    // 人やサービスとのやり取りは、ここからは続けない
    const dock = person
      ? past.open
        ? `<div class="itm-pill is-latest">${LATEST}</div>`
        : ""
      : talk
        ? talk.html
        : dockOpen
          ? composerHtml("dock", anim)
          : // 判断待ちの下の帯と同じ部品。左が言葉のボタン、右が印
            `<div class="itm-pill${dockFresh ? " is-in" : ""}"><button type="button" class="itm-go" data-ntdock>Reply <kbd>R</kbd></button><button type="button" class="itm-ib" data-mic aria-label="Talk" data-tip="Talk|Space">${IC.mic}</button>${askHtml()}${haltHtml(t)}${canFinish(x) ? actBtn("done", "data-ntdone", true) : ""}${past.open ? LATEST : ""}</div>`;
    const tag =
      st === "done"
        ? `<span class="nt-tag is-done">${IC.check}${esc(x.state === "hidden" ? "Hidden" : x.ai_line || "Done")}</span>`
        : st === "queued"
          ? `<span class="nt-tag is-queued">${IC.clock}${awaitsChecks(x) ? "Waiting" : "Queued"}</span>`
          : st === "stopped"
            ? '<span class="nt-tag is-stopped">Stopped</span>'
            : st === "waiting"
              ? '<span class="nt-tag">To decide</span>'
              : '<span class="nt-tag is-status">In progress</span>';
    // 差分を開いているあいだは、同じ数を2つ並べない
    const change = diff.isDiff ? undefined : codeChange(t);
    return `<div class="nt-scroll"><div class="pst-frame"><div class="nt-doc${past.open ? " is-past" : ""}${entering ? " is-entering" : ""}">
        <h1 class="nt-title" translate="no">${esc(x.title)}</h1>
        <div class="nt-tags">${tag}${b.pri}${b.proj}${person ? "" : b.mode}${change ? `<button type="button" class="nt-tag nt-chg" data-ntchg aria-label="Code changes">${changeCount(change)}</button>` : ""}${auto && auto.repeat.kind !== "similar" ? `<button type="button" class="nt-tag is-repeat" data-ntautolink>${IC.repeat}${esc(repeatShort(auto.repeat))}</button>` : ""}${pastButton(t, st)}</div>
        <div class="nt-log">${logHtml(t, st)}</div>
      </div>${past.side(t, past.open ? saidIn(itemsOf(t, st)) : [])}</div></div>
      <div class="nt-dock">${dock}</div>`;
  }

  // モデルの小窓は、窓に入る高さまで縮める。はみ出すと、画面ごとスクロールしてしまう
  function fitPicker(): void {
    const pop = root.querySelector<HTMLElement>(".nt-cmp.is-hero .ak-pop"),
      box = pop?.parentElement?.getBoundingClientRect();
    if (!pop || !box) return;
    const { top, bottom } = root.getBoundingClientRect();
    const below = bottom - box.bottom - 17,
      above = box.top - top - 17;
    const up = below < 300 && above > below;
    pop.classList.toggle("is-up", up);
    pop.style.maxHeight = `${Math.floor(up ? above : below)}px`;
  }
  window.addEventListener("resize", fitPicker);
  // 開いたメニューが窓の下にはみ出すなら、上に開く
  function flipMenus(): void {
    const bottom = root.getBoundingClientRect().bottom - 8;
    const top = root.getBoundingClientRect().top + 8;
    // 下に入らなければ、空いているほうに開く。それでも入らなければ、中をスクロール
    root.querySelectorAll<HTMLElement>(".ak-menu").forEach((m) => {
      if (m.matches(".nt-rep-menu")) keepInside(m, root);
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
  // 同じ記録の前の画面は、次を読み終わるまで残す。遅れて届いた古い画面には戻さない。
  function drawThread(draw: () => void) {
    const shots = () => [...root.querySelectorAll<HTMLImageElement>("img[data-shot]")];
    const previous = new Map(shots().map((img) => [img.dataset.key, img]));
    // マイクの知らせは、描き直しても消えるまで残す
    const note = root.querySelector(".nt-dock > .voice-notice");
    note?.remove();
    draw();
    const dock = root.querySelector<HTMLElement>(".nt-dock");
    if (note) dock?.prepend(note);
    if (dock && talk) fitTalk(dock);
    for (const slot of shots()) {
      const url = slot.dataset.shot!;
      const img = previous.get(slot.dataset.key) ?? slot;
      if (slot !== img) {
        img.dataset.shot = url;
        slot.replaceWith(img);
      }
      if (img.src === url || img.dataset.loading === url) continue;
      img.dataset.loading = url;
      const next = new Image();
      next.src = url;
      void next
        .decode()
        .then(() => {
          if (!img.isConnected || img.dataset.shot !== url) return;
          const sc = img.closest(".nt-scroll");
          const near = sc && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 200;
          next.className = img.className;
          next.alt = "";
          next.dataset.key = img.dataset.key;
          next.dataset.shot = url;
          img.replaceWith(next);
          if (near && !next.closest("details") && follows()) follow();
        })
        .catch(() => {
          if (img.dataset.loading === url) delete img.dataset.loading;
        });
    }
  }
  function render(focus = false): void {
    const ta0 = root.querySelector<HTMLTextAreaElement>("[data-ntin]");
    const caret = ta0 && document.activeElement === ta0 ? ta0.selectionStart : null;
    const anim = menu !== shownMenu; // メニューは開いたときだけ動かす（右パネルと同じ）
    shownMenu = menu;
    if (menu !== "model") picker.close();
    const prev = captureSegs(root);
    if (view === "thread" && !thread()) return;
    keepChoices();
    // 同じスレッドを描き直すだけなら、読んでいた場所のままにする
    const top = entering ? 0 : (root.querySelector(".nt-scroll")?.scrollTop ?? 0);
    drawThread(() => paint(root, view === "new" ? heroHtml(anim) : threadHtml(anim)));
    const sc = root.querySelector(".nt-scroll");
    if (sc) sc.scrollTop = top;
    playSegs(root, prev);
    picker.afterRender(root);
    centerCurrent(root.querySelector<HTMLElement>("[data-ntlist].is-scroll"));
    flipMenus();
    fitPicker();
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
    chrome();
    syncScene();
    showNow();
    past.sync();
  }
  function chrome(): void {
    onChrome({
      view,
      title: view === "thread" ? T().item.title : "",
      at: tabOf(cur)
    });
  }
  // 作業しているところを、この画面で見ていた
  let worked = false;
  // 見ているあいだに、答えが届いた。ここから先は会話として続ける
  let talking = false;
  // 答えを待つあいだに、自分で画面を動かした。読んでいるところから動かさない
  let roamed = false;
  function answered(): void {
    talking = true;
    const x = T().item;
    // この画面に出したら読んだことにする。できなくても、読むのには困らない
    if (x.unread) store.call("mark_read", { item_id: x.id }).catch(() => {});
    quiet();
    if (!roamed) toAsked();
  }
  // 頼んだ文を上に置いて、答えを頭から読めるようにする。1往復だけなら、題から見せる
  function toAsked(): void {
    const s = root.querySelector<HTMLElement>(".nt-scroll"),
      asked = [...root.querySelectorAll<HTMLElement>(".nt-you")];
    const last = asked.at(-1);
    if (!s || !last || past.open) return;
    const box = s.getBoundingClientRect(),
      scale = box.height / s.offsetHeight || 1;
    s.scrollTo({
      top: asked.length < 2 ? 0 : s.scrollTop + (last.getBoundingClientRect().top - box.top) / scale - 22,
      behavior: isStill() ? "auto" : "smooth"
    });
  }
  root.addEventListener("wheel", () => (roamed = true), { passive: true });

  // できごとが届いたとき。書いている返事、開いているたたみ、スクロールの位置は、そのまま残す
  function update(): void {
    if (sending) return;
    quiet();
    ask.update();
    diff.update();
  }
  function quiet(): void {
    whenTyped(() => {
      if (!isOpen() || (view === "thread" && !thread())) return;
      if (view === "new" && !picker.model && store.data.live) picker.start(prefs().default_model);
      const sc = root.querySelector<HTMLElement>(".nt-scroll");
      const near = !!sc && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 200;
      const prev = captureSegs(root);
      const before = root.querySelectorAll(LINES).length;
      keepFocus(root, () =>
        drawThread(() => repaint(root, view === "new" ? heroHtml(false) : threadHtml(false)))
      );
      playSegs(root, prev);
      const ta = field();
      fillField(ta, box().text);
      syncSend();
      if (ta) fit(ta);
      if (view === "thread") chrome();
      showNow();
      // 下の近くを見ているときだけ、新しいものに合わせて下へ送る
      const after = root.querySelectorAll(LINES).length;
      if (near && after !== before && follows()) follow();
      past.sync();
    });
  }
  function fit(t: HTMLElement): void {
    t.style.height = "auto";
    t.style.height = `${Math.min(t.closest<HTMLElement>(".is-hero") ? 220 : 140, t.scrollHeight)}px`;
  }
  // 作業の記録は、届くたびに下へ送る。答えは頭から読むので、送らない
  const follows = (): boolean => !talking && statusOf(cur) !== "waiting";
  // 新しいものに合わせて下へ送る。ただし、いちばん下が文なら、その頭より先へは送らない。
  // エンジンの最後の文は、判断待ちになった知らせより先に届くので、ここではまだ答えだと分からない
  function follow(): void {
    const s = root.querySelector<HTMLElement>(".nt-scroll");
    if (!s) return;
    const last = [...s.querySelectorAll<HTMLElement>(".nt-now, .nt-img, .nt-shot")].at(-1);
    let to = s.scrollHeight - s.clientHeight;
    if (last?.matches(".nt-now")) {
      const box = s.getBoundingClientRect(),
        head = last.previousElementSibling?.matches(".itm-q") ? last.previousElementSibling : last;
      const top = (head.getBoundingClientRect().top - box.top) / (box.height / s.offsetHeight || 1);
      // 頭がもう見えていれば、読んでいるところから動かさない
      if (top < s.clientHeight * 0.6) return;
      to = Math.min(to, s.scrollTop + top - 60);
    }
    if (to > s.scrollTop) s.scrollTop = to;
  }
  const scrollEnd = (): void => {
    const s = root.querySelector<HTMLElement>(".nt-scroll");
    if (s) s.scrollTop = s.scrollHeight;
  };

  // ---------- いま何をしているか（考え中と同じ部品） ----------
  const doingText = (d: Doing | null | undefined): string =>
    d?.kind === "compacting"
      ? "Compacting"
      : !d?.text
        ? ""
        : d.kind === "note"
          ? d.text
          : `${DOING[d.kind]} ${d.text}`;
  // 変わったときだけ、文を入れ替える
  function showNow(): void {
    const box = root.querySelector<HTMLElement>(".nt-think");
    const steady = (el: Element): void => {
      for (const a of el.getAnimations({ subtree: true })) if (a instanceof CSSAnimation) a.startTime = 0;
    };
    root.querySelectorAll(".nt-ag").forEach(steady);
    if (!box) return;
    const text = doingText(thread()?.run?.doing) || "Thinking";
    const said = box.querySelector<HTMLElement>(".t-think");
    if (said && text === nowText) return;
    if (said) swapThinkText(said, text);
    else box.innerHTML = thinkHtml(text);
    nowText = text;
    // 部品が入れ替わっても、点と光が頭から始まり直さないように、いつも同じ時計で動かす
    steady(box);
  }

  // ---------- 送る ----------
  const field = (): HTMLTextAreaElement | null => root.querySelector<HTMLTextAreaElement>("[data-ntin]");
  // この画面で、押したあとに変わったら「触った」と見なすもの（箱の下で選んだものも）
  const look = (): unknown[] => [
    isOpen(),
    view,
    cur,
    menu,
    rec,
    talk,
    dockOpen,
    JSON.stringify([set, picker.choice()])
  ];
  // 裏が受けてから、書いた文を消して画面を変える。断られたら、書いた文も選んだものもそのまま残る
  async function send(): Promise<void> {
    const key = boxKey(),
      now = box();
    if (sending || (!now.text.trim() && !now.refs.length && !isReading(key))) return;
    // メニューと聞き取りは、押したときに閉じる。待ったあとに開いているものは、あとから開いたもの
    if (menu || rec) {
      menu = null;
      rec?.keep();
      render(true);
    }
    const choice = picker.choice(),
      made = { ...set, repeat: set.repeat && trimRepeat(set.repeat) },
      t = view === "thread" ? T().item : null;
    // 前に頼んで、まだ出ていない画面があれば、送るほうが新しい
    newTurn();
    const target = draftBox(key, ({ text }) => {
      if (key === boxKey()) fillField(field(), text);
    });
    const sent = press(target, { refs: now.refs, stay: here(look) });
    const body = sent.text.trim();
    sending = true;
    try {
      if (t) {
        const out = await sent.send("reply_thread", (refs) => ({
          item_id: t.id,
          body,
          attachments: toAttachments(refs),
          choice
        }));
        if (out) await replied(t.id, sent);
        // 付けたファイルが読めず、送らなかった。話した文も残っているので、見えるように開く
        else if (cur === t.id && box().text) dockOpen = true;
        return;
      }
      const out = await sent.send("start_thread", (refs) => ({
        text: body,
        attachments: toAttachments(refs),
        project_id: made.proj === "auto" ? null : made.proj,
        folder_id: made.proj === "auto" ? null : made.folder,
        separate_copy: made.copy,
        priority: made.pri === "agent_decides" ? null : made.pri,
        mode: made.mode,
        choice,
        repeat: made.repeat,
        match_text: null
      }));
      if (out) await started(out.item, choice.engine, sent);
    } catch (error) {
      // 話して送った文も、送れなければ欄に残っている。見えるように開く
      if (t && cur === t.id && box().text) dockOpen = true;
      failed(t?.title ?? "New thread", { engine: choice.engine })(error);
    } finally {
      sending = false;
      update();
      onSettled();
    }
  }
  // 下の帯で話す。書きかけがあれば送らず、その後ろに足す
  function startVoice(click: boolean): void {
    if (talk) return;
    if (!click) eatKey(" ");
    if (!click && ask.isOpen && document.activeElement?.closest(".itm-ask")) return ask.holdRec();
    // カーソルを相談の欄に戻さない。戻すと、R や Esc が話しているバーに届かない
    if (ask.isRecording) ask.stopRec(false, false);
    const id = cur;
    const empty = (): boolean => {
      const { text, refs } = box();
      return !text.trim() && !refs.length && !isReading(boxKey()) && !sending;
    };
    talk = startTalk({
      at: { place: "thread", item_id: id },
      click,
      sends: empty(),
      dock: () => root.querySelector<HTMLElement>(".nt-dock"),
      end(how, body) {
        talk = null;
        if (cur !== id) return;
        if (how === "cancel") return quiet();
        // 話しているあいだに何か書かれていたら、確かめてもらってから送る
        const sends = how === "send" && empty();
        setBox({ text: appendSpeech(box().text, body) });
        if (sends) {
          render();
          return void send();
        }
        dockOpen = dockFresh = popin = true;
        render(true);
      }
    });
    menu = null;
    render();
  }
  // 話している途中でやめて、聞き取ったところまでを欄に残す。残したものがあれば true
  function keepTalk(): boolean {
    if (!talk) return false;
    const { heard } = talk;
    talk.cancel();
    if (heard) setBox({ text: appendSpeech(box().text, heard) });
    return !!heard;
  }
  // ここから先は、裏がもう受けたあと。画面を新しくできなくても、送れなかったことにはしない
  async function replied(id: string, sent: Press): Promise<void> {
    if (cur !== id) return;
    // 取り直せなくても、送った1通はできごとで届く
    await store.load(id).catch(() => {});
    whenTyped(() => {
      if (cur !== id) return;
      // 待っているあいだに書きはじめた続きや、開いたメニューがあれば、欄はそのまま
      const done = sent.untouched();
      roamed = false;
      if (done) {
        // 会話が続いているあいだは、欄を開けたまま次を待つ
        dockOpen = talking;
        dockFresh = !talking;
        render(talking);
      } else quiet();
      [...root.querySelectorAll(".nt-you")].at(-1)?.classList.add("is-new");
      if (!done) return;
      if (talking) toAsked();
      else scrollEnd();
    });
  }
  async function started(item: ItemSummary, engine: Engine, sent: Press): Promise<void> {
    // 開かなかったときは、始まったことだけを伝える（取り消しなど、ほかの知らせは消さない）
    const tell = (): void => {
      if (!toastShown()) toast(item.title, `Started in ${engineName(engine)}`);
    };
    if (!sent.untouched()) return tell();
    const loaded = await store.load(item.id).then(
      () => true,
      () => false
    );
    whenTyped(() => {
      if (!sent.untouched()) {
        store.release(item.id);
        return tell();
      }
      if (loaded) return show(item.id);
      // 始まったスレッドは一覧にある。そこへ戻して、始まったことを伝える
      exit("thread", item.id);
      toast(item.title, `Started in ${engineName(engine)}`);
    });
  }

  // 設定を変える。スレッドでは、すぐ裏に伝える
  function setOpt(key: string, val: string): void {
    const pri = oneOf(PRI_ORDER, val),
      mode = oneOf(
        MODES.map((m) => m.id),
        val
      );
    if (view === "new") {
      if (key === "copy") set.copy = !set.copy;
      else if (key === "folder") set.folder = val;
      else if (key === "proj") Object.assign(set, { proj: val, folder: null });
      else if (key === "pri") set.pri = pri ?? "agent_decides";
      else if (key === "mode") set.mode = mode ?? set.mode;
      return;
    }
    if (key === "proj") return moveTo(T(), val);
    const x = T().item,
      { id: item_id, title } = x;
    const done =
      key === "pri" && pri && x.priority !== pri
        ? store
            .call("set_priority", { item_id, priority: pri })
            .then((out) => out.learned && tellLearned(x, pri, out.undo?.id))
        : key === "mode" && mode
          ? store.call("set_mode", { item_id, mode })
          : null;
    done?.catch(failed(title));
  }

  // ---------- つけるもの ----------
  async function addFiles(files: Iterable<File> | null | undefined): Promise<void> {
    // 読んでいるあいだに画面を移っても、つけた箱に入れる
    const key = boxKey(),
      stay = here(look);
    const work = attachTo(key, files, (add) => {
      setDraft(key, { refs: [...draftOf(key).refs, ...add] });
      whenTyped(() => {
        if (!isOpen() || key !== boxKey()) return;
        if (stay()) render(true);
        else quiet();
      });
    });
    // 読んでいるあいだに閉じても、箱の下で選んだものは残す。読めずに何も残らなければ、消す
    keepChoices();
    await work;
    setDraft(key, {});
  }

  // ---------- 開く・閉じる ----------
  store.holds((id) => cur === id);
  // proj：プロジェクトの右クリック（New thread here）から来たとき、そのプロジェクトを選んでおく
  // near：見ていたプロジェクト。書きかけでもう別のプロジェクトを選んでいたら、そちらのまま
  function open({ proj, near }: { proj?: string | undefined; near?: string | null } = {}): void {
    newTurn();
    leave();
    view = "new";
    // 書きかけがあれば、選んだものも続きから。なければ、設定の「新しいスレッドのモデル」から始める
    const kept = readBoxChoices(draftOf(NEW).choices, freshSet(), store.data);
    set = kept?.set ?? freshSet();
    if (!store.data.projects.some((p) => !p.archived)) set.proj = "none";
    if (kept?.choice) picker.restore(kept.choice);
    else picker.start(prefs().default_model);
    const from = proj ?? (set.proj === "auto" ? near : null);
    if (from) Object.assign(set, { proj: from, folder: null });
    menu = null;
    dockOpen = false;
    entering = true;
    root.hidden = false;
    render(true);
  }
  // 見ているスレッドが判断待ちになった。中身はもう案件の画面が持っているので、ここでは手放さない
  function handOver(moved: () => number): Taken {
    rec?.keep();
    // 話している途中なら、聞き取ったところまでを残す
    const spoke = keepTalk();
    if (spoke) dockOpen = true;
    const asked = ask.isRecording;
    ask.keepRec();
    const ta = field(),
      key = boxKey(),
      { text, refs } = box(),
      choice = picker.choice(),
      asking = ask.isOpen,
      showing = diff.isOpen ? { file: diff.file } : null;
    const said = ask.hasFocus || asked ? ask.field : null;
    // 欄を開いて書いていたとき。まだ空でも、カーソルがあれば、次の1文字が画面のキーになる
    const writes = dockOpen && (ta === document.activeElement || !!text || refs.length > 0 || isReading(key));
    const range = (t: HTMLTextAreaElement | null, at = 0): { from: number; to: number } => ({
      from: at + (t?.selectionStart ?? text.length),
      to: at + (t?.selectionEnd ?? text.length)
    });
    const here = range(spoke ? null : ta),
      start = moved();
    const writing: Taken["writing"] = said
      ? { in: "ask", ...range(said) }
      : writes
        ? { in: "reply", from: start + here.from, to: start + here.to }
        : null;
    menu = null;
    more.close();
    root.hidden = true;
    cur = null;
    forget();
    past.reset();
    ask.close();
    diff.close();
    return { writing, asking, showing, choice };
  }
  function forget(): void {
    since = null;
    talking = roamed = worked = false;
  }
  // 見ていたスレッドの中身を手放す
  function leave(): void {
    more.close();
    rec?.cancel();
    talk?.cancel();
    ask.close();
    diff.close();
    const was = cur;
    cur = null;
    if (was !== null) store.release(was);
    forget();
    past.reset();
  }
  // waiting：答えが届いて、次の番は自分
  type ThreadStatus = "done" | "waiting" | "queued" | "stopped" | "progress";
  function statusOf(id: string | null): ThreadStatus {
    const x = store.item(id) ?? (id ? store.detail(id)?.item : undefined);
    return x?.state === "done" || x?.state === "hidden"
      ? "done"
      : x?.state === "needs_decision"
        ? "waiting"
        : x?.work_state === "queued"
          ? "queued"
          : x?.work_state === "stopped"
            ? "stopped"
            : "progress";
  }
  const tabOf = (id: string | null): ThreadTab => {
    const st = statusOf(id);
    return st === "done" ? "done" : st === "waiting" ? "decide" : "progress";
  };
  // 続けて開いたときは、あとから頼んだほうだけを出す
  function openThread(id: string): void {
    const mine = newTurn(),
      done = onePress();
    store.load(id).then(
      () => {
        done();
        if (!mine()) {
          store.release(id);
          return;
        }
        show(id);
        scrollEnd();
        // 既読にできなくても、読むのには困らない
        if (store.item(id)?.unread) store.call("mark_read", { item_id: id }).catch(() => {});
        // 中身を取りに行くあいだに判断待ちになっていたら、ここで替える
        onSettled();
      },
      (error: unknown) => {
        done();
        if (mine()) failed(store.item(id)?.title ?? "")(error);
      }
    );
  }
  function show(id: string): void {
    if (cur !== id) leave();
    view = "thread";
    cur = id;
    // 続けて頼むときのモデルは、そのスレッドを動かしているもの
    const choice = thread()?.run?.choice;
    if (choice) picker.restore(choice);
    rec?.cancel();
    talk?.cancel();
    menu = null;
    dockOpen = false;
    entering = true;
    root.hidden = false;
    render();
  }
  function exit(from = view, id = cur): void {
    const tab = tabOf(id);
    newTurn();
    menu = null;
    rec?.cancel();
    // 隠れた欄にカーソルが残っていると、すぐ次に押したキーがそこへ入る
    if (root.contains(document.activeElement)) blurActive();
    root.hidden = true;
    leave();
    onExit(from, id, tab);
  }

  // ---------- 操作 ----------
  // 画面はそのまま。返信すれば、また続けられる
  function finish(): void {
    const x = T().item;
    void once(`item:${x.id}`, () => store.call("mark_done", { item_id: x.id })).then((out) => {
      if (!out) return;
      const undo_id = out.undo?.id ?? "";
      const shown = toast(x.title, out.item.ai_line ?? "", {
        button: '<button type="button" data-iundo><kbd>Z</kbd>Undo</button>',
        line: true,
        undo: () =>
          void once(`undo:${undo_id}`, () => store.call("undo", { undo_id })).then(
            (back) => back && shown.close(),
            undoFailed(x.title)
          )
      });
    }, failed(x.title));
  }
  function halt(): void {
    const x = T().item;
    void once(`run:${x.id}`, () =>
      store.call(x.work_state === "stopped" ? "resume_run" : "stop_run", { item_id: x.id })
    ).catch(failed(x.title, { engine: itemSource(x).engine }));
  }
  root.addEventListener("click", (e) => {
    const t = targetOf(e);
    if (!t) return;
    if (t.closest(".itm-plan")) return toggleBody(t);
    if (past.click(t)) return;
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
      repDraft = freshRepeat(set.repeat);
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
      repDraft.date = DATES.find((d) => String(d) === rdt.dataset.ntrepdt) ?? repDraft.date;
      repPage = null;
      return render();
    }
    const rev = t.closest<HTMLElement>("[data-ntrepe]");
    if (rev) {
      repDraft.every = EVERY.find((n) => String(n) === rev.dataset.ntrepe) ?? repDraft.every;
      repPage = null;
      return render();
    }
    const rf = t.closest<HTMLElement>("[data-ntrepf]");
    if (rf) {
      repDraft.kind =
        oneOf(
          REPEAT.map(([k]) => k),
          rf.dataset.ntrepf
        ) ?? repDraft.kind;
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
      repDraft = freshRepeat(set.repeat);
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
    if (t.closest("[data-new-project]")) {
      menu = null;
      render();
      const target = cur;
      return pickProject((id) => {
        if (!isOpen() || cur !== target || (view === "thread" && !thread())) return;
        if (view === "thread") {
          (field() ?? root.querySelector<HTMLElement>('[data-ntmenu="proj"]'))?.focus({
            preventScroll: true
          });
          if (id) moveTo(T(), id);
          return;
        }
        if (id) setOpt("proj", id);
        render(true);
      });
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
      setBox({ text: s });
      Object.assign(set, { proj: k, folder: null });
      return render(true);
    }
    if (t.closest("[data-ak-send]")) return void send();
    if (t.closest("[data-ak-mic]")) {
      if (rec) return rec.stop();
      menu = null;
      rec = dictate({ place: "thread", item_id: cur }, field, (reason) => {
        rec = null;
        popin = reason === "done";
        if (popin) render(true);
        else quiet();
      });
      // カーソルは欄に置く。打ちはじめたら、聞き取ったところまでを残してやめる
      return render(true);
    }
    if (t.closest("[data-ak-attach]")) {
      menu = menu === "tray" ? null : "tray";
      return render();
    }
    if (t.closest("[data-ak-addfile]")) {
      menu = null;
      render();
      return need(root, "[data-ntfile]").click();
    }
    const ur = t.closest<HTMLElement>("[data-ntunref]");
    if (ur) {
      setBox({ refs: box().refs.filter((_, i) => i !== Number(ur.dataset.ntunref)) });
      return render(true);
    }
    if (t.closest("[data-nt-cancel-resume]")) {
      const x = T().item;
      void once(`run:${x.id}`, () => store.call("resume_run", { item_id: x.id, resume_at: null })).catch(
        failed(x.title)
      );
      return;
    }
    if (t.closest("[data-nt-cancel-merge]")) {
      const x = T().item;
      void once(`run:${x.id}`, () => store.call("cancel_auto_merge", { item_id: x.id })).catch(
        failed(x.title)
      );
      return;
    }
    if (t.closest("[data-nthalt]")) return halt();
    if (t.closest("[data-mic]")) return startVoice(true);
    if (t.closest("[data-vsend]")) return talk?.stop();
    if (t.closest("[data-vcancel]")) return talk?.cancel();
    if (t.closest("[data-vedit]")) return talk?.edit();
    if (t.closest("[data-ntask]")) return toggleAsk();
    if (t.closest("[data-ntchg]")) return openDiff();
    const at = pressedFile(t);
    if (at) return openFile(at);
    if (t.closest("[data-ntdone], [data-done]")) return finish();
    if (t.closest("[data-ntdock]")) {
      dockOpen = true;
      dockFresh = true;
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
    setBox({ text: t.value });
    fit(t);
    syncSend();
  });
  // 描き直さずに、送るの場所と例を、書いてある文に合わせる
  function syncSend(): void {
    if (!field()) return;
    const { text, refs } = box();
    const s = root.querySelector<HTMLButtonElement>("[data-ak-send], .ak-tool [data-nthalt]");
    const halt = view === "thread" && !text.trim() && !refs.length ? haltHtml(T(), "ak-send") : "";
    if (s && (halt || s.matches("[data-nthalt]"))) s.outerHTML = halt || sendHtml(true);
    else if (s) s.disabled = !text.trim() && !refs.length;
    root.querySelector(".nt-sugg")?.classList.toggle("is-hidden", !!text.trim());
  }

  root.addEventListener("change", (e) => {
    const t = inputAt(e, "[data-ntfile]");
    if (!t) return;
    void addFiles(t.files);
  });
  root.addEventListener("paste", (e) => {
    if (!hits(e, "[data-ntin]")) return;
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void addFiles(files);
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
    void addFiles(e.dataTransfer?.files);
  });
  bindMotionCleanup(root);
  document.addEventListener("keyup", (e) => {
    if (e.key !== " ") return;
    if (talk && !talk.click) talk.stop();
    else if (ask.isHolding) ask.stopRec(true);
    else return;
    e.preventDefault();
  });

  // ---------- キー ----------
  onKeys("menu", (e) => {
    if (!isOpen()) return;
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
    if (e.key !== "Escape") return;
    e.preventDefault();
    if (more.close() || ask.closeMenu() || diff.closeMenu()) return;
    if (hits(e, "[data-ak-mq]")) {
      menu = null;
      render(true);
    } else if (menu && repStep) {
      repStep = false;
      shownMenu = null;
      render();
    } else if (menu) {
      menu = null;
      render(view === "new" || hits(e, "[data-ntin]"));
    }
  });
  onKeys("screen", (e) => {
    if (!isOpen()) return;
    if (hits(e, "[data-ntin]")) {
      if (isSendKey(e)) {
        e.preventDefault();
        void send();
        return;
      }
      if (e.key !== "Escape") return;
    } else if (hits(e, "input, textarea, [contenteditable='true']")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // 差分だけを出しているあいだは、後ろのスレッドのキーは効かない
    if (diff.isFull) {
      if (e.key === "Escape") diff.back();
      return;
    }
    if (e.key === " " && view === "thread" && !rec && !isPerson(T().item)) {
      e.preventDefault();
      if (e.repeat) return;
      // 離したことが届かないまま録音が残っていたら、送らずにやめる
      if (talk && !talk.click) talk.cancel();
      else if (ask.isHolding) ask.stopRec();
      else startVoice(false);
      return;
    }
    if (talk) {
      if (e.key === "Escape") talk.cancel();
      else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        eatKey(e.key);
        talk.edit();
      }
      return;
    }
    // 相談に話しているあいだは、画面のキーは効かない。Esc は聞き取りだけをやめる
    if (ask.isRecording) {
      if (e.key === "Escape") ask.stopRec();
      return;
    }
    // Esc は内側から順に閉じる：（メニュー →）聞き取り → 相談か差分 → 返事の欄 → Inbox へ戻る
    if (e.key === "Escape") {
      e.preventDefault();
      if (rec) {
        rec.cancel();
        render(true);
      } else if (ask.isOpen && !hits(e, "[data-ntin]")) {
        ask.close();
      } else if (diff.isOpen && !hits(e, "[data-ntin]")) {
        diff.back();
      } else if (dockOpen) {
        dockOpen = false;
        dockFresh = true;
        render();
      } else exit();
      return;
    }
    if (view === "thread" && !isPerson(T().item) && !dockOpen && (e.key === "r" || e.key === "R")) {
      e.preventDefault();
      dockOpen = true;
      dockFresh = true;
      render(true);
    }
    // ボタンが出ているときだけ
    if (e.key.toLowerCase() === "s" && root.querySelector("[data-nthalt]")) {
      e.preventDefault();
      halt();
    }
    if (e.key === "a" && view === "thread" && !isPerson(T().item)) {
      e.preventDefault();
      toggleAsk();
    }
    if (e.key === "e" && root.querySelector("[data-ntdone]")) {
      e.preventDefault();
      finish();
    }
  });

  return {
    open,
    openThread,
    update,
    exit: () => exit(),
    isOpen,
    focus: () => root.querySelector<HTMLElement>("[data-ntin]")?.focus(),
    view: () => view,
    current: () => (isOpen() && view === "thread" ? cur : null),
    isSending: () => sending,
    sawWork: () => worked,
    answered,
    handOver,
    refresh: syncScene
  };
}
