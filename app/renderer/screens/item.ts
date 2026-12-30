// S02 案件：1件を開いて判断する画面
// - 下の真ん中：選択肢が2つ以上なら、選択肢の行とボタンがひと続きの形（1〜3・↑↓で選ぶ、↵ で決める）。
//   1つなら、おすすめの操作（↵）だけ。どちらも マイク・返答（R）と、乗せると 相談（A）・完了（E）・非表示（X）
//   ボタンの名前とキーは、乗せたときの小さな吹き出しで出す。キーの一覧は ? で出す
// - 相談：右のサイドチャット（中身は ask.ts）。相談役が答える。バトンは渡さない（案件は判断待ちのまま）
// - 返答：下の入力欄。送るとバトンを渡して、次の案件へ移る
// - 音声：スペースを押している間だけ録音。閉じていれば返答へ。相談が開いていれば、聞き取った文を相談の入力欄に入れる
// - 成果物：本文の中の成果物を押すと、右に分けて開く。開いたまま相談すると3列（問い｜成果物｜相談）
//   選択肢の絵は、押すと大きく見られる（← → で見比べる）
//   ウィンドウが狭いときは、成果物と相談をタブで切り替える
// - 幅：本文｜成果物のあいだと、相談の左はしは、引っぱって幅を変えられる（左サイドバーと同じ）
//   本文を細くしすぎると全画面に、成果物を細くしすぎると閉じる。相談を細くしすぎると閉じる
//   閉じたあとも、そのまま反対へ引けば戻る。右はしのつまみを左へ引くと相談が開く。ダブルクリックで元の幅
// - 案件の中身も、決めたことも裏が持つ。ここが持つのは、開いているもの・選んでいるもの・書きかけだけ
import { beside } from "../shell/folder-path";
import { eventLabel, eventNotice } from "./calendar";
import { follow, locate } from "./page-pins";
import type { Artifact } from "@shared/model/artifact";
import type { ItemDetail, ItemSummary, ModelChoice, Option, Pin } from "@shared/model/item";
import type { Priority } from "@shared/codes";
import type { OpOutput } from "@shared/ops";
import { appendSpeech, dictate, listen, voiceNotice, type Dictation, type Recording } from "../shell/voice";
import { once, store } from "../store";
import { itemSource, sourceMark } from "../shell/item-source";
import { initAsk, type AskPanel } from "./ask";
import { ASK_COL, DOC_BESIDE_ASK, readAskWidth, writeAskWidth } from "../shell/ask-col";
import { bindSash, readWidth, writeWidth } from "../shell/sash";
import { captureSegs, playSegs } from "../shell/seg";
import { moveHold, moveTo } from "../shell/move";
import type { PickProject } from "../shell/project-add";
import { projMark } from "../shell/project-mark";
import { ACT, actBtn } from "../shell/item-acts";
import { hideTip } from "../shell/tip";
import { isSendKey } from "../shell/prefs";
import { PRI_NAME, PRI_ORDER, priBars, priMenu, projMenu, tellLearned } from "../shell/pri-menu";
import { createModelPicker, DEFAULT_EFFORT, engineName, keepInside } from "../shell/agent-ui";
import { attachTo } from "../shell/attach";
import { draftBox, draftOf, setDraft } from "../shell/drafts";
import { edits } from "../shell/edits";
import {
  blurActive,
  esc,
  fieldAt,
  hits,
  inputAt,
  keysOf,
  must,
  near,
  need,
  oneOf,
  targetOf
} from "../shell/dom";
import { failed, undoFailed, type Aim } from "../shell/failure";
import { covered, FIELD, onKeys } from "../shell/front";
import { fillField, keepFocus, paint, repaint, typed, whenTyped } from "../shell/paint";
import { exchangesHtml, initPast, LATEST } from "../shell/past";
import { onePress } from "../shell/press";
import { isReading, press, type Box, type Press, type Written } from "../shell/send";
import { toast as notify, TOAST_MS } from "../shell/toast";
import { tries } from "../shell/tries";
import { here, newTurn } from "../shell/turn";
import { askWhy, closeWhy } from "../shell/why";
import {
  composerHtml as composer,
  trayHtml as tray,
  fitInput,
  toAttachments,
  toComments,
  type ArtRef,
  type CommentRef,
  type PinRef,
  type Ref
} from "../shell/composer";
import { SEND_LEVELS, sendChip, sendMenu } from "../shell/sending";
import {
  artName,
  artState,
  current,
  DEVICE,
  pageNames,
  isKind,
  paneCanvas,
  past as pastOf,
  pastMarks,
  askedHtml,
  shotHtml,
  triggerHtml,
  turnHtml,
  toggleBody,
  type ArtContext,
  type Device,
  type Of,
  type OpenKind
} from "./item-view";
import { hasLine, lineAt, lineKey } from "./diff-lines";

// 列の幅（px）。CLOSE_DRAG：最小幅からさらにこれだけ引くと、その列を閉じる（左サイドバーと同じ）
const COLS = {
  DOC: { DEFAULT: 380, MIN: 320, MAX: 680 },
  PANE_MIN: 400,
  ASK: ASK_COL,
  CLOSE_DRAG: 110,
  STEP: 10
};
// 並べきれないときの決まり（fit）：本文＋成果物が入らない → 成果物を全画面に。成果物＋相談が入らない → タブで切り替え。
// 本文＋相談が入らない → 相談を本文の上に重ねる。ドラッグで広げた幅も、狭くなったら入る幅まで縮める
const SASH_W = 8;
const KEY_DOC = "octree.item-doc-width.v1";

const ICON = {
  ask: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.8"/><path d="M6.4 6.4a1.7 1.7 0 1 1 2.4 1.6c-.5.2-.8.6-.8 1.1v.3"/><circle cx="8" cy="11.3" r=".5" fill="currentColor"/></svg>',
  mic: '<svg viewBox="0 0 16 16"><rect x="6" y="2.5" width="4" height="7" rx="2"/><path d="M3.8 8a4.2 4.2 0 0 0 8.4 0M8 12.2V14"/></svg>',
  close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  send: '<svg viewBox="0 0 16 16"><path d="M8 13V3M4 7l4-4 4 4"/></svg>',
  chev: '<svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg>',
  person:
    '<svg viewBox="0 0 16 16"><circle cx="8" cy="5.5" r="2.5"/><path d="M3 13.5c.6-2.4 2.6-3.8 5-3.8s4.4 1.4 5 3.8"/></svg>',
  split:
    '<svg viewBox="0 0 16 16"><rect x="2.5" y="3" width="11" height="10" rx="2"/><path d="M8 3v10"/></svg>',
  full: '<svg viewBox="0 0 16 16"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9"/></svg>',
  exitFull:
    '<svg viewBox="0 0 16 16"><path d="M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5 14 2M6.5 9.5 2 14"/></svg>',
  desk: '<svg viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="8" rx="1.5"/><path d="M6 13.5h4"/></svg>',
  tablet: '<svg viewBox="0 0 16 16"><rect x="3.5" y="2" width="9" height="12" rx="1.5"/></svg>',
  phone: '<svg viewBox="0 0 16 16"><rect x="5" y="2" width="6" height="12" rx="1.5"/></svg>',
  pointer: '<svg viewBox="0 0 16 16"><path d="M4 2.5l8 5-3.5 1L7 12Z"/></svg>',
  unread:
    '<svg class="ak-ic" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>',
  out: '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M9.5 2.5h4v4M13.5 2.5 8 8M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3"/></svg>',
  chevR: '<svg class="ak-ic chev-r" viewBox="0 0 16 16"><path d="M6 3.5 10.5 8 6 12.5"/></svg>',
  hideMi:
    '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z"/><circle cx="8" cy="8" r="1.8"/><path d="M3 13 13 3"/></svg>'
};
const wave = (): string =>
  `<span class="itm-wave">${Array.from({ length: 10 }, (_, i) => `<i style="animation-delay:${i * 70}ms"></i>`).join("")}</span>`;
// 録音中の帯。人宛てと Edit（R）は返信の欄に入れる
const vside = (attr: string, name: string, key: string, d: string): string =>
  `<button type="button" class="voice-side" ${attr} aria-label="${name}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg><span>${name}</span> <kbd>${key}</kbd></button>`;
const voiceBar = (click: boolean, send: boolean): string =>
  `<div class="voice-bar">${vside("data-vcancel", "Cancel", "esc", "M4 4l8 8M12 4l-8 8")}<button type="button" class="voice-rec" data-vsend>${wave()}<span class="lb">${send ? (click ? "Click to send" : "Release to send") : click ? "Click to insert" : "Release to insert"}</span><span class="voice-time" data-vtime>0:00</span></button>${vside("data-vedit", "Edit", "R", "M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-2.7.7.7-2.7Z")}</div>`;

// 選べるもの。needsReply：決めずに返信の欄を開く（「自分で書く」など）
interface Choice {
  label: string;
  // エージェントが書いた名前。画面の言葉ではないので、訳さない
  own: boolean;
  recommended: boolean;
  needsReply: boolean;
  // 下書きを送るもの
  sends: boolean;
  // 開いた欄でエージェントに頼むか、元の Issue にコメントする
  opens: "ask" | "comment" | null;
  id: string | null;
}
// 上の帯に出すこと。show だけなら、案件の帯に切り替える
export type ItemChrome =
  | { show: true }
  | {
      show?: undefined;
      title: string;
      pos: number;
      total: number;
      canPrev: boolean;
      canNext: boolean;
      // まだ判断待ちか（よそで片づいたら、もう Mark done は押せない）
      waits: boolean;
    };
export interface ItemOptions {
  pickProject: PickProject;
  root: HTMLElement;
  moreBtn: HTMLElement;
  // was：まだ判断待ちなら、いまの案件と並び
  onExit: (was: { id: string; ids: string[] } | null) => void;
  // 取り消した案件へ戻る。ほかの画面を見ていたら、それを閉じてから open する
  onReopen: (id: string, ids: string[]) => void;
  onChrome: (o: ItemChrome) => void;
}
// late：待っているあいだに、ほかを頼まれたか、もう出すものではなくなった
export type Shown = "shown" | "late" | "failed";
// スレッドの画面から引き継ぐもの。書きかけは、もう案件の欄に移してある
export interface Taken {
  // 書いている途中だった欄と、選んでいた範囲。書いていなければ null
  writing: { in: "reply" | "ask"; from: number; to: number } | null;
  // 相談のパネルを開いていた
  asking: boolean;
  // 返信に選んでいたモデル
  choice: ModelChoice;
}
export interface ItemScreen {
  open: (id: string, ids: string[]) => void;
  // スレッドの画面から引き継いで開く。take は出す直前に1回だけ呼ぶ（それまでは前の画面のまま書ける）
  // fits：出す直前に、まだ引き継いでよいか
  takeOver: (id: string, ids: string[], take: () => Taken, fits: () => boolean) => Promise<Shown>;
  exit: () => void;
  go: (delta: number) => void;
  isOpen: () => boolean;
  done: () => void;
  current: () => string | null;
  // 裏からできごとが届いたとき。変わったところだけを直す
  update: () => void;
}
export function initItem({
  pickProject,
  root,
  moreBtn,
  onExit,
  onReopen,
  onChrome
}: ItemOptions): ItemScreen {
  // 前後に動く並び（開いたときの一覧の順）
  let list: string[] = [];
  // 出したい案件と、もう出している案件。中身を取りに行っているあいだは、ちがう
  let wanted: string | null = null;
  let renderedId: string | null = null;
  let mode: "pill" | "reply" | "voice" = "pill";
  let askOpen = false;
  // 裏に頼んでいるところの案件。答えが来るまで、同じ案件をもう一度は決めない
  let acting: string | null = null;
  // 録音中。話しはじめたときの案件のもの。click：ボタンで始めた（Space を押している間ではない）
  let rec: {
    id: string;
    click: boolean;
    timer: number;
    session: Recording;
    edit: boolean;
    stopping: boolean;
    heard: string;
  } | null = null;
  // 右のパネル（成果物）
  let paneIdx: number | null = null;
  let paneArts: Of<OpenKind>[] = [];
  let full = false;
  let commenting = false;
  let device: Device = "desk";
  let paneTab: "art" | "ask" = "art"; // 狭いときだけ使う：art | ask
  let page = 0; // 試作品のページ
  let pageMenu = false;
  let zoomIdx: number | null = null; // 大きく見ている選択肢の絵
  const chosen: Record<string, number> = {}; // 案件ごとに、いま選んでいる選択肢（はじめはおすすめ＝0）
  // 案件ごとの、書いている途中のコメントの欄（行 → 文）。追加したら、返信の書きかけに移す
  const writing = new Map<string, Map<string, string>>();
  let putBackTo: string | null = null; // 取り消して、返信の書きかけを戻した案件。次に出したら欄を開く

  root.innerHTML = `
    <div class="itm-left">
      <div class="itm-scroll"><div class="pst-frame"><div class="itm-doc"></div><div class="pst-box"></div></div></div>
      <div class="itm-fade"></div>
      <div class="itm-dock"></div>
      ${LATEST}
      <div class="itm-zoom" hidden></div>
    </div>
    <button type="button" class="itm-sash" data-sash="doc" role="separator" aria-orientation="vertical" aria-label="Item width"></button>
    <section class="itm-pane" aria-label="Artifact"></section>
    <button type="button" class="itm-sash" data-sash="ask" role="separator" aria-orientation="vertical" aria-label="Ask width"></button>
    <aside class="itm-ask" aria-label="Ask"></aside>`;
  const docEl = need(root, ".itm-doc");
  const scrollEl = need(root, ".itm-scroll");
  const sideEl = need(root, ".pst-box");
  const dockEl = need(root, ".itm-dock");
  const zoomEl = need(root, ".itm-zoom");
  const paneEl = need(root, ".itm-pane");
  const askEl = need(root, ".itm-ask");
  const leftEl = need(root, ".itm-left");
  const past = initPast({ root: leftEl, scroll: () => scrollEl, redraw: () => redrawDoc() });
  const sashDoc = need(root, '[data-sash="doc"]');
  const sashAsk = need(root, '[data-sash="ask"]');

  // いま出している案件。次の中身を待っているあいだは、何も決めさせないように undefined
  const item = (): ItemSummary | undefined =>
    renderedId !== null && wanted === renderedId && store.detail(renderedId)
      ? store.item(renderedId)
      : undefined;
  // まだ決められるか。開いているあいだに、よそで片づくことがある
  const waits = (x: ItemSummary | undefined): boolean => x?.state === "needs_decision";
  // いま前後に動ける並び。片づいたものは飛ばす（見ている案件だけは、移るまで残す）
  const order = (): string[] => list.filter((id) => id === wanted || waits(store.item(id)));
  const detail = (x: ItemSummary): ItemDetail => must(store.detail(x.id), "item detail");
  const choices = (x: ItemSummary): [Choice, ...Choice[]] => {
    const options = detail(x).proposal?.options ?? [];
    const [first, ...more] = options
      .filter((o) => o.recovery?.kind !== "folder" || x.project_id === o.recovery.project)
      .map((o): Choice => ({
        id: o.id,
        label: o.event
          ? eventLabel(o.event, options)
          : opens(o) === "ask"
            ? `Give it to ${engineName(store.data.settings.default_model.engine)}`
            : o.label,
        own: !o.event && o.label === o.result_text,
        opens: opens(o),
        recommended: o.recommended,
        needsReply: o.next_state === "needs_decision" || !o.result_text,
        sends: o.next_kind === "send_reply"
      }));
    // 提案のない案件は、見たことにするだけ
    return first
      ? [first, ...more]
      : [
          {
            id: null,
            label: "Got it",
            own: false,
            recommended: true,
            needsReply: false,
            sends: false,
            opens: null
          }
        ];
  };
  // 欄を開いてから決めるもの。ask はエージェントに頼む、comment は元の Issue にコメントする
  function opens(o: Option): Choice["opens"] {
    if (o.next_state !== "needs_decision") return null;
    return o.next_kind === "continue_work" ? "ask" : o.next_kind === "comment" ? "comment" : null;
  }
  const agentName = (x: ItemSummary): string => engineName(itemSource(x).engine ?? "claude_code");
  const replyTo = (x: ItemSummary): string => x.app?.name || detail(x).draft?.to || x.sender || agentName(x);
  const replyKey = (x: { id: string }): string => `reply:${x.id}`;
  // 見えている欄（返信、下書き）は、いま出している案件のもの。次の案件を待っているあいだも変わらない
  const shownItem = (): { id: string } | null => (renderedId === null ? null : { id: renderedId });
  const isOpen = (): boolean => !root.hidden;
  // いまの幅で、どう並べるか（fit で決める）
  let forceFull = false; // 本文と成果物が並ばないので、成果物を全画面にしている
  let tabbed = false; // 成果物と相談をタブで切り替えている
  let overlayAsk = false; // 相談を本文の上に重ねている
  const isFull = (): boolean => paneIdx !== null && (full || forceFull);
  // 全画面のときは、決める操作を成果物のパネルの右下に出す
  const dock = (): HTMLElement => (isFull() && paneEl.querySelector<HTMLElement>(".pane-dock")) || dockEl;
  const openArt = (): Of<OpenKind> | undefined => (paneIdx === null ? undefined : paneArts[paneIdx]);
  // ピン（成果物に立てた印）
  // - page：付けたページ（試作品の入力・確認・完了）。ほかのページでは出さない
  // - path・fx・fy：押した部品と、その中の位置。端末の切り替えで大きさが変わっても、同じところを指す
  // - 番号は裏が付ける。送る前のピンは、消したら詰める。送ったピンは会話の「Pin 3」とずれないように、そのまま残す
  const pinsOf = (a: Artifact): Pin[] => {
    const x = item();
    return x ? detail(x).pins.filter((p) => p.artifact_id === a.id) : [];
  };
  const pinPage = (a: Artifact): number => (isKind(a, "prototype") ? page : 0);
  const pinLabel = (a: Artifact, pg: number): string =>
    isKind(a, "prototype") ? `${artName(a)} · ${pageNames(a)[pg] ?? ""}` : artName(a);
  const refLabel = (kind: "pin" | "artifact", id: string): string | undefined => {
    const x = item();
    if (!x) return undefined;
    const p = kind === "pin" ? detail(x).pins.find((q) => q.id === id) : undefined;
    const a = detail(x).artifacts.find((b) => b.id === (p?.artifact_id ?? id));
    return a && (p ? pinLabel(a, p.page) : artName(a));
  };
  // 書きかけにつけたピンのうち、もうないものを外し、番号を今のものに合わせる
  const freshRefs = (refs: Ref[]): Ref[] => {
    const x = item();
    if (!x) return refs;
    const { pins, artifacts } = detail(x);
    return refs.flatMap((r): Ref[] => {
      if (r.kind === "pin") {
        const p = pins.find((q) => q.id === r.id);
        return p ? [{ ...r, n: p.n }] : [];
      }
      // もう差分に出ていない行へのコメントは、裏が受けない
      if (r.kind === "comment") return diffOf(r) ? [r] : [];
      return r.kind !== "artifact" || artifacts.some((a) => a.id === r.id) ? [r] : [];
    });
  };
  // コメントを書いた差分。もうその行が出ていなければ undefined
  const diffOf = (c: CommentRef): Of<"code_change"> | undefined => {
    const x = item(),
      a = x && detail(x).artifacts.find((b) => b.id === c.artifact_id);
    return a && isKind(a, "code_change") && hasLine(a.content.files, c) ? a : undefined;
  };
  const selIdx = (x: ItemSummary): number => chosen[x.id] ?? 0;

  function fit(): boolean {
    const W = root.clientWidth;
    if (!W) return false;
    const pane = paneIdx !== null;
    const ff = pane && W < COLS.DOC.MIN + COLS.PANE_MIN + SASH_W;
    const tb =
      pane &&
      askOpen &&
      (full || ff
        ? W < COLS.PANE_MIN + COLS.ASK.MIN + SASH_W
        : W < COLS.DOC.MIN + COLS.PANE_MIN + COLS.ASK.MIN + SASH_W * 2);
    const ov = !pane && askOpen && W < DOC_BESIDE_ASK + COLS.ASK.MIN + SASH_W;
    const changed = ff !== forceFull || tb !== tabbed || ov !== overlayAsk;
    forceFull = ff;
    tabbed = tb;
    overlayAsk = ov;
    return changed;
  }
  // ウィンドウの幅が変わったら、並べ方と、広げた幅を見直す
  new ResizeObserver(() => {
    if (!isOpen()) return;
    const changed = fit();
    const d0 = docW,
      a0 = askW;
    docW = clamp(docW, COLS.DOC.MIN, maxDoc());
    if (askOpen && !tabbed && !overlayAsk) askW = clamp(askW, COLS.ASK.MIN, maxAsk());
    if (d0 !== docW || a0 !== askW) applyCols();
    if (!changed) return;
    if (tabbed && paneTab !== "ask" && paneTab !== "art") paneTab = "art";
    layout();
    renderPane();
    renderDock();
    if (askOpen) renderAsk();
    playSegs(root);
  }).observe(root);

  // 参照に選べるもの（ピン・成果物）。相談と返信の ＋ で同じものを使う
  const refOptions = (): (PinRef | ArtRef)[] => {
    const a = openArt();
    return [
      ...(a ? pinsOf(a) : []).map((p): PinRef => ({
        kind: "pin",
        id: p.id,
        n: p.n,
        label: a ? pinLabel(a, p.page) : ""
      })),
      ...paneArts.map((p): ArtRef => ({ kind: "artifact", id: p.id, label: artName(p) }))
    ];
  };
  // チップを押したら、そのピンの成果物とページを開いて光らせる
  const flashPin = (id: string): void => {
    const x = item(),
      p = x && detail(x).pins.find((q) => q.id === id);
    const idx = paneArts.findIndex((a) => a.id === p?.artifact_id);
    const art = paneArts[idx];
    if (!p || !art) return;
    if (paneIdx !== idx) openPane(idx);
    if (isKind(art, "prototype") && page !== p.page) {
      page = p.page;
      renderPane();
    }
    showArt();
    const pin = paneEl.querySelector<HTMLElement>(`.pane-pin[data-pin="${CSS.escape(id)}"]`);
    if (pin) flash(pin);
  };
  const flash = (el: HTMLElement): void => {
    el.classList.remove("is-flash");
    void el.offsetWidth;
    el.classList.add("is-flash");
  };
  // タブで切り替えている幅で相談を見ていたら、成果物に移す
  const showArt = (): void => {
    if (!tabbed || paneTab === "art") return;
    paneTab = "art";
    layout();
    renderPane();
    renderAsk();
  };
  // コメントのチップを押したら、その行を見せて光らせる
  const flashLine = (r: Ref | undefined): void => {
    const art = r?.kind === "comment" ? diffOf(r) : undefined;
    if (r?.kind !== "comment" || !art) return;
    const idx = paneArts.findIndex((a) => a.id === art.id);
    if (paneIdx !== idx) openPane(idx);
    showArt();
    artState(art.id).folded.delete(art.content.files.findIndex((f) => f.path === r.path));
    renderPane(true);
    const row = paneEl.querySelector<HTMLElement>(`.dif-ln[data-line="${CSS.escape(lineKey(r))}"]`);
    row?.scrollIntoView({ block: "center" });
    if (row) flash(row);
  };

  // 右の相談パネル。ピンや成果物を参照に選べるようにする
  const askPanel: AskPanel = initAsk({
    el: askEl,
    item,
    headExtra: () => (paneIdx !== null ? tabsHtml() : ""),
    refOptions,
    refLabel,
    freshRefs,
    isShown: () => isOpen() && askOpen && !(tabbed && paneTab !== "ask"),
    onClose: () => closeAsk(),
    onPromote: (text, toDraft) => promote(text, toDraft),
    onFlashPin: flashPin,
    // 送る前のチップを消したら、そのピンも消す
    onUnref: (r) => {
      const x = item(),
        p = x && r.kind === "pin" ? detail(x).pins.find((q) => q.id === r.id) : undefined;
      if (!x || !p || p.sent) return;
      store
        .call("remove_pin", { pin_id: p.id })
        .then(() => store.load(x.id).catch(() => undefined))
        .then(() => {
          if (item()?.id !== x.id) return;
          placePins();
          askPanel.update();
        }, failed(x.title));
    }
  });

  // ---------- 列の幅（引っぱる・自動で閉じる） ----------
  let docW = readWidth(KEY_DOC, COLS.DOC);
  let askW = readAskWidth();
  let animTimer = 0;
  const widthOf = (el: Element): number => el.getBoundingClientRect().width;
  const clamp = (v: number, lo: number, hi: number): number =>
    Math.round(Math.min(Math.max(lo, hi), Math.max(lo, v)));
  const askShown = (): boolean => askOpen && !tabbed && !overlayAsk;
  // 本文がとれる最大：成果物の最小幅と、出ている相談の幅を残す
  const maxDoc = (): number =>
    Math.min(COLS.DOC.MAX, root.clientWidth - COLS.PANE_MIN - (askShown() ? widthOf(askEl) : 0));
  // 相談がとれる最大：本文（と成果物）の最小幅を残す
  const maxAsk = (): number => {
    const rest =
      paneIdx === null ? DOC_BESIDE_ASK : isFull() ? COLS.PANE_MIN : widthOf(leftEl) + COLS.PANE_MIN;
    return Math.min(COLS.ASK.MAX, root.clientWidth - rest);
  };

  function applyCols(): void {
    root.style.setProperty("--doc-w", `${docW}px`);
    root.style.setProperty("--ask-w", `${askW}px`);
    sashDoc.setAttribute("aria-valuenow", String(docW));
    sashAsk.setAttribute("aria-valuenow", String(askW));
  }
  function saveCols(): void {
    writeWidth(KEY_DOC, docW);
    writeAskWidth(askW);
  }
  function smooth(): void {
    root.classList.add("is-animating");
    clearTimeout(animTimer);
    animTimer = window.setTimeout(() => root.classList.remove("is-animating"), 240);
  }
  function sashLabels(): void {
    const docEdge = isFull();
    sashDoc.setAttribute("aria-label", docEdge ? "Show the item" : "Item width");
    sashAsk.setAttribute("aria-label", askOpen ? "Ask width" : "Open Ask");
  }

  // 本文｜成果物のあいだ。左へ引きすぎると本文をたたむ（全画面）、右へ引きすぎると成果物を閉じる
  bindSash(sashDoc, {
    onStart: (): { mode: "full" | "split" | "nopane"; w0: number; idx: number; page: number } => ({
      mode: isFull() ? "full" : "split",
      w0: isFull() ? COLS.DOC.MIN : widthOf(leftEl),
      idx: paneIdx ?? 0,
      page
    }),
    onMove: (x, d) => {
      const dx = x - d.startX;
      if (d.mode === "full") {
        if (dx < COLS.CLOSE_DRAG) return;
        Object.assign(d, { mode: "split", startX: x, w0: COLS.DOC.MIN });
        docW = COLS.DOC.MIN;
        applyCols();
        toggleFull();
        return;
      }
      if (d.mode === "nopane") {
        if (-dx < COLS.CLOSE_DRAG) return;
        openPane(d.idx);
        page = d.page;
        renderPane();
        docW = clamp(maxDoc(), COLS.DOC.MIN, COLS.DOC.MAX);
        Object.assign(d, { mode: "split", startX: x, w0: docW });
        applyCols();
        return;
      }
      const next = d.w0 + dx;
      if (next < COLS.DOC.MIN - COLS.CLOSE_DRAG) {
        Object.assign(d, { mode: "full", startX: x });
        toggleFull();
        return;
      }
      if (next > maxDoc() + COLS.CLOSE_DRAG) {
        Object.assign(d, { mode: "nopane", startX: x });
        closePane();
        return;
      }
      docW = clamp(next, COLS.DOC.MIN, maxDoc());
      applyCols();
    },
    onEnd: saveCols,
    onReset: () => {
      if (isFull()) return;
      docW = COLS.DOC.DEFAULT;
      smooth();
      applyCols();
      saveCols();
    },
    onKey: (e) => {
      if (forceFull) return false;
      if (full) {
        if (e.key !== "Enter" && e.key !== "ArrowRight") return false;
        docW = COLS.DOC.MIN;
        applyCols();
        toggleFull();
        return true;
      }
      if (e.key === "ArrowLeft") {
        if (docW - COLS.STEP < COLS.DOC.MIN) toggleFull();
        else docW -= COLS.STEP;
      } else if (e.key === "ArrowRight") {
        if (docW + COLS.STEP > maxDoc()) closePane();
        else docW += COLS.STEP;
      } else if (e.key === "Home") docW = COLS.DOC.MIN;
      else if (e.key === "End") docW = clamp(maxDoc(), COLS.DOC.MIN, COLS.DOC.MAX);
      else return false;
      applyCols();
      saveCols();
      return true;
    }
  });

  // 相談の左はし。右へ引きすぎると相談を閉じる。閉じているときは右はしのつまみになり、左へ引くと開く
  bindSash(sashAsk, {
    onStart: (): { mode: "open" | "closed"; w0: number } => ({
      mode: askOpen ? "open" : "closed",
      w0: askOpen ? widthOf(askEl) : COLS.ASK.MIN
    }),
    onMove: (x, d) => {
      const dx = x - d.startX;
      if (d.mode === "closed") {
        if (-dx < COLS.CLOSE_DRAG) return;
        Object.assign(d, { mode: "open", startX: x, w0: COLS.ASK.MIN });
        openAsk();
        askW = COLS.ASK.MIN;
        applyCols();
        return;
      }
      const next = d.w0 - dx;
      if (next < COLS.ASK.MIN - COLS.CLOSE_DRAG) {
        Object.assign(d, { mode: "closed", startX: x });
        closeAsk();
        return;
      }
      askW = clamp(next, COLS.ASK.MIN, maxAsk());
      applyCols();
    },
    onEnd: saveCols,
    onReset: () => {
      if (!askOpen) return;
      askW = COLS.ASK.DEFAULT;
      smooth();
      applyCols();
      saveCols();
    },
    onKey: (e) => {
      if (!askOpen) {
        if (e.key !== "Enter" && e.key !== "ArrowLeft") return false;
        openAsk();
        return true;
      }
      if (e.key === "ArrowLeft") askW = clamp(askW + COLS.STEP, COLS.ASK.MIN, maxAsk());
      else if (e.key === "ArrowRight") {
        if (askW - COLS.STEP < COLS.ASK.MIN) {
          closeAsk();
          return true;
        }
        askW -= COLS.STEP;
      } else if (e.key === "Home") askW = COLS.ASK.MIN;
      else if (e.key === "End") askW = clamp(COLS.ASK.MAX, COLS.ASK.MIN, maxAsk());
      else return false;
      applyCols();
      saveCols();
      return true;
    }
  });

  sashDoc.setAttribute("aria-valuemin", String(COLS.DOC.MIN));
  sashDoc.setAttribute("aria-valuemax", String(COLS.DOC.MAX));
  sashAsk.setAttribute("aria-valuemin", String(COLS.ASK.MIN));
  sashAsk.setAttribute("aria-valuemax", String(COLS.ASK.MAX));
  applyCols();

  function layout(): void {
    fit();
    sashLabels();
    const hasPane = paneIdx !== null;
    root.classList.toggle("has-pane", hasPane);
    root.classList.toggle("is-full", hasPane && isFull());
    root.classList.toggle("is-forcefull", forceFull);
    root.classList.toggle("is-tabbed", tabbed);
    root.classList.toggle("is-overlay-ask", overlayAsk);
    root.classList.toggle("is-asking", askOpen);
    root.classList.toggle("tab-ask", paneTab === "ask");
    root.classList.toggle("tab-art", paneTab !== "ask");
  }

  // ---------- 描く ----------
  // 下書きの直しは、すぐ窓に残し（shell/edits）、少し待ってから裏に残す
  let draftTimer = 0;
  function editDraft(id: string, body: string): void {
    edits.set(id, body);
    clearTimeout(draftTimer);
    draftTimer = window.setTimeout(() => void saveDraft(id).catch(() => {}), 400);
  }
  // 直した文は裏に残す。だめなら、直した文は画面に残ったままなので、次に触ったときにもう一度送る
  async function saveDraft(id: string | null | undefined): Promise<void> {
    const body = id ? edits.get(id) : undefined;
    // 決めたあとの下書きは、もう直せない。書いた文は窓に残し、取り消したら続きから出す
    if (!id || body === undefined || !waits(store.item(id))) return;
    clearTimeout(draftTimer);
    await store.call("save_draft", { item_id: id, body });
    try {
      if (store.detail(id)) await store.load(id);
    } catch {
      return; // 裏には残った。画面の元の文が古いままなので、直した文はまだ持っておく
    }
    edits.drop(id, body);
  }
  // 前に閉じたとき、裏に残せていなかった直し。もう片づいたものは捨てる
  for (const id of edits.ids())
    if (waits(store.item(id))) void saveDraft(id).catch(() => {});
    // 非表示のものは、はじめの一覧に入っていない。戻したときのために残す
    else if (store.item(id)) edits.drop(id);

  // CC の変更が断られたときは、元の宛先で送ってしまわないよう送信も止める
  const changing = new Map<string, { item: string; included: boolean; saved: Promise<boolean> }>();
  const ccKey = (id: string, address: string): string => JSON.stringify([id, address]);
  // 予定への返事とひとことは、招待された全員に見える
  const others = (d: ItemDetail): number => d.event?.guests ?? copies(d).filter((p) => p.included).length;
  const also = (n: number): string => (n ? ` and ${n === 1 ? "1 other" : n + " others"}` : "");
  function copies(d: ItemDetail) {
    return d.cc.map((p) => ({
      ...p,
      included: changing.get(ccKey(d.item.id, p.address))?.included ?? p.included
    }));
  }
  function ccHtml(d: ItemDetail): string {
    if (!d.cc.length) return "";
    const disabled = !waits(d.item) || acting === d.item.id;
    return `<div class="itm-cc">CC: ${copies(d)
      .map(
        ({ name, address, included }) =>
          `<button type="button" data-cc="${esc(address)}" aria-pressed="${included}" aria-label="${esc(name ? name + " <" + address + ">" : address)}" translate="no"${disabled ? " disabled" : ""}>${esc(name || address)}</button>`
      )
      .join("")}</div>`;
  }
  function toggleCc(x: ItemSummary, address: string): void {
    const person = copies(detail(x)).find((p) => p.address === address);
    if (!person || !canAct(x)) return;
    const key = ccKey(x.id, address),
      included = !person.included;
    const previous = changing.get(key);
    const saved = (async () => {
      if (previous) await previous.saved;
      try {
        await store.call("set_cc", { item_id: x.id, address, included });
        if (store.detail(x.id)) await store.load(x.id);
        return true;
      } catch (error) {
        failed(x.title)(error);
        return false;
      }
    })();
    changing.set(key, { item: x.id, included, saved });
    update();
    void saved.then(() => {
      if (changing.get(key)?.saved !== saved) return;
      changing.delete(key);
      if (item()?.id === x.id) update();
    });
  }
  function draftHtml(x: ItemSummary, d: ItemDetail): string {
    drawnDraft = null;
    if (!d.draft) return "";
    const { to, body, engine, send_label } = d.draft;
    const send =
      d.event && send_label === "Ask"
        ? "Send request"
        : to && !send_label.startsWith("Send to ")
          ? "Send to " + to
          : send_label;
    drawnDraft = body;
    const open = waits(x);
    return `<div class="itm-draft"><div class="to">To ${esc(to)}${also(d.event?.guests ?? 0)}</div>${ccHtml(d)}<div class="tx" ${open ? 'contenteditable="true" ' : ""}spellcheck="false" translate="no" data-draft>${esc(edits.get(x.id) ?? body)}</div><div class="df">${engine ? `${sourceMark(engine)}<span>Drafted by ${engineName(engine)}</span>` : ""}<span class="grow"></span>${open ? `<span class="sendgrp">${d.sending ? `<span class="snd-host">${sendChip(d.sending)}</span>` : ""}<button type="button" class="itm-sendb" data-opt="0">${esc(send)} <kbd>⌘↵</kbd></button></span>` : ""}</div></div>`;
  }
  function docHtml(x: ItemSummary): string {
    const d = detail(x);
    const ctx: ArtContext = { arts: [], open: paneIdx, sel: selIdx(x) };
    const rule = d.proposal?.recommend_reason;
    docEl.classList.toggle("is-past", past.open);
    const html = `
      <h1 class="itm-title" translate="no">${esc(x.title)}</h1>
      ${metaHtml(x)}
      ${past.open ? `<div class="pst-log">${exchangesHtml(pastOf(d), true)}</div>` : askedHtml(d) || triggerHtml(d.trigger)}
      <div class="itm-thread">${current(d)
        .map((m) => turnHtml(m, d, ctx))
        .join("")}</div>
      ${rule ? `<div class="itm-rule">↺ ${esc(rule)}</div>` : ""}
      ${draftHtml(x, d)}`;
    paneArts = ctx.arts;
    return html;
  }
  function drawSide(x: ItemSummary): void {
    const d = detail(x);
    repaint(sideEl, past.side(d, past.open ? pastOf(d).flatMap((e) => e.said ?? []) : []));
  }
  function redrawDoc(): void {
    const x = item();
    if (!x) return;
    repaint(docEl, docHtml(x));
    drawSide(x);
    past.sync();
    // 作業が進んで、開いていた成果物が並びからなくなったら、空のパネルを残さない
    if (paneIdx !== null && !paneArts[paneIdx]) closePane();
    // カーソルのある下書きは描き直さない（書いている途中の文を壊さないため）。まだ直していないなら、新しい文にする
    const t = draftEl(),
      body = draftOn(x);
    if (t && body !== null && !edits.has(x.id) && textIn(t) !== body.trimEnd()) t.textContent = body;
  }
  // 下書きに書いてある文（書いているあいだの改行は、部品に分かれている）
  const textIn = (t: HTMLElement): string => t.innerText.trimEnd();
  const draftEl = (): HTMLElement | null => docEl.querySelector<HTMLElement>("[data-draft]");
  // 画面に出ている下書きの文。裏のもの（detail）は、描き直す前に新しくなっていることがある
  let drawnDraft: string | null = null;
  const draftOn = (x: ItemSummary): string | null => edits.get(x.id) ?? drawnDraft;
  function flashDraft(): void {
    const t = draftEl();
    t?.classList.add("is-flash");
    setTimeout(() => t?.classList.remove("is-flash"), 900);
  }
  function chrome(x: ItemSummary): void {
    const ids = order(),
      at = ids.indexOf(x.id);
    onChrome({
      title: x.title,
      pos: at + 1,
      total: ids.length,
      canPrev: at > 0,
      canNext: at < ids.length - 1,
      waits: waits(x)
    });
  }
  // 出しているものを、次の案件のものに入れ替える前に、右のパネルを閉じる
  function reset(): void {
    paneIdx = null;
    full = false;
    commenting = false;
    paneTab = "art";
    page = 0;
    pageMenu = false;
    past.reset();
    closeZoom();
    paint(paneEl, "");
  }
  function revealPlan(): void {
    const slot = docEl.querySelector(".itm-plan .invite") ?? docEl.querySelector(".itm-plan .old");
    if (slot) {
      const hidden = slot.getBoundingClientRect().bottom - dockEl.getBoundingClientRect().top;
      if (hidden > 0) scrollEl.scrollTop += hidden + 8;
    }
  }
  function render(anim = false): void {
    const x = item();
    if (!x) return;
    if (menu) {
      menu = null;
      renderMenu();
    }
    paint(docEl, docHtml(x));
    drawSide(x);
    scrollEl.scrollTop = 0;
    if (anim) {
      docEl.classList.remove("is-entering");
      void docEl.offsetWidth;
      docEl.classList.add("is-entering");
    }
    mode = putBackTo === x.id ? "reply" : "pill";
    putBackTo = null;
    layout();
    renderPane();
    renderDock();
    if (askOpen) renderAsk();
    chrome(x);
    revealPlan();
    // どうやって来たかによらず、この画面に出したら読んだことにする。できなくても、読むのには困らない
    if (x.unread) store.call("mark_read", { item_id: x.id }).catch(() => {});
  }
  // いま見ている案件から移りはじめるとき。その案件のためにしていたことを、ここで全部やめる
  // （次の案件に、前の案件の返事や理由を送らないため）
  function leave(): void {
    closeWhy();
    cancelVoice();
    askPanel.leave();
    replyRec?.cancel();
    replyMenu = replyTray = false;
  }
  // 移るのをやめたのに、ほかの案件へも移っていない。いま出ている案件を、また使えるようにする
  let moves = 0;
  function stayAt(id: string | null, move: number): void {
    if (move !== moves || wanted === null) return;
    wanted = id;
    if (isOpen()) update();
  }
  // 案件の中身を取りに行って、出す。待っているあいだにほかを頼まれたら、あとのほうだけを出す（late）
  // fits：出す直前に、まだ出してよいか（頼まれずに出すとき。だめでも、知らせは出さない）
  async function show(id: string, fits?: () => boolean): Promise<Shown> {
    const before = renderedId,
      mine = newTurn(),
      move = ++moves;
    if (id !== before) leave();
    wanted = id;
    try {
      await store.load(id);
      // 前の案件の欄で変換している途中なら、確定した文を受け取ってから入れ替える
      await typed();
    } catch (error) {
      if (!mine()) {
        stayAt(before, move);
        return "late";
      }
      wanted = before;
      update();
      if (!fits) failed(store.item(id)?.title ?? "")(error);
      return "failed";
    }
    if (!mine() || (fits && !fits())) {
      stayAt(before, move);
      if (wanted !== id && renderedId !== id) store.release(id);
      return "late";
    }
    if (before !== id) {
      renderedId = id;
      if (before) {
        void saveDraft(before).catch(() => {});
        store.release(before);
      }
      reset();
    }
    return "shown";
  }
  // 成果物を変えたあと。できごとでも届くが、待たずに取り直して出す
  async function refetch(id: string): Promise<void> {
    await store.load(id).catch(() => {});
    whenTyped(() => {
      if (item()?.id !== id) return;
      redrawDoc();
      renderPane();
    });
  }
  // できごとが届いたとき。書いている途中の文、開いているメニュー、スクロールの位置は、そのまま残す
  function update(): void {
    whenTyped(() => {
      const x = item();
      if (!isOpen() || !x || acting === x.id) return;
      if (!waits(x)) cancelVoice();
      redrawDoc();
      if (menu === "metapri" && !root.querySelector(".itm-prihost .ak-menu")) renderMenu();
      renderPane(true);
      renderDock(true);
      askPanel.update();
      chrome(x);
    });
  }

  // 下の選択肢の行：絵や文章の選択肢があれば「A 一覧」、なければボタンの名前。おすすめに橙の点
  function choiceRows(x: ItemSummary): { k: string; name: string; rec: boolean; own: boolean }[] {
    const art = detail(x).artifacts.find((a) => isKind(a, "comparison") || isKind(a, "choices"));
    const named =
      detail(x).run?.state !== "failed" && art && (isKind(art, "comparison") || isKind(art, "choices"))
        ? art.content.options
        : [];
    if (detail(x).proposal?.options.some((o) => o.event))
      return choices(x).map((o) => ({ k: "", name: o.label, rec: o.recommended, own: o.own }));
    return choices(x).map(({ label, recommended, own }, i) => ({
      k: named[i]?.key ?? "",
      name: named[i]?.name ?? label,
      rec: recommended,
      own
    }));
  }
  // マイク・返答と、乗せると伸びる 相談・完了・非表示（名前とキーは吹き出しで）
  const sideActs =
    (): string => `<button type="button" class="itm-ib" data-mic aria-label="Talk" data-tip="Talk|Space">${ICON.mic}</button>
      ${actBtn("reply", "data-reply", true)}
      <span class="itm-more">
        <span class="vr"></span>
        <button type="button" class="itm-ib itm-askb${askOpen ? " is-on" : ""}" data-ask aria-label="Ask" data-tip="Ask|A">${ICON.ask}</button>
        ${actBtn("done", "data-done", true)}
        ${actBtn("hide", "data-hide", true)}
      </span>`;

  // ---------- 返信のモデル（エージェントの案件だけ）。はじめはその案件を動かしているエンジン ----------
  // 同じエンジンの中ならそのまま続ける。別のエンジンを選んだら、要約を渡して新しいスレッドで始める
  const replyPicker = createModelPicker();
  let replyPickFor: string | null = null;
  let replyMenu = false;
  let replyMenuShown = false;
  let replyTray = false; // ＋ のトレイ
  let replyTrayShown = false;
  let replyOpts: (PinRef | ArtRef)[] = [];
  let replyRec: Dictation | null = null; // 返信欄のマイク（聞き取った文を入れる）
  const replyRefs = (): Ref[] => {
    const x = item();
    return x ? freshRefs(draftOf(replyKey(x)).refs) : [];
  };
  const setReplyRefs = (refs: Ref[]): void => {
    const x = item();
    if (x) setDraft(replyKey(x), { refs });
  };
  const replyText = (x: ItemSummary): string => draftOf(replyKey(x)).text;
  const isAgent = (x: ItemSummary): boolean => itemSource(x).engine !== undefined;
  // 返信の欄を、何のために開いているか（案件ごと）。何もなければ、ふつうの返信
  let purpose: { item: string; option: string; opens: "ask" | "comment" } | null = null;
  const purposeOf = (x: ItemSummary): "ask" | "comment" | null =>
    purpose?.item === x.id && detail(x).proposal?.options.some((o) => o.id === purpose?.option)
      ? purpose.opens
      : null;
  function syncReplyPicker(x: ItemSummary): void {
    if (replyPickFor === x.id) return;
    replyPickFor = x.id;
    if (!isAgent(x)) return replyPicker.start(store.data.settings.default_model);
    const choice = detail(x).run?.choice,
      engine = itemSource(x).engine ?? "claude_code";
    if (choice) replyPicker.restore(choice);
    else
      replyPicker.start({
        engine,
        model: store.engine(engine)?.models[0]?.name ?? "",
        effort: DEFAULT_EFFORT,
        speed: "standard"
      });
    replyMenu = false;
  }
  const replyInput = (): HTMLTextAreaElement | null =>
    root.querySelector<HTMLTextAreaElement>("[data-replyin]");
  const keepReply = (): void => {
    const v = replyInput()?.value,
      x = shownItem();
    if (v !== undefined && x) setDraft(replyKey(x), { text: v });
  };
  // 返信の欄。文は書きかけ（shell/drafts）が持ち、画面に出ていれば、そこも合わせる
  const replyBox = (x: ItemSummary): Box =>
    draftBox(replyKey(x), ({ text }) => {
      if (renderedId === x.id) fillField(replyInput(), text);
    });
  // 送ったあとに、欄のメニューを開いたか、書き足している途中。欄を閉じると、次の1文字が画面のキーになる
  // （設定などを重ねているあいだは、閉じたときにカーソルが欄へ戻る）
  const writingOn = (x: ItemSummary): boolean =>
    mode === "reply" &&
    (replyMenu ||
      replyTray ||
      !!replyRec ||
      ((replyInput() === document.activeElement || covered()) &&
        (!!replyText(x).trim() || draftOf(replyKey(x)).refs.length > 0 || isReading(replyKey(x)))));
  function replyHtml(x: ItemSummary): string {
    const why = purposeOf(x),
      agent = why === "ask" || (isAgent(x) && why !== "comment");
    const anim = (replyMenu && !replyMenuShown) || (replyTray && !replyTrayShown);
    replyMenuShown = replyMenu;
    replyTrayShown = replyTray;
    if (!replyMenu) replyPicker.close();
    if (replyTray) replyOpts = refOptions();
    // 入力欄は相談・新しいスレッドと同じ部品。人への返信ではモデルを出さない
    return composer({
      cls: "itm-replywrap",
      recipients: why || detail(x).draft ? "" : ccHtml(detail(x)),
      input: "data-replyin",
      text: replyText(x),
      placeholder:
        why === "ask"
          ? "Anything to add?"
          : why === "comment"
            ? `Comment on ${detail(x).trigger?.title ?? ""}…`
            : `Reply to ${replyTo(x)}${also(detail(x).event?.guests ?? 0)}…`,
      // 頼むだけなら、何も書かなくてよい
      ready: why === "ask" || undefined,
      refs: replyRefs(),
      rec: !!replyRec,
      tray: replyTray ? tray({ refs: replyOpts, anim }) : "",
      trayOn: replyTray,
      picker: agent ? replyPicker : null,
      modelOn: replyMenu,
      anim
    });
  }

  // quiet：できごとで描き直すとき。変わったところだけを直し、カーソルは動かさない
  function renderDock(quiet = false): void {
    const x = item();
    if (!x) return;
    const draw = (html: string): void => (quiet ? repaint : paint)(target, html);
    const target = dock();
    if (!quiet) hideTip();
    if (target !== dockEl) paint(dockEl, "");
    else paneEl.querySelector(".pane-dock")?.replaceChildren();
    // よそで片づいた。選ぶものの代わりに、どうなったかを出す
    if (!waits(x) && !writingOn(x)) {
      mode = "pill";
      draw(
        `<div class="itm-pill is-settled">${ACT.done}<span>${esc(x.ai_line ?? (x.state === "in_progress" ? "In progress" : "Done"))}</span></div>`
      );
      return;
    }
    if (mode === "reply") {
      syncReplyPicker(x);
      const prev = captureSegs(target);
      if (quiet) keepFocus(target, () => draw(replyHtml(x)));
      else draw(replyHtml(x));
      playSegs(target, prev);
      replyPicker.afterRender(target);
      if (replyMenu && !quiet) return;
      // すぐに移す。少しでも遅れると、続けて押した Esc が、欄ではなく画面を閉じる
      const t = replyInput();
      if (!t) return;
      // 差分の行にコメントを書いている途中なら、カーソルはそのまま
      if (quiet || document.activeElement?.matches("[data-difin]")) return fitInput(t);
      t.focus();
      t.setSelectionRange(t.value.length, t.value.length);
      requestAnimationFrame(() => fitInput(t));
      return;
    }
    if (mode === "voice") {
      draw((rec?.heard ?? "") + voiceBar(!!rec?.click, isAgent(x)));
      // 訳したあとの幅で見て、入らなければ両脇をアイコンだけにする
      requestAnimationFrame(() => {
        const b = target.querySelector<HTMLElement>(".voice-bar");
        b?.classList.toggle("is-tight", b.scrollWidth > (target.parentElement?.clientWidth ?? 0) - 24);
      });
      return;
    }
    const sel = selIdx(x),
      [first, ...more] = choices(x);
    if (!more.length) {
      draw(
        `<div class="itm-pill"><button type="button" class="itm-go" data-opt="0">${first.own ? `<span translate="no">${esc(first.label)}</span>` : esc(first.label)} <kbd>↵</kbd></button>${sideActs()}</div>`
      );
      return;
    }
    // 選択肢とボタンがひと続きの形。選んだ行がそのまま「決める」ボタン（↵）。下じきが上下に滑る
    const prev = captureSegs(target);
    draw(`<div class="itm-stack">
      <div class="itm-stack-opts" data-seg="dock" data-axis="y" role="listbox" aria-label="Choices">
        ${choiceRows(x)
          .map(
            (r, i) =>
              `<button type="button" class="itm-op${i === sel ? " is-on" : ""}" role="option" aria-selected="${i === sel}" data-row="${i}"><span class="n">${i + 1}</span>${r.k ? `<span class="l">${esc(r.k)}</span>` : ""}<span class="nm" data-full${r.own ? ' translate="no"' : ""}>${esc(r.name)}</span><span class="end">${r.rec ? '<span class="rd"></span>' : ""}<kbd>↵</kbd></span></button>`
          )
          .join("")}
      </div>
      <div class="itm-stack-acts">${sideActs()}</div>
    </div>`);
    playSegs(target, prev);
  }

  // ---------- 選択肢の絵を大きく見る ----------
  function compareArt(): Of<"comparison"> | undefined {
    return paneArts.find((a) => isKind(a, "comparison"));
  }
  function renderZoom(): void {
    const a = compareArt(),
      x = item(),
      o = zoomIdx === null ? undefined : a?.content.options[zoomIdx];
    if (!a || !x || !o) {
      zoomEl.hidden = true;
      return;
    }
    const chosenNow = selIdx(x) === zoomIdx;
    zoomEl.hidden = false;
    zoomEl.innerHTML = `<div class="zh"><b>${esc(o.key)} ${esc(o.name)}</b>${o.recommended ? '<span class="rec">Recommended</span>' : ""}${chosenNow ? '<span class="chosen">✓ Chosen</span>' : ""}<span class="grow"></span><span class="hint">← → to compare · 1–${a.content.options.length} to choose</span><button type="button" class="chrome-btn" data-zoomclose aria-label="Close">${ICON.close}</button></div>
      <div class="zb"><button type="button" class="nav" data-zoomstep="-1" aria-label="Previous">${ICON.chev}</button><div class="zf">${shotHtml(o.image, o.name)}</div><button type="button" class="nav is-next" data-zoomstep="1" aria-label="Next">${ICON.chev}</button></div>`;
  }
  function openZoom(i: number): void {
    const a = compareArt();
    if (!a) return;
    // 上に大きく重ねるので、話しているのはやめる（キーは画面のものなので、shell/front は数えない）
    if (zoomIdx === null) {
      stopVoice(false);
      replyRec?.cancel();
      askPanel.stopRec(false, false);
    }
    const n = a.content.options.length;
    zoomIdx = (i + n) % n;
    renderZoom();
  }
  function closeZoom(): void {
    zoomIdx = null;
    zoomEl.hidden = true;
  }

  // ---------- 右のパネル：成果物 ----------
  const tabsHtml = (): string => {
    const a = openArt();
    return `<div class="pane-tabs" data-seg="tabs"><button type="button" class="${paneTab === "art" ? "is-on" : ""}" data-tab="art">${esc(a ? artName(a) : "Artifact")}</button><button type="button" class="${paneTab === "ask" ? "is-on" : ""}" data-tab="ask"><span class="ask-dot"></span>Ask</button></div>`;
  };

  function renderPane(quiet = false): void {
    const a = openArt(),
      x = item(),
      put = quiet || (a && isKind(a, "prototype") && !a.content.demo) ? repaint : paint,
      // 差分の行に書いている途中なら、カーソルは欄に残す
      draw = (el: HTMLElement, html: string): void =>
        document.activeElement?.matches("[data-difin]") ? keepFocus(el, () => put(el, html)) : put(el, html);
    if (!a || !x) return draw(paneEl, "");
    const isForm = isKind(a, "prototype");
    const names = isForm ? pageNames(a) : [];
    const prevSegs = captureSegs(paneEl);
    draw(
      paneEl,
      `
      <div class="pane-h">
        ${tabsHtml()}
        <b class="pane-title">${esc(artName(a))}</b>
        ${
          isForm
            ? `<div class="pane-seg" data-seg="device">${keysOf(DEVICE)
                .map(
                  (k) =>
                    `<button type="button" class="${device === k ? "is-on" : ""}" data-device="${k}" aria-label="${k}">${ICON[k]}</button>`
                )
                .join(
                  ""
                )}</div><span class="pane-pagewrap"><button type="button" class="pane-chip" data-pagemenu aria-expanded="${pageMenu}">Page · ${esc(names[page] ?? "")} ${ICON.chev}</button>${pageMenu ? `<div class="pane-pagemenu" role="menu">${names.map((n, i) => `<button type="button" role="menuitem" class="${i === page ? "is-on" : ""}" data-page="${i}"><span class="n">${i + 1}</span>${esc(n)}</button>`).join("")}</div>` : ""}</span>`
            : ""
        }
        <span class="grow"></span>
        ${isFull() ? `<button type="button" class="pane-btn${askOpen ? " is-on" : ""}" data-ask>${ICON.ask}<span>Ask</span></button>` : ""}
        <button type="button" class="chrome-btn pane-cmt${commenting ? " is-on" : ""}" data-comment="${commenting ? 0 : 1}" aria-label="Comment">${ACT.reply}</button>
        <button type="button" class="chrome-btn" data-togglefull aria-label="${full ? "Exit full screen" : "Full screen"}">${full ? ICON.exitFull : ICON.full}</button>
        <button type="button" class="chrome-btn" data-closepane aria-label="Close">${ICON.close}</button>
      </div>
      <div class="pane-body${commenting ? " is-commenting" : ""}">
        <div class="pane-canvas" style="--fw:${isForm ? DEVICE[device] : "620px"}">${paneCanvas(a, detail(x), lineNotes(x), selIdx(x), page)}</div>
      </div>
      <div class="pane-foot"><div class="pane-seg is-round" data-seg="mode"><button type="button" class="${commenting ? "" : "is-on"}" data-comment="0">${ICON.pointer}Interact</button><button type="button" class="${commenting ? "is-on" : ""}" data-comment="1">${ACT.reply}Comment</button></div></div>
      <div class="pane-dock"></div>`
    );
    playSegs(paneEl, prevSegs);
    placePins();
  }

  // ---------- ピンを置く ----------
  // 押した部品を、canvas からの道順（子の番号の並び）で覚える。差分の行の下に出すコメントは、数に入れない
  const partsOf = (el: Element | null): Element[] =>
    [...(el?.children ?? [])].filter((c) => !c.matches(".pane-pin, .dif-cm, .dif-cmt"));
  function pathOf(from: Element, canvas: Element): number[] | null {
    const path: number[] = [];
    let el: Element | null = from;
    while (el && el !== canvas) {
      path.unshift(partsOf(el.parentElement).indexOf(el));
      el = el.parentElement;
    }
    return el === canvas ? path : null;
  }
  function elOf(path: string, canvas: Element): Element | null {
    let el = canvas;
    for (const i of path ? path.split("/") : []) {
      const next = partsOf(el)[Number(i)];
      if (!next) return null;
      el = next;
    }
    return el === canvas ? null : el;
  }
  function placePins(): void {
    const canvas = paneEl.querySelector<HTMLElement>(".pane-canvas");
    const a = openArt();
    if (!canvas || !a) return;
    canvas.querySelectorAll<HTMLElement>(".pane-pin").forEach((n) => n.remove());
    const frame = canvas.querySelector<HTMLIFrameElement>("iframe.pv-page");
    // 端末を切り替えても、枠を作り直さず入力とスクロール位置を保つ。
    const layer = canvas.querySelector(".pane-cover") ?? canvas;
    const pg = pinPage(a);
    const cr = canvas.getBoundingClientRect();
    if (!cr.width) return;
    for (const p of pinsOf(a)) {
      if (p.page !== pg) continue;
      const el = elOf(p.path, canvas);
      let x = p.x,
        y = p.y;
      if (el) {
        const r = el.getBoundingClientRect();
        x = ((r.left + p.fx * r.width - cr.left) / cr.width) * 100;
        y = ((r.top + p.fy * r.height - cr.top) / cr.height) * 100;
      }
      const pin = document.createElement("span");
      pin.className = "pane-pin";
      pin.dataset.pin = p.id;
      pin.style.left = `${Math.max(0, Math.min(100, x))}%`;
      pin.style.top = `${Math.max(0, Math.min(100, y))}%`;
      pin.textContent = String(p.n);
      layer.append(pin);
      if (frame) follow(frame, pin, p);
    }
  }
  // 成果物の大きさが変わったら（ウィンドウ・端末の切り替え）、置き直す
  let pinFrame = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(pinFrame);
    pinFrame = requestAnimationFrame(placePins);
  }).observe(paneEl);

  function markOpenCard(): void {
    docEl
      .querySelectorAll<HTMLElement>(".itm-art.is-openable")
      .forEach((el, k) => el.classList.toggle("is-open", k === paneIdx));
  }
  function openPane(i: number, wantFull = false): void {
    if (!paneArts[i]) return;
    if (paneIdx !== i) page = 0;
    pageMenu = false;
    paneIdx = i;
    full = wantFull;
    commenting = false;
    paneTab = "art";
    layout();
    renderPane();
    renderDock();
    markOpenCard();
  }
  function closePane(): void {
    paneIdx = null;
    full = false;
    commenting = false;
    paneTab = "art";
    layout();
    renderPane();
    renderDock();
    markOpenCard();
  }
  function toggleFull(): void {
    if (paneIdx === null) return;
    full = !full;
    layout();
    renderPane();
    renderDock();
  }

  // ---------- 相談（右のサイドチャット） ----------
  function renderAsk(): void {
    askPanel.render();
  }

  // stay：ピンを付けたときなど。タブで切り替えている幅でも、成果物の画面のまま残す（相談にはチップだけ足す）
  function openAsk({ stay = false }: { stay?: boolean } = {}): void {
    askOpen = true;
    askOpened++;
    fit();
    askWidthNow();
    if (tabbed && !stay) paneTab = "ask";
    layout();
    renderAsk();
    renderPane();
    renderDock();
    if (!(tabbed && paneTab !== "ask")) askPanel.focus();
  }
  let askOpened = 0;
  // スレッドの画面で幅を変えていれば、それに合わせる
  function askWidthNow(): void {
    askW = readAskWidth();
    if (askShown()) askW = clamp(askW, COLS.ASK.MIN, maxAsk());
    applyCols();
  }
  function closeAsk(): void {
    askPanel.stopRec(false, false);
    askOpen = false;
    // 隠れた欄にカーソルが残っていると、すぐ次に押したキーがそこへ入る
    if (askEl.contains(document.activeElement)) blurActive();
    paneTab = "art";
    layout();
    if (item()) {
      renderPane();
      renderDock();
    }
  }

  // 相談の結論を、返答の欄に入れる（下書きのある案件は、下書きを書きかえる）
  function promote(text: string, toDraft: boolean): void {
    const x = item();
    if (!x) return;
    if (toDraft) {
      const t = draftEl();
      if (t) {
        t.textContent = text;
        flashDraft();
        editDraft(x.id, text);
        saveDraft(x.id).catch(failed(x.title));
      }
      closeAsk();
      return;
    }
    setDraft(replyKey(x), { text });
    closeAsk();
    mode = "reply";
    renderDock();
  }

  // ---------- 決める・返答する（どちらもバトンを渡すので、次の案件へ） ----------
  // 題の下の行：プロジェクト · 優先度（押すと変えられる）
  function metaHtml(x: ItemSummary): string {
    const pj = store.project(x.project_id);
    return `<div class="itm-meta">${projMark(pj)}${pj ? `<span translate="no">${esc(pj.name)}</span>` : "<span>No project</span>"}<span class="sep">·</span><span class="itm-prihost"><button type="button" class="itm-pri${menu === "metapri" ? " is-on" : ""}" data-primenu aria-haspopup="menu">${priBars(x.priority)}${PRI_NAME[x.priority]}</button></span>${x.priority_source === "learned" ? '<span class="sep">·</span>learned' : ""}${past.button(pastMarks(detail(x)))}</div>`;
  }
  // ---------- 右上の ⋯（その他）と、優先度・プロジェクトのメニュー ----------
  // menu：null | more | pri | proj（⋯ から） | metapri（題の下の優先度から）
  let menu: "more" | "pri" | "proj" | "metapri" | null = null;
  const moreEl = document.createElement("div");
  moreEl.className = "itm-morelayer";
  must(moreBtn.parentElement, "more button parent").append(moreEl);
  function renderMenu(anim = false): void {
    const x = item();
    const top = !!menu && menu !== "metapri";
    moreBtn.classList.toggle("is-on", top);
    moreBtn.setAttribute("aria-expanded", String(top));
    root.querySelector(".itm-prihost .ak-menu")?.remove();
    root.querySelector("[data-primenu]")?.classList.toggle("is-on", menu === "metapri");
    moreEl.innerHTML = "";
    if (!menu || !x) return;
    const cls = anim ? " is-new" : "";
    if (menu === "metapri")
      return root.querySelector(".itm-prihost")?.insertAdjacentHTML("beforeend", priMenu(x.priority, cls));
    if (menu === "pri") moreEl.innerHTML = priMenu(x.priority, "is-right" + cls);
    else if (menu === "proj")
      moreEl.innerHTML = projMenu(x.project_id, "is-right" + cls, moveHold(detail(x)));
    else
      moreEl.innerHTML = `<div class="ak-menu is-right itm-mm${cls}" role="menu" aria-label="More">
        <button type="button" class="ak-mi" role="menuitem" data-mm="unread">${ICON.unread}<span class="tx">Mark as unread</span></button>
        <button type="button" class="ak-mi" role="menuitem" data-mm="pri">${priBars(x.priority)}<span class="tx">Change priority</span><span class="sub">${PRI_NAME[x.priority]}</span>${ICON.chevR}</button>
        <button type="button" class="ak-mi" role="menuitem" data-mm="proj">${projMark(store.project(x.project_id))}<span class="tx">Move to project</span><span class="sub" translate="no">${esc(store.project(x.project_id)?.name ?? "")}</span>${ICON.chevR}</button>
        ${x.app ? "" : `<button type="button" class="ak-mi" role="menuitem" data-mm="open">${ICON.out}<span class="tx">Open in ${itemSource(x).name}</span></button>`}
        ${waits(x) ? `<div class="hr"></div><button type="button" class="ak-mi" role="menuitem" data-mm="hide">${ICON.hideMi}<span class="tx">Hide</span></button>` : ""}
      </div>`;
  }
  const closeMenu = (): boolean => {
    if (!menu) return false;
    menu = null;
    renderMenu();
    return true;
  };
  function setPri(to: Priority): void {
    const x = item();
    menu = null;
    renderMenu();
    if (!x || x.priority === to) return;
    void once(`item:${x.id}`, () => store.call("set_priority", { item_id: x.id, priority: to })).then(
      (out) => {
        if (!out) return;
        redrawDoc();
        if (!out.learned) return void notify(x.title, `Priority: ${PRI_NAME[to]}`);
        tellLearned(x, to, out.undo?.id, () => item()?.id === x.id && redrawDoc());
      },
      failed(x.title)
    );
  }
  function setProj(id: string): void {
    const x = item();
    menu = null;
    renderMenu();
    if (x) moveTo(detail(x), id);
  }
  function onMenuClick(e: Event): void {
    const x = item();
    if (!x) return;
    const mm = near(e, "[data-mm]");
    if (mm) {
      const k = mm.dataset.mm;
      if (k === "pri" || k === "proj") {
        menu = k;
        return renderMenu(true);
      }
      closeMenu();
      if (k === "unread") {
        const done = onePress(),
          stay = here(look);
        return void once(`item:${x.id}`, () => store.call("mark_unread", { item_id: x.id }))
          .then((out) => out && item()?.id === x.id && stay() && exit(), failed(x.title))
          .finally(done);
      }
      if (k === "open" && !x.app) {
        const at = itemSource(x).name;
        return void store
          .call("open_in_source", { item_id: x.id })
          .then(() => void notify(x.title, `Opened in ${at}`), failed(x.title, { at }));
      }
      if (k === "hide") return openWhy();
    }
    const sp = near(e, "[data-setpri]");
    const to = oneOf(PRI_ORDER, sp?.dataset.setpri);
    if (to) return setPri(to);
    if (near(e, "[data-new-project]")) {
      closeMenu();
      return pickProject((id) => {
        if (item()?.id !== x.id) return;
        moreBtn.focus({ preventScroll: true });
        if (id) setProj(id);
      });
    }
    const pj = near(e, "[data-setproj]");
    if (pj?.dataset.setproj) return setProj(pj.dataset.setproj);
  }
  moreBtn.addEventListener("click", () => {
    menu = menu && menu !== "metapri" ? null : "more";
    renderMenu(true);
  });
  moreEl.addEventListener("click", onMenuClick);
  // 返信のモデルのポップアップ：外を押すと閉じる。検索の入力
  document.addEventListener("pointerdown", (e) => {
    if (replyMenu && !near(e, ".itm-replywrap .ak-pop, .itm-replywrap [data-ak-model]")) {
      keepReply();
      replyMenu = false;
      renderDock();
    }
  });
  async function addReplyFiles(files: Iterable<File> | null | undefined): Promise<void> {
    const x = item();
    if (!x) return;
    // 読んでいるあいだにほかへ移っても、つけた欄に入れる
    const key = replyKey(x),
      stay = here(look);
    await attachTo(key, files, (add) => {
      setDraft(key, { refs: [...draftOf(key).refs, ...add] });
      whenTyped(() => {
        if (item()?.id !== x.id || mode !== "reply") return;
        renderDock(true);
        if (stay()) replyInput()?.focus();
      });
    });
    // 読めずに何も残らなかった。もう片づいた案件なら、空の欄を閉じる
    whenTyped(() => {
      const now = item();
      if (now?.id === x.id && mode === "reply" && !waits(now)) renderDock(true);
    });
  }
  root.addEventListener("change", (e) => {
    const t = inputAt(e, ".itm-replywrap [data-ak-file]");
    if (t) void addReplyFiles(t.files);
  });
  root.addEventListener("paste", (e) => {
    const images = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (!images.length || !hits(e, "[data-replyin]")) return;
    e.preventDefault();
    void addReplyFiles(images);
  });
  root.addEventListener("dragover", (e) => {
    const c = near(e, ".itm-replywrap [data-ak-comp]");
    if (c) {
      e.preventDefault();
      c.classList.add("is-drag");
    }
  });
  root.addEventListener("dragleave", (e) =>
    near(e, ".itm-replywrap [data-ak-comp]")?.classList.remove("is-drag")
  );
  root.addEventListener("drop", (e) => {
    if (near(e, ".itm-replywrap [data-ak-comp]")) {
      e.preventDefault();
      void addReplyFiles(e.dataTransfer?.files);
    }
  });
  // 下書きを書きかえた。少し待ってから残し、欄を離れたらすぐ残す
  root.addEventListener("input", (e) => {
    const t = near(e, "[data-draft]"),
      x = shownItem();
    if (t && x) editDraft(x.id, textIn(t));
  });
  root.addEventListener("focusout", (e) => {
    const x = store.item(renderedId);
    if (x && near(e, "[data-draft]")) saveDraft(x.id).catch(failed(x.title));
  });
  // ---------- 差分の行へのコメント ----------
  // 書いている途中の欄は writing、追加したものは返信の書きかけが持つ。送るのは返信の欄から、まとめて1回
  const linesOf = (id: string): Map<string, string> => {
    const lines = writing.get(id) ?? new Map<string, string>();
    writing.set(id, lines);
    return lines;
  };
  const commentsOf = (id: string): CommentRef[] =>
    draftOf(replyKey({ id })).refs.filter((r) => r.kind === "comment");
  const lineNotes = (x: ItemSummary): Parameters<typeof paneCanvas>[2] => ({
    add: isAgent(x) && waits(x),
    mine: commentsOf(x.id),
    writing: linesOf(x.id)
  });
  // その行へのコメントを入れ替える（body がなければ外す）。並びは、ファイルと行の順
  function setComment(id: string, at: string, body?: string): void {
    const all = draftOf(replyKey({ id })).refs;
    const rest = commentsOf(id).filter((c) => lineKey(c) !== at);
    if (body) rest.push({ kind: "comment", ...lineAt(at), body });
    rest.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
    setDraft(replyKey({ id }), { refs: [...all.filter((r) => r.kind !== "comment"), ...rest] });
  }
  const lineInput = (at: string): HTMLTextAreaElement | null =>
    paneEl.querySelector<HTMLTextAreaElement>(`[data-difin="${CSS.escape(at)}"]`);
  // 行の下に欄を開く。もうコメントがあれば、続きから書き直す
  function writeLine(x: ItemSummary, at: string): void {
    const lines = linesOf(x.id);
    // 何も書いていないほかの欄は閉じる
    for (const [key, text] of lines) if (!text.trim()) lines.delete(key);
    if (!lines.has(at)) lines.set(at, commentsOf(x.id).find((c) => lineKey(c) === at)?.body ?? "");
    renderPane(true);
    const t = lineInput(at);
    t?.focus();
    t?.setSelectionRange(t.value.length, t.value.length);
  }
  function closeLine(x: { id: string }, at: string): void {
    linesOf(x.id).delete(at);
    renderPane(true);
    // カーソルを放すと、次の1文字が画面のキーになる
    if (mode === "reply") replyInput()?.focus();
  }
  function addComment(at: string): void {
    const x = item(),
      body = x && linesOf(x.id).get(at)?.trim();
    if (!x || !body) return;
    // もう片づいた。どうなったかだけを伝えて、文は残す
    if (!waits(x)) return void notify(x.title, x.ai_line ?? "Done");
    cancelVoice();
    setComment(x.id, at, body);
    linesOf(x.id).delete(at);
    mode = "reply";
    renderPane(true);
    renderDock();
  }
  // カーソルは返信の欄へ移る。続けて押した同じ ↵ で、返信まで送らないように
  function addByPress(at: string): void {
    addComment(at);
    onePress()();
  }
  // 欄のボタンや余白を押しても、カーソルは欄に残す
  root.addEventListener("mousedown", (e) => {
    if (near(e, ".dif-cm") && !hits(e, "textarea")) e.preventDefault();
  });
  // 差分の行への操作。どれでもなければ false
  function onLineClick(t: Element): boolean {
    const at = t.closest<HTMLElement>("[data-line]")?.dataset.line,
      x = item();
    if (at === undefined || !x) return false;
    if (t.closest("[data-difcm]")) writeLine(x, at);
    else if (t.closest("[data-difok]")) addByPress(at);
    else if (t.closest("[data-difno]")) {
      closeLine(x, at);
      onePress()();
    } else if (t.closest("[data-difrm]")) {
      setComment(x.id, at);
      renderPane(true);
      renderDock(true);
      onePress()();
    } else return !!t.closest(".dif-cm");
    return true;
  }
  root.addEventListener("input", (e) => {
    // 写真を重ねてくらべるつまみ
    const t = fieldAt(e, "input, textarea");
    if (!t) return;
    if (t.matches("[data-phpos]")) {
      const box = must(t.closest<HTMLElement>(".pv-slide"), "photo slider");
      artState(box.dataset.aid ?? "").pos = Number(t.value);
      box.style.setProperty("--pos", `${t.value}%`);
      return;
    }
    if (t.matches("[data-difin]")) {
      const x = shownItem();
      if (x) linesOf(x.id).set(t.dataset.difin ?? "", t.value);
      const add = t.closest(".dif-cm")?.querySelector<HTMLButtonElement>("[data-difok]");
      if (add) add.disabled = !t.value.trim();
      return;
    }
    if (t.matches("[data-replyin]")) {
      keepReply();
      const sb = root.querySelector<HTMLButtonElement>(".itm-replywrap [data-ak-send]");
      const x = item();
      if (sb && !(x && purposeOf(x) === "ask")) sb.disabled = !t.value.trim() && !replyRefs().length;
      fitInput(t);
      if (e instanceof InputEvent && e.inputType === "insertText" && e.data === "@") {
        replyTray = true;
        replyMenu = false;
        return renderDock();
      }
      // 「@」を文字として書き続けたら、トレイは要らない（開いているあいだは送れないので、閉じておく）
      if (replyTray)
        whenTyped(() => {
          replyTray = false;
          renderDock(true);
        });
    }
    if (replyMenu) replyPicker.input(t, root);
  });
  // 返信欄：何も書いていなければ、外を押すと閉じる（書きかけは閉じない。Esc でも閉じる）
  document.addEventListener("pointerdown", (e) => {
    if (mode !== "reply" || replyMenu || !isOpen()) return;
    if (near(e, ".itm-replywrap, .ak-pop, [data-reply]")) return;
    if (replyTray) {
      keepReply();
      replyTray = false;
      renderDock();
      return;
    }
    if (replyRefs().length) return;
    if (!(replyInput()?.value || "").trim()) closeReply();
  });
  const closePageMenu = (): void => {
    if (!pageMenu) return;
    pageMenu = false;
    renderPane();
  };
  // 外を押したら閉じる（描き直しで消えたボタンも、通り道で見分ける）。開いたままだと、画面のキーが効かない
  document.addEventListener("click", (e) => {
    if (!e.composedPath().some((x) => x instanceof Element && x.matches(".pane-pagewrap"))) closePageMenu();
  });
  document.addEventListener("pointerdown", (e) => {
    if (menu && !moreEl.contains(targetOf(e)) && !moreBtn.contains(targetOf(e)) && !near(e, ".itm-prihost"))
      closeMenu();
  });

  type Settled = OpOutput<"mark_done">;
  // 裏が受けてから、次の案件へ移る。断られたら、案件はそのまま残し、理由だけを出す
  // x：押したときに見ていた案件。終わるまでにほかへ移っても、効くのはこの案件だけ
  // work が null を返したら、決めるのをやめた（送る前に、下書きが変わっていた）
  // before：押したのが見えるように、少し待つ時間
  // untouched：押したときのまま、何も触っていないか。触っていたら、次へは移らず、どうなったかだけを出す
  async function settle(
    x: ItemSummary | undefined,
    work: (x: ItemSummary) => Promise<Settled | null>,
    aim: Aim & { notice?: string | undefined } = {},
    before = 0,
    untouched = here(look),
    // 取り消したときに、一緒に戻すもの
    back?: () => void
  ): Promise<void> {
    if (!x || !canAct(x)) return;
    const recipient = { to: replyTo(x), count: others(detail(x)), notice: aim.notice };
    acting = x.id;
    root.querySelectorAll<HTMLButtonElement>("[data-cc]").forEach((button) => (button.disabled = true));
    const done = onePress();
    try {
      const pending = [...changing.values()].filter((p) => p.item === x.id);
      if (pending.length && !(await Promise.all(pending.map((p) => p.saved))).every(Boolean)) return;
      if (before) await new Promise((next) => setTimeout(next, before));
      await saveDraft(x.id).catch(() => {}); // 残せなくても、送る文は一緒に渡す
      const out = await work(x);
      if (out) {
        await typed();
        await moveOn(x, out, recipient, untouched, back);
      }
    } catch (error) {
      failed(x.title, aim)(error);
    } finally {
      acting = null;
      if (item()?.id === x.id && canAct(x))
        root.querySelectorAll<HTMLButtonElement>("[data-cc]").forEach((button) => (button.disabled = false));
      done();
      root
        .querySelectorAll(".itm-dock .is-flash, .pane-dock .is-flash")
        .forEach((el) => el.classList.remove("is-flash"));
      update();
    }
  }
  const canAct = (x: ItemSummary): boolean => !acting && waits(store.item(x.id));
  // この画面で、押したあとに変わったら「触った」と見なすもの
  const look = (): unknown[] => {
    const t = draftEl();
    return [
      wanted,
      mode,
      askOpen,
      paneIdx,
      paneTab,
      full,
      commenting,
      zoomIdx,
      replyRec,
      wanted === null ? 0 : chosen[wanted],
      t && textIn(t)
    ];
  };
  type Recipient = { to: string; count: number; notice: string | undefined };
  async function moveOn(
    x: ItemSummary,
    out: Settled,
    recipient: Recipient,
    untouched: () => boolean,
    back?: () => void
  ): Promise<void> {
    const ids = order(),
      at = ids.indexOf(x.id);
    const tell = (): void => toast(x, out.item.ai_line ?? "", out.undo, recipient, ids, back);
    // 待っているあいだにほかの案件へ移ったか、閉じたか、何かを始めていたら、そのまま
    if (wanted !== x.id || !isOpen() || !untouched()) return tell();
    list = ids.filter((id) => id !== x.id);
    const next = list[Math.min(Math.max(at, 0), list.length - 1)],
      opened = askOpened;
    const shown = next === undefined ? "failed" : await show(next);
    if (shown === "late") return tell();
    mode = "pill";
    // 次の案件を待つあいだに開いた相談は、残す
    if (askOpened === opened) closeAsk();
    tell();
    if (shown === "shown") render(true);
    else exit();
  }

  // 選択肢を選ぶ（まだ決めない）。下のボタンが選んだものに変わり、↵ で決まる
  function choose(i: number): void {
    const x = item();
    if (!x || !waits(x) || !choices(x)[i]) return;
    chosen[x.id] = i;
    if (docEl.querySelector(".itm-plan")) {
      const top = scrollEl.scrollTop;
      redrawDoc();
      scrollEl.scrollTop = top;
      revealPlan();
    }
    root
      .querySelectorAll<HTMLElement>("[data-oi]")
      .forEach((el) => el.classList.toggle("is-chosen", Number(el.dataset.oi) === i));
    renderDock();
    if (zoomIdx !== null) renderZoom();
  }

  function renderSend(open: boolean): void {
    const h = root.querySelector<HTMLElement>(".snd-host"),
      x = item(),
      s = x && detail(x).sending;
    if (!h || !s) return;
    h.innerHTML = sendChip(s, open) + (open ? sendMenu(s, "is-new") : "");
    // 訳したあとの幅で、横のはみ出しをずらす。上に入らなければ下に開く
    if (open)
      requestAnimationFrame(() => {
        const m = h.querySelector<HTMLElement>(".snd-menu");
        if (!m) return;
        if (m.getBoundingClientRect().top < scrollEl.getBoundingClientRect().top) m.classList.remove("is-up");
        keepInside(m, scrollEl);
      });
  }

  function decide(i: number): void {
    const x = item(),
      o = x && choices(x)[i];
    if (!x || !o || !canAct(x)) return;
    if (o.needsReply) {
      // 「自分で書く」などは、返答の欄を開く
      if (o.opens && o.id) openFor(x, o.id, o.opens);
      else purpose = null;
      mode = "reply";
      renderDock();
      return;
    }
    dock().querySelector(`.itm-go[data-opt="${i}"], .itm-op[data-row="${i}"]`)?.classList.add("is-flash");
    const plan = detail(x).proposal?.options.find((a) => a.id === o.id)?.event;
    const { request } = detail(x),
      option_id = o.id,
      item_id = x.id;
    const ready = o.sends ? shownDraft(x) : null,
      sent = press(`decide:${item_id}`);
    void settle(
      x,
      async () => {
        if (option_id === null) return store.call("mark_done", { item_id });
        if (request && request.answers.some((a) => a.option_id === option_id))
          return sent.send("answer_request", () => ({ item_id, request_id: request.id, option_id }));
        const recovery = detail(x).proposal?.options.find((o) => o.id === option_id)?.recovery;
        if (recovery?.kind === "retry") {
          const engine = detail(x).run?.choice.engine;
          const provider = engine && store.engine(engine);
          if (
            provider &&
            (["error", "not_installed"].includes(provider.state) ||
              provider.usage.some((u) => u.percent >= 100))
          )
            await store.call("check_engines", {});
        }
        if (recovery?.kind === "sign_in") {
          const engine = store.engine(recovery.engine);
          if (!engine) return null;
          await store.call("sign_in_engine", { engine_id: engine.id });
        }
        if (recovery?.kind === "schedule") {
          const out = await store.call("resume_run", { item_id, resume_at: recovery.at });
          return { ...out, undo: null };
        }
        if (recovery?.kind === "folder") {
          const path = (await once("folder", () => store.call("choose_folder", beside(recovery.path))))?.path;
          if (!path) return null;
          return sent.send("decide", () => ({
            item_id,
            option_id,
            draft_body: null,
            replacement_folder: path
          }));
        }
        const draft_body = ready && (await ready());
        if (ready && draft_body === null) return null;
        return sent.send("decide", () => ({ item_id, option_id, draft_body }));
      },
      { to: replyTo(x), engine: detail(x).run?.choice.engine, notice: plan ? eventNotice(plan) : undefined },
      160
    );
  }

  function openFor(x: ItemSummary, option: string, opens: "ask" | "comment"): void {
    purpose = { item: x.id, option, opens };
    if (opens !== "comment" || replyText(x).trim()) return;
    // コメントは、エージェントの最後の報告から書きはじめる
    const last = detail(x).messages.findLast((m) => m.author_kind === "agent" && (m.headline || m.body));
    setDraft(replyKey(x), { text: [last?.headline, last?.body].filter(Boolean).join("\n\n") });
  }
  // 送るのは、押したときに画面に出ていた下書きの文だけ。返ったものは、送る直前に呼ぶ（null なら、送るのをやめる）
  function shownDraft(x: ItemSummary): () => Promise<string | null> {
    const mine = edits.has(x.id),
      shown = draftOn(x);
    return async () => {
      // 見ているあいだに下書きが変わっていたら、送らずに新しい文を見せる。いちばん新しいと確かめられなければ、送らない。
      // 自分で直した文は、そのまま送る
      if (!mine && ((await store.confirm(x.id)).draft?.body ?? null) !== shown) {
        whenTyped(() => {
          if (item()?.id !== x.id) return;
          redrawDoc();
          flashDraft();
        });
        return null;
      }
      const body = shown?.trim();
      // 全部消した下書きを、残っている前の文で送らない
      if (!body) throw new Error("empty draft");
      return body;
    };
  }
  // 下書きの「送る」と ⌘↵。送る選択肢があればそれで決め、なければ、画面に出ている文で返信する。
  // 1つ目の選択肢が「送る」とは限らないので、代わりにそれを選ぶことはしない
  function sendDraft(): void {
    const x = item();
    if (!x || !canAct(x) || !detail(x).draft) return;
    const at = choices(x).findIndex((o) => o.sends);
    if (at >= 0) return decide(at);
    const ready = shownDraft(x),
      item_id = x.id,
      sent = press(`decide:${item_id}`);
    if (isAgent(x)) syncReplyPicker(x);
    const choice = isAgent(x) ? replyPicker.choice() : null;
    void settle(
      x,
      async () => {
        const body = await ready();
        return body === null ? null : sent.send("reply", () => ({ item_id, body, attachments: [], choice }));
      },
      replyAim(),
      160
    );
  }

  // 移っている途中の案件が出ても、ユーザーがほかを選んだことにはならない
  const placeNow = (): unknown[] => [isOpen() && askOpen, isOpen() ? wanted : null];
  // 決めたあとの知らせ。Z と O は、この案件へ戻る（ids：戻ったときに前後に動く並び）
  function toast(
    x: ItemSummary,
    status: string,
    ticket: Settled["undo"],
    recipient: Recipient,
    ids: string[],
    back?: () => void
  ): void {
    if (!ticket) return void notify(x.title, status);
    const { id: undo_id, until } = ticket;
    const remaining = until - Date.now();
    if (remaining <= 0) return;
    const undo = (): void => {
      // 取り消せると分かるまで、動いている途中の移動はやめない。待つあいだにほかを選んだら、そちらを残す
      const stay = here(placeNow);
      void once(`undo:${undo_id}`, () => store.call("undo", { undo_id })).then((out) => {
        if (!out) return;
        back?.();
        shown.close();
        whenTyped(() => {
          if (stay()) return onReopen(x.id, ids);
          // スレッドの画面で取り消したときは、もうこの案件が出ていることがある。戻した書きかけを、欄を開いて見せる
          if (!back || !isOpen() || renderedId !== x.id || putBackTo !== x.id) return;
          putBackTo = null;
          mode = "reply";
          renderDock();
        });
      }, undoFailed(x.title));
    };
    const { to, count } = recipient;
    const shown =
      remaining > TOAST_MS
        ? notify(
            recipient.notice ??
              (count === 0
                ? `Sending to ${to}`
                : count === 1
                  ? `Sending to ${to} and 1 other`
                  : `Sending to ${to} and ${count} others`),
            "",
            {
              button: '<button type="button" data-undo><kbd>Z</kbd>Undo</button>',
              until,
              countdown: true,
              wrap: true,
              line: true,
              undo
            }
          )
        : notify(x.title, status, {
            until,
            button:
              '<button type="button" data-undo><kbd>O</kbd>Open</button><button type="button" data-undo><kbd>Z</kbd>Undo</button>',
            line: true,
            undo,
            open: undo
          });
  }

  function openWhy(): void {
    const x = item();
    if (x && waits(x))
      askWhy(x.id, "why", (reason) => void settle(x, () => store.call("hide", { item_id: x.id, reason })));
  }

  const sendReply = (
    x: ItemSummary,
    sent: Press,
    choice: ReturnType<typeof replyPicker.choice> | null,
    given: (refs: Ref[]) => void
  ): Promise<OpOutput<"reply"> | null> =>
    sent.send("reply", (refs) => {
      given(refs);
      return {
        item_id: x.id,
        body: sent.text.trim(),
        attachments: toAttachments(refs),
        comments: toComments(refs),
        choice
      };
    });
  // 取り消した返信を、書きかけに戻す。そのあとに書いたものがあれば、その前に足す（同じ行のコメントは、あとのもの）
  function putBack(x: ItemSummary, { text, refs }: Written): void {
    const key = replyKey(x),
      now = draftOf(key),
      later = new Set(commentsOf(x.id).map(lineKey));
    setDraft(key, {
      text: [text, now.text].filter(Boolean).join("\n"),
      refs: [...refs.filter((r) => r.kind !== "comment" || !later.has(lineKey(r))), ...now.refs]
    });
    putBackTo = x.id;
  }
  // 返答をやめて、元の選択肢に戻る（書きかけは残す）
  function closeReply(): void {
    keepReply();
    const x = item();
    if (x && !replyText(x).trim()) setDraft(replyKey(x), { text: "" });
    replyMenu = false;
    replyTray = false;
    replyRec?.cancel();
    mode = "pill";
    renderDock();
  }

  // 返信の欄の「送る」
  function replyNow(): void {
    keepReply();
    const x = item();
    if (!x) return;
    // もう片づいたものに書き足していた。どうなったかだけを伝えて、文は残す
    if (!waits(x)) return void notify(x.title, x.ai_line ?? "Done");
    const why = purposeOf(x),
      empty = () => why !== "ask" && !replyText(x).trim() && !replyRefs().length && !isReading(replyKey(x));
    if (!canAct(x) || empty()) return;
    syncReplyPicker(x);
    const choice = why === "ask" || isAgent(x) ? replyPicker.choice() : null,
      option_id = why === "comment" ? purpose?.option : undefined;
    // 見えている欄に書いたコメントは、追加していなくても一緒に送る。全部消してあれば、そのコメントは外す
    const lines = [...paneEl.querySelectorAll<HTMLTextAreaElement>("[data-difin]")].filter((t) =>
      t.checkVisibility({ visibilityProperty: true })
    );
    for (const { dataset, value } of lines) {
      setComment(x.id, dataset.difin ?? "", value.trim());
      linesOf(x.id).delete(dataset.difin ?? "");
    }
    if (lines.length) renderPane(true);
    if (empty()) return renderDock(true);
    // 欄のメニューと聞き取りは、押したときに閉じる。待ったあとに開いているものは、あとから開いたもの
    if (replyMenu || replyTray || replyRec) {
      replyRec?.keep();
      replyMenu = replyTray = false;
      renderDock();
    }
    // 頼むだけなら、文がなくても送る
    const sent = press(
      { ...replyBox(x), filled: () => why === "ask" },
      { refs: replyRefs(), stay: here(look) }
    );
    let refs: Ref[] = [];
    // 人への返事は送ったら Done。エンジンへの返事は、作業が続くので In progress（別のエンジンなら、新しいスレッド）
    void settle(
      x,
      () =>
        option_id
          ? sent.send("decide", () => ({ item_id: x.id, option_id, draft_body: sent.text.trim() }))
          : sendReply(x, sent, choice, (given) => (refs = given)),
      why === "ask" ? { engine: choice?.engine } : replyAim(),
      0,
      sent.untouched,
      () => putBack(x, { text: sent.text, refs })
    );
  }

  // ---------- 音声 ----------
  // 本文側のマイク（下のトークボタンと Space）。相談のマイクとは別。相談が録音中なら、そちらはやめてから始める
  // Space は、相談のパネルにフォーカスがあるときだけ相談の録音になる
  function startVoice(click = false): void {
    const x = item();
    if (rec || !x) return;
    if (!click) eat.add(" ");
    if (!click && askOpen && document.activeElement?.closest?.(".itm-ask"))
      return askPanel.startRec({ hold: true });
    if (!waits(x)) return;
    if (askPanel.isRecording()) askPanel.stopRec(false);
    const t0 = Date.now();
    mode = "voice";
    const timer = window.setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      root.querySelectorAll<HTMLElement>("[data-vtime]").forEach((el) => {
        el.textContent = `0:${String(s).padStart(2, "0")}`;
      });
    }, 250);
    const id = x.id;
    const session = listen(
      { place: "reply", item_id: id },
      {
        button: () => dock().querySelector("[data-vsend]"),
        text: ({ fixed, draft }) => {
          if (!rec) return;
          rec.heard =
            fixed || draft
              ? `<div class="voice-heard" translate="no">${esc(fixed)}<i>${esc(draft)}</i></div>`
              : "";
          const target = dock();
          target.querySelector(".voice-heard")?.remove();
          target.insertAdjacentHTML("afterbegin", rec.heard);
          const heard = target.querySelector(".voice-heard");
          if (heard) heard.scrollTop = heard.scrollHeight;
        },
        cancel: () => {
          resetVoice();
          if (item()?.id === id) renderDock(true);
        },
        error: (problem) => voiceNotice(dock(), problem),
        done: (body, interrupted) => {
          const edit = rec?.edit || interrupted || !isAgent(x);
          resetVoice();
          if (item()?.id !== id || !waits(item())) return renderDock();
          if (edit) {
            setDraft(replyKey(x), { text: appendSpeech(replyText(x), body) });
            mode = "reply";
            renderDock();
            replyInput()?.classList.add("is-popin");
            return;
          }
          const sent = press(`voice:${id}`);
          void settle(x, () => sent.send("reply_by_voice", () => ({ item_id: id, body })), replyAim());
        }
      }
    );
    rec = { id, click, timer, session, edit: false, stopping: false, heard: "" };
    renderDock();
  }
  function resetVoice(): void {
    if (!rec) return;
    clearInterval(rec.timer);
    rec = null;
    mode = "pill";
  }
  function cancelVoice(): void {
    rec?.session.cancel();
  }
  function stopVoice(send: boolean): void {
    if (!rec) return;
    if (!send || item()?.id !== rec.id) return cancelVoice();
    if (rec.stopping) return;
    rec.stopping = true;
    clearInterval(rec.timer);
    rec.session.stop();
  }
  // 押したまま別の欄や検索へ移っても、離すまで文字にしない
  const eat = new Set<string>();
  document.addEventListener(
    "keydown",
    (e) => {
      if (!e.repeat) eat.delete(e.key);
      else if (eat.has(e.key)) e.preventDefault();
    },
    true
  );
  function editVoice(): void {
    if (!rec || rec.stopping) return;
    rec.edit = true;
    stopVoice(true);
  }

  // 答えの届かなかった決め方は、案件が判断待ちを離れたら終わり。戻ってきて同じことを選んでも、別のもの
  store.on(() =>
    tries.prune((key) => {
      const [kind = "", id] = key.split(":");
      return !["decide", "voice", "reply"].includes(kind) || waits(store.item(id));
    })
  );

  // ---------- 開く・閉じる ----------
  store.holds((id) => renderedId === id || wanted === id);
  async function enter(id: string, ids: string[], take?: () => Taken, fits?: () => boolean): Promise<Shown> {
    if (!store.item(id)) return "failed";
    // 開いた同じ押し方が、開いた案件を決めないように
    const done = onePress();
    list = ids.includes(id) ? ids : [id, ...ids];
    const shown = await show(id, fits).finally(done);
    if (shown !== "shown") return shown;
    const taken = take?.();
    reset();
    askOpen = !!taken?.asking;
    root.hidden = false;
    if (askOpen) {
      fit();
      askWidthNow();
    }
    onChrome({ show: true });
    const at = taken?.writing;
    if (taken) {
      replyPickFor = id;
      replyPicker.restore(taken.choice);
      if (at?.in === "reply") putBackTo = id;
    }
    render(true);
    // 書いていた続きから。1文字も、画面のキーにしない
    if (at?.in === "ask") askPanel.focus();
    const field = at?.in === "ask" ? askEl.querySelector<HTMLTextAreaElement>("[data-askin]") : replyInput();
    if (at) field?.setSelectionRange(at.from, at.to);
    return shown;
  }
  function exit(): void {
    // 進む（→）で戻れるように、まだ判断待ちなら、いまの案件と並びを渡す
    const x = item();
    const was = x && waits(x) ? { id: x.id, ids: [...list] } : null;
    if (x) saveDraft(x.id).catch(failed(x.title));
    leave();
    closeMenu();
    closeAsk();
    closeZoom();
    hideTip();
    paneIdx = null;
    full = false;
    layout();
    if (root.contains(document.activeElement)) blurActive();
    root.hidden = true;
    // 取りに行っている途中の答えで、もう一度開かないように
    newTurn();
    list = [];
    wanted = null;
    const shown = renderedId;
    renderedId = null;
    if (shown) store.release(shown);
    onExit(was);
  }
  function go(delta: number): void {
    const ids = order(),
      to = ids[ids.indexOf(wanted ?? "") + delta];
    if (acting || !to) return;
    list = ids;
    void show(to).then((shown) => shown === "shown" && render(true));
  }
  // 返信の相手とエンジン（送れなかったときの文に使う）
  const replyAim = (): Aim => {
    const x = item();
    if (!x) return {};
    return isAgent(x)
      ? { engine: replyPickFor === x.id ? replyPicker.engine : itemSource(x).engine }
      : { to: replyTo(x) };
  };

  // ---------- クリック ----------
  root.addEventListener("click", (e) => {
    const t = targetOf(e);
    if (!t) return;
    const cc = t.closest<HTMLElement>("[data-cc]")?.dataset.cc;
    if (cc) {
      const x = item();
      if (x) toggleCc(x, cc);
      return;
    }
    if (t.closest("[data-primenu]")) {
      menu = menu === "metapri" ? null : "metapri";
      return renderMenu(true);
    }
    if (t.closest(".itm-replywrap [data-ak-model]")) {
      keepReply();
      replyMenu = !replyMenu;
      replyTray = false;
      if (replyMenu) replyPicker.open();
      return renderDock();
    }
    // 返信欄の ＋・マイク・つけたもの（相談・新しいスレッドと同じ動き）
    if (t.closest(".itm-replywrap [data-ak-attach]")) {
      keepReply();
      replyTray = !replyTray;
      replyMenu = false;
      return renderDock();
    }
    const rar = t.closest<HTMLElement>(".itm-replywrap [data-ak-addref]");
    if (rar) {
      keepReply();
      const r = replyOpts[Number(rar.dataset.akAddref)];
      const x = item();
      if (x && replyText(x).endsWith("@")) setDraft(replyKey(x), { text: replyText(x).slice(0, -1) });
      const refs = replyRefs();
      if (r && !refs.some((q) => q.kind === r.kind && "id" in q && q.id === r.id)) setReplyRefs([...refs, r]);
      replyTray = false;
      return renderDock();
    }
    if (t.closest(".itm-replywrap [data-ak-addfile]")) {
      keepReply();
      replyTray = false;
      renderDock();
      return root.querySelector<HTMLElement>(".itm-replywrap [data-ak-file]")?.click();
    }
    const run = t.closest<HTMLElement>(".itm-replywrap [data-ak-unref]");
    if (run) {
      keepReply();
      const refs = replyRefs(),
        off = refs[Number(run.dataset.akUnref)],
        x = item();
      setReplyRefs(refs.filter((r) => r !== off));
      // 書き直している途中なら、その欄も閉じる（残すと、送るときにまた入る）
      if (x && off?.kind === "comment") linesOf(x.id).delete(lineKey(off));
      renderPane(true);
      return renderDock();
    }
    const rfl = t.closest<HTMLElement>(".itm-replywrap [data-ak-flash]");
    if (rfl) return flashPin(rfl.dataset.akFlash ?? "");
    const rln = t.closest<HTMLElement>(".itm-replywrap [data-ak-line]");
    if (rln) return flashLine(replyRefs()[Number(rln.dataset.akLine)]);
    if (t.closest(".itm-replywrap [data-ak-mic]")) {
      keepReply();
      const x = item();
      if (replyRec) return replyRec.stop();
      if (!x) return;
      replyTray = false;
      replyRec = dictate({ place: "reply", item_id: x.id }, replyInput, (reason) => {
        replyRec = null;
        if (reason === "typed") whenTyped(() => renderDock(true));
        else if (mode === "reply" && item()?.id === x.id) renderDock(reason === "cancel");
      });
      return renderDock();
    }
    if (replyTray && !t.closest(".itm-replywrap .ak-tray")) {
      keepReply();
      replyTray = false;
      renderDock();
    }
    if (replyMenu && t.closest(".itm-replywrap .ak-pop")) {
      if (replyPicker.click(t, true)) {
        keepReply();
        renderDock();
      }
      return;
    }
    if (t.closest(".itm-prihost .ak-menu")) return onMenuClick(e);
    // 下書きの「送る」の横：この相手への次からの返信を、どこまで任せるか
    const sh = t.closest<HTMLElement>(".snd-host"),
      sl = t.closest<HTMLElement>("[data-sendset]");
    if (sl) {
      const x = item(),
        lv = oneOf(
          SEND_LEVELS.map(([k]) => k),
          sl.dataset.sendset
        );
      const s = x && detail(x).sending;
      if (s && lv && lv !== s.level)
        void once("policy", () =>
          store
            .call("set_policy", {
              connector_id: s.connector_id,
              target: s.target,
              kind: "send_reply",
              level: lv
            })
            .then(() => store.load(x.id).catch(() => undefined))
        ).then(() => {
          // 待っているあいだに開き直したメニューは、そのまま
          if (item()?.id === x.id && !root.querySelector(".snd-menu")) renderSend(false);
        }, failed(x.title));
      return renderSend(false);
    }
    if (sh) return renderSend(!root.querySelector<HTMLElement>(".snd-menu"));
    if (root.querySelector<HTMLElement>(".snd-menu")) renderSend(false);
    if (t.closest(".itm-sendb")) return sendDraft();
    const o = t.closest<HTMLElement>("[data-opt]");
    if (o) return decide(Number(o.dataset.opt));
    // 下の選択肢の行：選んでいる行をもう一度押すと決める
    const rw = t.closest<HTMLElement>("[data-row]");
    if (rw) {
      const i = Number(rw.dataset.row),
        x = item();
      return x && i === selIdx(x) ? decide(i) : choose(i);
    }
    if (onLineClick(t)) return;
    // 成果物の中の操作（右のパネルでコメント中は、ピンを立てるほうが先）
    if (!(commenting && t.closest(".pane-canvas"))) {
      const x = item();
      const aid = t.closest<HTMLElement>("[data-aid]")?.dataset.aid ?? "";
      const cv = t.closest<HTMLElement>("[data-chartview]");
      if (cv) {
        artState(aid).view = cv.dataset.chartview === "table" ? "table" : "chart";
        return redrawDoc();
      }
      const pv = t.closest<HTMLElement>("[data-postvar]");
      if (pv && x) {
        e.stopPropagation();
        const index = Number(pv.dataset.postvar);
        return void store
          .call("pick_variant", { artifact_id: aid, index })
          .then(() => refetch(x.id), failed(x.title));
      }
      if (t.closest("[data-postnew]") && x) {
        const s = artState(aid);
        if (s.busy) return;
        s.busy = true;
        renderPane();
        // 作っているのが見えるように、少し待つ
        return void new Promise((done) => setTimeout(done, 1200))
          .then(() => store.call("make_another", { artifact_id: aid }))
          .catch(failed(x.title, { engine: itemSource(x).engine }))
          .finally(() => {
            s.busy = false;
            void refetch(x.id);
          });
      }
      const pm = t.closest<HTMLElement>("[data-phmode]");
      if (pm) {
        artState(aid).mode = pm.dataset.phmode === "slide" ? "slide" : "side";
        return renderPane();
      }
      const fd = t.closest<HTMLElement>("[data-fold]");
      if (fd) {
        const f = artState(aid).folded,
          k = Number(fd.dataset.fold);
        if (!f.delete(k)) f.add(k);
        return renderPane();
      }
      if (t.closest("[data-ext]")) return void notify("GitHub", "Opens in your browser");
      if (t.closest("[data-difmore]")) return;
      if (t.closest(".gen-row, [data-phpos]")) return;
    }
    const zm = t.closest<HTMLElement>("[data-zoom]");
    if (zm && !commenting) return openZoom(Number(zm.dataset.zoom));
    const zs = t.closest<HTMLElement>("[data-zoomstep]");
    if (zs) return openZoom((zoomIdx ?? 0) + Number(zs.dataset.zoomstep));
    if (t.closest("[data-zoomclose]")) return closeZoom();
    const ch = t.closest<HTMLElement>("[data-choose]");
    if (ch && !commenting) return choose(Number(ch.dataset.choose));
    if (t.closest("[data-pagemenu]")) {
      pageMenu = !pageMenu;
      return renderPane();
    }
    const pg = t.closest<HTMLElement>("[data-page]");
    if (pg) {
      page = Number(pg.dataset.page);
      pageMenu = false;
      return renderPane();
    }
    const pp = t.closest<HTMLElement>("[data-pane]");
    if (pp)
      return paneIdx === Number(pp.dataset.pane) && !isFull()
        ? closePane()
        : openPane(Number(pp.dataset.pane));
    if (t.closest("[data-closepane]")) return closePane();
    if (t.closest("[data-togglefull]")) return toggleFull();
    const dv = t.closest<HTMLElement>("[data-device]");
    if (dv) {
      device = oneOf(keysOf(DEVICE), dv.dataset.device) ?? device;
      return renderPane();
    }
    const cm = t.closest<HTMLElement>("[data-comment]");
    if (cm) {
      commenting = cm.dataset.comment === "1";
      return renderPane();
    }
    const tb = t.closest<HTMLElement>("[data-tab]");
    if (tb) {
      paneTab = tb.dataset.tab === "ask" ? "ask" : "art";
      if (paneTab === "ask" && !askOpen) return openAsk();
      layout();
      renderPane();
      if (askOpen) renderAsk();
      return;
    }
    if (commenting && t.closest(".pane-canvas")) {
      // 成果物の上を押したところにピンを立てて、その場所について相談する
      const canvas = need(paneEl, ".pane-canvas");
      const a = openArt();
      if (!a) return;
      const x = item();
      const c = canvas.getBoundingClientRect();
      const target = t.closest(".pane-pin") ? null : t;
      const el = target && target !== canvas && canvas.contains(target) ? target : null;
      const r = el?.getBoundingClientRect();
      const inside = (v: number): number => Math.max(0, Math.min(1, v));
      if (!x) return;
      const stay = here(look);
      const pg = pinPage(a);
      const frame = canvas.querySelector<HTMLIFrameElement>("iframe.pv-page");
      const u = inside((e.clientX - c.left) / c.width),
        v = inside((e.clientY - c.top) / c.height);
      const anchor = frame
        ? locate(frame, u, v)
        : Promise.resolve({
            path: el ? (pathOf(el, canvas) ?? []).join("/") : "",
            fx: r?.width ? inside((e.clientX - r.left) / r.width) : 0,
            fy: r?.height ? inside((e.clientY - r.top) / r.height) : 0
          });
      return void anchor
        .then(async (point) => {
          if (frame && (!frame.isConnected || pg !== page || !commenting || openArt()?.id !== a.id)) return;
          const { pins } = await store.call("add_pin", {
            artifact_id: a.id,
            page: pg,
            ...point,
            x: Math.max(1, Math.min(96, u * 100)),
            y: Math.max(3, Math.min(99, v * 100))
          });
          const known = new Set(detail(x).pins.map((p) => p.id));
          await store.load(x.id);
          if (item()?.id !== x.id) return;
          const p = pins.find((q) => !known.has(q.id)) ?? pins.at(-1);
          if (p) askPanel.addRef({ kind: "pin", id: p.id, n: p.n, label: pinLabel(a, p.page) });
          await typed();
          // 待っているあいだにほかのことを始めていたら、ピンとチップを足すだけにする
          if (item()?.id === x.id && stay()) {
            renderPane();
            openAsk({ stay: true });
          } else update();
        })
        .catch(failed(x.title));
    }
    if (t.closest("[data-ask]")) return askOpen ? closeAsk() : openAsk();
    if (t.closest("[data-closeask]")) return closeAsk();
    if (t.closest("[data-reply]")) {
      if (!waits(item())) return;
      purpose = null;
      mode = "reply";
      return renderDock();
    }
    if (t.closest(".itm-replywrap [data-ak-send]")) return replyNow();
    if (t.closest("[data-mic]")) return rec ? stopVoice(true) : startVoice(true);
    if (t.closest("[data-vsend]")) return stopVoice(true);
    if (t.closest("[data-vcancel]")) return stopVoice(false);
    if (t.closest("[data-vedit]")) return editVoice();
    if (t.closest("[data-done]")) return done();
    if (t.closest("[data-hide]")) return openWhy();
    if (past.click(t)) return;
    toggleBody(t);
  });

  const done = (): void => void settle(item(), (x) => store.call("mark_done", { item_id: x.id }));

  // ---------- キー ----------
  // メニューを開いているときは、内側のものから順に閉じるだけ
  onKeys("menu", (e) => {
    if (!isOpen() || e.key !== "Escape") return;
    e.preventDefault();
    if (replyMenu || replyTray) {
      keepReply();
      replyMenu = replyTray = false;
      renderDock();
    } else if (closeMenu()) return;
    else if (root.querySelector(".snd-menu")) renderSend(false);
    else if (!askPanel.closeMenu()) closePageMenu();
  });
  onKeys("screen", (e) => {
    if (!isOpen()) return;
    const typing = hits(e, FIELD);

    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      // 送るキーは、書いている欄のもの。下書きを送るのは、下書きの中か、どの欄にもいないときだけ
      const replying = hits(e, "[data-replyin]"),
        line = near(e, "[data-difin]")?.dataset.difin;
      if (typing && !replying && line === undefined && !near(e, "[data-draft]")) return;
      e.preventDefault();
      if (replying) replyNow();
      else if (line !== undefined) addByPress(line);
      else sendDraft();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const line = near(e, "[data-difin]")?.dataset.difin;
    if (line !== undefined) {
      const x = shownItem();
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        addByPress(line);
      } else if (e.key === "Escape" && x) closeLine(x, line);
      return;
    }
    if (hits(e, "[data-replyin]")) {
      if (e.key === "Escape") {
        e.preventDefault();
        if (replyRec) replyRec.cancel();
        else closeReply();
      } else if (isSendKey(e)) {
        // ボタンは、画像を読んでいるだけのあいだはまだ押せない。キーは受けて、読み終わりを待つ
        e.preventDefault();
        replyNow();
      }
      return;
    }
    if (typing) return;
    if (replyRec && e.key === "Escape") return replyRec.cancel();

    if (e.key === " ") {
      e.preventDefault();
      // 離したことが届かないまま（ほかのアプリへ移ったなど）録音が残っていたら、送らずにやめる
      if (!e.repeat && rec && !rec.click) stopVoice(false);
      else if (!e.repeat && askPanel.isHolding()) askPanel.stopRec(false);
      else if (!e.repeat) startVoice();
      return;
    }
    if (rec) {
      if (e.key === "Escape") stopVoice(false);
      else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        eat.add(e.key);
        editVoice();
      }
      return;
    }
    if (askPanel.isRecording()) {
      if (e.key === "Escape") askPanel.stopRec(false);
      return;
    }

    // 過去を読んでいて選択肢が見えていないあいだは、決めない。↵ で、いちばん新しいところへ戻る
    if (past.away && mode === "pill" && /^([1-9]|Enter|ArrowUp|ArrowDown)$/.test(e.key)) {
      if (e.key.startsWith("Arrow")) return;
      e.preventDefault();
      past.latest();
      return;
    }
    if (/^[1-9]$/.test(e.key)) {
      const n = Number(e.key) - 1,
        x = item();
      if (x && choices(x)[n]) {
        e.preventDefault();
        choose(n);
      }
      return;
    }
    // 大きく見ているときは ← → で見比べる
    if (zoomIdx !== null && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      openZoom(zoomIdx + (e.key === "ArrowRight" ? 1 : -1));
      return;
    }
    switch (e.key) {
      // Esc は内側から順に閉じる：（メニュー →）大きく見る絵 → 全画面 → 相談 → 成果物 → Inbox へ戻る
      case "Escape":
        if (zoomIdx !== null) closeZoom();
        else if (full) toggleFull();
        else if (askOpen) closeAsk();
        else if (paneIdx !== null) closePane();
        else exit();
        break;
      case "Enter": {
        e.preventDefault();
        // 返信を書いているあいだは、見えていない選択肢で決めない
        if (mode === "reply") {
          replyInput()?.focus();
          break;
        }
        const x = item();
        if (x) decide(selIdx(x));
        break;
      }
      case "a":
        e.preventDefault();
        if (askOpen) closeAsk();
        else openAsk();
        break;
      case "r":
        e.preventDefault();
        if (!waits(item())) break;
        purpose = null;
        mode = "reply";
        renderDock();
        break;
      case "e":
        done();
        break;
      case "x":
        openWhy();
        break;
      case "j":
        e.preventDefault();
        go(1);
        break;
      case "k":
        e.preventDefault();
        go(-1);
        break;
      // ↑↓ は下の選択肢を動かす（案件の行き来は J / K と上の矢印）
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        const x = item();
        const n = x ? selIdx(x) + (e.key === "ArrowDown" ? 1 : -1) : -1;
        if (x && choices(x)[n]) choose(n);
        break;
      }
      default:
        return;
    }
  });
  document.addEventListener("keyup", (e) => {
    eat.delete(e.key);
    if (e.key !== " ") return;
    if (rec && !rec.click) {
      e.preventDefault();
      stopVoice(true);
    } else if (askPanel.isHolding()) {
      e.preventDefault();
      askPanel.stopRec(true);
    }
  });

  // current：いま開いている案件（起動したとき前の画面に戻るため）
  return {
    open: (id, ids) => void enter(id, ids),
    takeOver: enter,
    exit,
    go,
    isOpen,
    done,
    current: () => (isOpen() ? renderedId : null),
    update
  };
}
