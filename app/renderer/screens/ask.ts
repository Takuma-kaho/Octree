// S02 案件の右パネル「Ask」（相談のサイドチャット）
// - 相談しても、エージェントには何も送らない（バトンは渡さない）
// - 見出しの帯はない。丸いボタンだけを会話の上に浮かせ、会話は上に行くほどうすくなる
//   左：新しいチャット、履歴（戻れるチャットがあるとき）。右：チャットをまるごと返信に付ける、閉じる
// - 1つのチャットは、作業の会話から枝分かれさせた1つの会話。だから、はじめは作業と同じモデルにしておく
// - 何を読んで答えるかは、はじめの画面の「Uses …」の1行で見せる
// - 考え中：ドットのくるくると「Thinking」（シマー）だけ
// - 答えは少しずつ流れて出る。表・数式・コード・出典・絵（直したあとの見た目）も出せる
//   答えの下はアイコンだけ（コピー・やり直し・返答の欄に入れる）。返答の案のカードは出さない
// - ＋（または @）：入力欄と同じ幅のトレイが、入力欄の後ろから重なって出る。ピン・成果物・画像をつけられる
// - モデル：すりガラスのポップアップ。左にプロバイダー、まん中にモデル、右に考える深さ、下に速さと許可
// - 答えている間は、送る（↑）の場所が ■（止める）になる。止めると、そこまでの文を残して ▶（続ける）。何か書けば ↑ に戻る
// - マイク：押すと赤くなって白い棒が振れる。もう一度押すと、聞き取った文が入力欄に入る（欄の形は変わらない）
// 会話そのもの（問い、答え、止めたところ）は裏が持つ。ここが持つのは、どこまで見せたかと、書きかけだけ
import type { AskTurn, ItemDetail, ItemSummary } from "@shared/model/item";
import { isRunning as isBusy, once, store } from "../store";
import { captureSegs, playSegs } from "../shell/seg";
import { dictate, type Dictation } from "../shell/voice";
import {
  modelLabel,
  ic,
  IC as BASE_IC,
  av,
  createModelPicker,
  pickByNumber,
  sendHtml,
  bindMotionCleanup,
  drawingLabel,
  genHtml,
  thinkHtml as thinkBox,
  streamIn,
  haltBtn
} from "../shell/agent-ui";
import { attachTo } from "../shell/attach";
import { draftBox, draftOf, setDraft } from "../shell/drafts";
import { copyText, esc, fieldAt, hits, inputAt, near, need, targetOf } from "../shell/dom";
import { failed } from "../shell/failure";
import { frontOf, onKeys } from "../shell/front";
import { fillField, keepFocus, paint, repaint, typed, whenTyped } from "../shell/paint";
import { isReading, press, type Box } from "../shell/send";
import { tries } from "../shell/tries";
import { here } from "../shell/turn";
import {
  composerHtml as composer,
  toAttachments,
  trayHtml as tray,
  viewHtml,
  type ArtRef,
  type ChatRef,
  type PinRef,
  type Ref
} from "../shell/composer";
import { markdown } from "../shell/markdown";
import { compactedLine } from "../shell/past";
import { isSendKey, timeLabel } from "../shell/prefs";
import { ATOMIC, SLOW, shownPart, unitEnds } from "./answer";

// 共通の部品（入力欄・モデル・考え中・流れて出る動き）は shell/agent-ui.ts。ここは相談だけのもの
const IC = {
  ...BASE_IC,
  close: ic('<path d="M4 4l8 8M12 4l-8 8"/>'),
  past: ic('<path d="M2.8 5.2A5.8 5.8 0 1 1 2.2 8M2.6 2.4v3h3"/><path d="M8 5v3.2l2.2 1.3"/>'),
  // 吹き出しから左（本文）へ
  give: ic(
    '<path d="M13.5 7.8c0 2.8-2.5 5-5.5 5-.9 0-1.8-.2-2.5-.5l-3 1.2 1-2.6c-.6-.9-1-2-1-3.1 0-2.8 2.5-5 5.5-5s5.5 2.2 5.5 5Z"/><path d="M10.4 7.8H5.9M7.6 6 5.8 7.8l1.8 1.8"/>'
  ),
  edit: ic('<path d="M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-2.7.7.7-2.7Z"/>'),
  copy: ic('<rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M3 10.5V3.5A1 1 0 0 1 4 2.5h7"/>'),
  ok: ic('<path d="M3.5 8.5l3 3 6-7"/>'),
  retry: ic('<path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3"/>'),
  reply: ic('<path d="M3 4v5a2 2 0 0 0 2 2h8M10 8l3 3-3 3"/>')
};

// refLabel：送ったあとのピンと成果物の名前。onUnref(ref)：送る前のチップを消した
export interface AskOptions {
  el: HTMLElement;
  // いま開いている案件と、その中身
  item: () => ItemSummary | undefined;
  headExtra: () => string;
  refOptions: () => (PinRef | ArtRef)[];
  refLabel: (kind: "pin" | "artifact", id: string) => string | undefined;
  // もうないピンを外し、番号を今のものに合わせる
  freshRefs: (refs: Ref[]) => Ref[];
  isShown: () => boolean;
  onClose: () => void;
  onPromote: (text: string, toDraft: boolean) => void;
  // チャットをまるごと、返信に付ける。人への返信には付けられないので、そのときは null
  attach: () => ((chat: ChatRef) => void) | null;
  onFlashPin: (id: string) => void;
  onUnref: (ref: Ref) => void;
}
export interface AskPanel {
  render: () => void;
  // 裏からできごとが届いたとき。変わったところだけを直す
  update: () => void;
  focus: () => void;
  startRec: (o?: { hold?: boolean }) => void;
  stopRec: (insert?: boolean, back?: boolean) => void;
  // 聞き取ったところまでを欄に残して、聞き取りをやめる
  keepRec: () => void;
  isRecording: () => boolean;
  isHolding: () => boolean;
  addRef: (r: Ref) => void;
  closeMenu: () => boolean;
  // ほかの案件へ移るとき。聞き取りとメニューをやめる（書きかけは残す）
  leave: () => void;
}
// 1往復ぶんの、見せ方の途中
interface Play {
  // 前に受け取ったもの。変わり方で、流すか、続きから出すかを決める
  last: AskTurn;
  // 出し終えたところ（文の数）。全部出ていれば Infinity
  at: number;
  // 流している途中の印。止めるか、続きから流し直すと入れ替わる
  run: object | null;
  timer: number;
  // fresh：次に描いたら流しはじめる
  fresh: boolean;
  streaming: boolean;
  // 絵を描いているところ・描き終えた
  revealing: boolean;
  revealed: boolean;
  // 出たときの動きを付けるのは、はじめの1回だけ
  shownMe: boolean;
  shownAi: boolean;
}
type MenuKey = "tray" | "model" | "past" | null;
// パネルは、案件（S02）とスレッド（S03）の横に1つずつある。会話は同じものなので、選んだモデルと、見せ方の途中も同じものを使う。
// 送る・読むのを待っているあいだに画面が替わったら、いま出ているほうを直す
const plays = new Map<string, Play>();
let picker: ReturnType<typeof createModelPicker>;
// いま選んでいるモデルが、どの案件のどのチャットのものか
let pickedFor = "";
const panels = new Set<{ fill: (id: string, text: string) => void; redraw: (id: string) => void }>();

export function initAsk({
  el,
  item,
  headExtra,
  refOptions,
  refLabel,
  freshRefs,
  isShown,
  onClose,
  onPromote,
  attach,
  onFlashPin,
  onUnref
}: AskOptions): AskPanel {
  const key = (x: ItemSummary): string => `ask:${x.id}`;
  let lastId: string | null = null;
  let menu: MenuKey = null;
  let shownMenu: MenuKey = null;
  let opts: (PinRef | ArtRef)[] = [];
  picker ??= createModelPicker(); // モデル・速さ・許可（新しいスレッドと同じ部品）
  let rec: { hold: boolean; session: Dictation } | null = null; // 聞き取り中：{ hold }（スペースを押している間だけなら hold）
  let popin = false; // 聞き取った文が入った直後だけ、入力欄をふわっとさせる

  const ask = (x: ItemSummary): ItemDetail["ask"] | undefined => store.detail(x.id)?.ask;
  const turns = (x: ItemSummary): AskTurn[] => ask(x)?.turns ?? [];
  // ほかのチャットで立てて、まだ送っていないピン。そのチャットに戻るまで、見せずに取っておく
  const isAway = (x: ItemSummary, r: Ref): boolean => {
    const d = store.detail(x.id);
    return r.kind === "pin" && !!d?.pins.some((p) => p.id === r.id && p.chat_id !== d.ask.chat_id);
  };
  const refsOf = (x: ItemSummary): Ref[] => freshRefs(draftOf(key(x)).refs).filter((r) => !isAway(x, r));
  const setRefs = (x: ItemSummary, refs: Ref[]): void =>
    setDraft(key(x), { refs: [...draftOf(key(x)).refs.filter((r) => isAway(x, r)), ...refs] });
  const textOf = (x: ItemSummary): string => draftOf(key(x)).text;
  const openFor = (id: string): boolean => item()?.id === id && isShown();
  // 見えている欄は、描いたときの案件のもの。次の案件を待っているあいだに書いた文も、そちらに残す
  let drawnFor: ItemSummary | null = null;
  const field = (): HTMLTextAreaElement | null => el.querySelector<HTMLTextAreaElement>("[data-askin]");
  const boxOf = (x: ItemSummary): Box => {
    const box = draftBox(key(x), ({ text }) => panels.forEach((p) => p.fill(x.id, text)));
    const kept = draftOf(key(x)).refs.filter((r) => isAway(x, r));
    return {
      ...box,
      read: () => ({ ...box.read(), refs: box.read().refs.filter((r) => !kept.includes(r)) }),
      write: (rest) => box.write({ ...rest, refs: [...kept, ...rest.refs] })
    };
  };
  const redraw = (id: string): void => panels.forEach((p) => p.redraw(id));
  panels.add({
    fill: (id, text) => drawnFor?.id === id && fillField(field(), text),
    redraw: (id) => whenTyped(() => openFor(id) && render(true))
  });
  // この画面で、押したあとに変わったら「触った」と見なすもの
  const look = (): unknown[] => [item()?.id, isShown(), menu, rec];

  // ---------- 見せ方を、届いたものに合わせる ----------
  function play(t: AskTurn): Play {
    let p = plays.get(t.id);
    if (!p) {
      // 前からある答えは、もう見たもの。流さずに全部出す
      p = {
        last: t,
        at: Infinity,
        run: null,
        timer: 0,
        fresh: false,
        streaming: false,
        revealing: false,
        revealed: t.state === "done",
        shownMe: t.state !== "answering",
        shownAi: t.state !== "answering"
      };
      plays.set(t.id, p);
    }
    return p;
  }
  function halted(p: Play): void {
    clearTimeout(p.timer);
    p.run = null;
    p.streaming = p.fresh = p.revealing = false;
  }
  function sync(x: ItemSummary): void {
    for (const t of turns(x)) {
      const p = play(t),
        was = p.last;
      if (was === t || (was.state === t.state && was.answer === t.answer && was.at === t.at)) continue;
      p.last = t;
      if (t.format === "markdown") {
        halted(p);
        continue;
      }
      if (t.state === "answering") {
        halted(p);
        p.revealed = false;
      } else if (t.state === "stopped") {
        halted(p);
        p.revealed = false;
      } else if (was.state === "answering") {
        // 見ていれば流す。見ていないあいだに届いた答えは、はじめから全部出しておく
        p.revealed = false;
        p.at = openFor(x.id) ? 0 : Infinity;
        p.streaming = p.fresh = p.at === 0;
      } else if (was.state === "stopped") {
        // 続きから。文が全部出ていたら、残りは絵だけ
        const from = unitEnds(was).length;
        p.at = from >= unitEnds(t).length ? Infinity : from;
        p.streaming = p.fresh = p.at !== Infinity;
      }
    }
  }

  // ---------- 描く ----------
  // 途中で止めた答えは、返答の欄には入れない。まだ何も出ていなければ、コピーもない
  const actsHtml = (t: AskTurn): string => {
    const cut = t.state === "stopped";
    return `<div class="ak-acts">${cut && !t.answer ? "" : `<button type="button" data-ak-copy="${esc(t.id)}" aria-label="Copy">${IC.copy}</button>`}<button type="button" data-ak-retry="${esc(t.id)}" aria-label="Retry">${IC.retry}</button>${cut ? "" : `<button type="button" data-ak-use="${esc(t.id)}" aria-label="Use as reply">${IC.reply}</button>`}</div>`;
  };

  // ---------- 止める・続ける ----------
  const isRunning = (t: AskTurn): boolean => {
    const p = play(t);
    return t.state === "answering" || p.streaming || (p.revealing && !p.revealed);
  };
  const running = (x: ItemSummary): AskTurn[] => turns(x).filter(isRunning);
  // 送る（↑）の場所に出すもの。動いていれば ■、最後の答えを止めていれば ▶
  function haltHtml(x: ItemSummary): string {
    if (running(x).length) return haltBtn(false, "ak-send", "data-ak-halt");
    return turns(x).at(-1)?.state === "stopped" ? haltBtn(true, "ak-send", "data-ak-halt") : "";
  }
  async function halt(x: ItemSummary): Promise<void> {
    const stay = here(look);
    const run = running(x),
      last = turns(x).at(-1);
    if (run.length) {
      // 先に画面を止めてから、見えていたところまでを裏に伝える
      const shown = run.map((t) => ({
        turn_id: t.id,
        shown_answer: t.state === "answering" ? "" : shownPart(t, play(t).at)
      }));
      run.forEach((t) => halted(play(t)));
      await Promise.all(shown.map((s) => store.call("stop_ask", s)));
    } else if (last?.state === "stopped") await store.call("resume_ask", { turn_id: last.id });
    whenTyped(() => {
      if (item()?.id !== x.id) return;
      sync(x);
      render(!stay());
      if (stay()) focus();
    });
  }
  // 描き直さずに、送るの場所だけを合わせる（文字を打っているとき・絵を描き始めたときと描き終えたとき）
  function syncSend(x: ItemSummary): void {
    const s = el.querySelector<HTMLElement>(".ak-tool .ak-send");
    if (!s) return;
    const has = !!textOf(x).trim() || refsOf(x).length > 0;
    const html = (has ? "" : haltHtml(x)) || sendHtml(has);
    const t = document.createElement("template");
    t.innerHTML = html;
    const next = t.content.firstElementChild;
    // 同じものなら触らない（押している途中で入れ替わると、押したことにならないため）
    if (
      next &&
      next.className === s.className &&
      next.innerHTML === s.innerHTML &&
      next.hasAttribute("disabled") === s.hasAttribute("disabled")
    )
      return;
    s.outerHTML = html;
  }

  // HTML として出してよいのは、裏が持っている見本の答えだけ。本物のエンジンの答えは、文として出す
  const answerHtml = (t: AskTurn): string => (t.format === "demo_html" ? t.answer : markdown(t.answer));
  function turnHtml(t: AskTurn, last: boolean): string {
    const p = play(t);
    const me = p.shownMe ? "" : " is-new",
      ai = p.shownAi ? "" : " is-new";
    p.shownMe = p.shownAi = true;
    const refs = t.attachments
      .map((a) =>
        viewHtml(a, a.kind === "pin" || a.kind === "artifact" ? refLabel(a.kind, a.src ?? "") : undefined)
      )
      .join("");
    const head = `<div class="ak-who">${av(t.engine)}<b>${esc(modelLabel(t.engine, t.model))}</b></div>`;
    const body = t.answer
      ? `<div class="ak-md"${t.format === "markdown" ? ' translate="no"' : ""}>${answerHtml(t)}</div>`
      : "";
    const compacting = t.compaction === "running",
      compacted = t.compaction && !compacting ? compactedLine(t.compaction === "failed") : "";
    return `<div class="ak-me${me}">${refs ? `<div class="ak-atts">${refs}</div>` : ""}${t.question ? `<div class="ak-bub" translate="no">${esc(t.question)}</div>` : ""}</div>${compacted}${
      t.state === "answering"
        ? `<div class="ak-ai${ai}" data-turn="${esc(t.id)}">${head}${body}${compacting ? thinkBox("Compacting") : body ? "" : thinkBox()}</div>`
        : `<div class="ak-ai${ai}${last ? " is-last" : ""}" data-turn="${esc(t.id)}">${head}${body}${t.state === "stopped" ? `<div class="ak-cut">${esc(t.failure ?? "Stopped")}</div>` : ""}${p.streaming ? "" : actsHtml(t)}</div>`
    }`;
  }

  function headHtml(x: ItemSummary): string {
    const { chats = [], chat_id = null } = ask(x) ?? {},
      back = chats.some((c) => c.id !== chat_id),
      open = menu === "past";
    const round = (attr: string, name: string, icon: string, tip = name): string =>
      `<button type="button" class="ak-round" ${attr} aria-label="${name}" data-tip="${tip}" data-tip-below>${icon}</button>`;
    const history = back
      ? `<span class="ak-past"><button type="button" class="ak-round${open ? " is-on" : ""}" data-ak-past aria-label="History" aria-haspopup="menu" aria-expanded="${open}"${open ? "" : ' data-tip="History" data-tip-below'}>${IC.past}</button>${
          open
            ? `<div class="ak-menu${shownMenu === "past" ? "" : " is-new"}" role="menu">${chats
                .map(
                  (c) =>
                    `<button type="button" class="ak-mi" role="menuitemradio" aria-checked="${c.id === chat_id}" data-ak-chat="${esc(c.id)}">${av(c.engine)}<span class="tx" translate="no" data-full>${esc(c.title)}</span>${c.id === chat_id ? '<span class="chk">✓</span>' : `<span class="end">${timeLabel(c.at)}</span>`}</button>`
                )
                .join("")}</div>`
            : ""
        }</span>`
      : "";
    const give =
      attach() && turns(x).some((t) => t.answer && t.state !== "answering")
        ? round("data-ak-give", "Attach", IC.give)
        : "";
    return `<div class="ask-h">${headExtra()}${round("data-ak-new", "New conversation", IC.edit, "New")}${history}<span class="grow"></span>${give}${round("data-closeask", "Close", IC.close)}</div>`;
  }

  function emptyHtml(x: ItemSummary): string {
    const { reads = "", suggestions = [] } = ask(x) ?? {};
    return `<div class="ak-empty"><b>Ask about this item</b>${reads ? `<span class="ak-uses">Uses ${reads.split("、").map(esc).join(" · ")}</span>` : ""}<div class="ak-chips">${suggestions.map((c) => `<button type="button" data-ak-chip>${esc(c)}</button>`).join("")}</div></div>`;
  }

  // ＋ のトレイ（共通の部品）。参照（ピン・成果物）とファイル
  function trayHtml(anim: boolean): string {
    opts = refOptions();
    return tray({ refs: opts, anim });
  }

  function composerHtml(x: ItemSummary): string {
    const anim = menu !== shownMenu;
    shownMenu = menu;
    if (!menu) picker.close();
    return composer({
      input: "data-askin",
      text: textOf(x),
      placeholder: "Ask about this…",
      refs: refsOf(x),
      rec: !!rec,
      tray: menu === "tray" ? trayHtml(anim) : "",
      trayOn: menu === "tray",
      picker,
      modelOn: menu === "model",
      anim,
      halt: haltHtml(x)
    });
  }

  // 別の案件に移ったら、メニューと聞き取りをやめる
  function syncItem(): void {
    const x = item();
    if (x && x.id !== lastId) {
      lastId = x.id;
      menu = null;
      dropRec();
    }
    if (x) syncPicker(x);
  }
  // はじめは、作業と同じモデル（同じエンジンでないと、作業の会話から枝分かれできない）。前のチャットに戻ったら、そこで使っていたもの
  function syncPicker(x: ItemSummary): void {
    const chat = ask(x)?.chat_id;
    if (chat === undefined || pickedFor === `${x.id}:${chat}`) return;
    pickedFor = `${x.id}:${chat}`;
    const last = turns(x).at(-1),
      { default_model } = store.data.settings;
    // いま聞いたばかりの、新しいチャット。選んだままにする
    if (last && last.engine === picker.engine && last.model === picker.model) return;
    const work = store.detail(x.id)?.run?.choice;
    if (last) picker.start({ ...(work ?? default_model), engine: last.engine, model: last.model });
    else picker.start(work && store.engine(work.engine)?.enabled ? work : default_model);
  }

  // quiet：できごとで描き直すとき。入力欄と、流れている途中の文は触らない
  function render(quiet = false): void {
    const x = item();
    if (!x) return;
    syncItem();
    sync(x);
    drawnFor = x;
    const log = turns(x);
    const active = document.activeElement;
    const hadFocus = !!active && el.contains(active) && active.matches("[data-askin]");
    const prev = captureSegs(el);
    const box0 = el.querySelector<HTMLElement>(".ak-msgs");
    const atEnd = !box0 || box0.scrollHeight - box0.scrollTop - box0.clientHeight < 60;
    const top = box0?.scrollTop ?? 0;
    const html = `
      ${headHtml(x)}
      <div class="ak-msgs">${log.length ? log.map((t, i) => turnHtml(t, i === log.length - 1)).join("") : emptyHtml(x)}</div>
      ${composerHtml(x)}`;
    if (quiet)
      keepFocus(el, () => {
        repaint(el, html);
        // 送ったあとなど、前に描いた文と同じでも、見えている文が違うことがある
        fillField(field(), textOf(x));
      });
    else paint(el, html);
    playSegs(el, prev);
    hydrateGen(x);
    const box = need(el, ".ak-msgs");
    box.scrollTop = quiet && !atEnd ? top : box.scrollHeight;
    const t = field();
    if (t) {
      fit(t);
      if (popin) {
        popin = false;
        t.classList.add("is-popin");
      }
    }
    picker.afterRender(el);
    if (quiet) syncSend(x);
    else if (hadFocus) focus();
    log.forEach((turn) => {
      const p = play(turn);
      // 描き直したときは、流している途中のものも続きから流す
      if (!p.fresh && (quiet || !p.streaming)) return;
      p.fresh = false;
      const node = answerEl(turn.id);
      if (node) void playIn(node, turn, x.id);
      else p.streaming = false;
    });
  }
  function toEnd(): void {
    const box = need(el, ".ak-msgs");
    box.scrollTop = box.scrollHeight;
  }
  const answerEl = (id: string): HTMLElement | null =>
    el.querySelector<HTMLElement>(`.ak-ai[data-turn="${CSS.escape(id)}"] .ak-md`);

  function fit(t: HTMLElement): void {
    t.style.height = "auto";
    t.style.height = `${Math.min(140, t.scrollHeight)}px`;
  }

  // すぐに移す。少しでも遅れると、続けて押した Esc が、欄ではなく画面を閉じる
  function focus(): void {
    const t = field();
    if (!t) return;
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  }

  // ---------- 答え ----------
  async function playIn(node: HTMLElement, t: AskTurn, id: string): Promise<void> {
    const p = play(t);
    const run = (p.run = {});
    await streamIn(node, {
      atomic: ATOMIC,
      slow: SLOW,
      scroller: el.querySelector<HTMLElement>(".ak-msgs"),
      from: p.at,
      onStep: (n) => {
        if (p.run === run) p.at = n;
      },
      alive: () => p.run === run
    });
    if (p.run !== run) return; // 止めた。または、描き直して続きから流している
    p.run = null;
    p.streaming = false;
    p.at = Infinity;
    // 流すために細かく分けた文を、もとの形に戻す
    node.innerHTML = answerHtml(t);
    // 出たときの動きは、とっくに終わっている。印が残っていると、次に描き直したときの形とずれる
    const ai = node.closest(".ak-ai");
    [ai, ai?.previousElementSibling].forEach((x) => x?.classList.remove("is-new"));
    if (openFor(id)) render(true);
  }

  // 「直したらどう見える？」の絵：ドットがきらめいてから、まるく広がって見える
  function hydrateGen(x: ItemSummary): void {
    const done = `${IC.ok}<span>Preview · not applied yet</span>`;
    el.querySelectorAll<HTMLElement>(".ak-gen").forEach((g) => {
      const id = g.closest<HTMLElement>(".ak-ai")?.dataset.turn;
      const t = turns(x).find((y) => y.id === id);
      if (!t) return;
      const p = play(t);
      const fields = (g.dataset.fields || "").split("|").filter(Boolean);
      const lab = p.revealed ? done : t.state === "stopped" ? "<span>Stopped</span>" : drawingLabel();
      if (!g.firstElementChild)
        g.innerHTML = genHtml(
          `<h5>${esc(g.dataset.title || "")}</h5>${fields.map((f) => `<div class="f${f.startsWith("+") ? " is-new" : ""}">${esc(f.replace(/^\+/, ""))}<span></span></div>`).join("")}${g.dataset.button ? `<div class="b">${esc(g.dataset.button)}</div>` : ""}`,
          lab
        );
      if (p.revealed) {
        // もう片方のパネルで描き終わっていたら、ここの札も直す
        if (g.classList.contains("is-revealed")) return;
        g.classList.add("is-revealed");
        need(g, ".lab").innerHTML = done;
      } else if (t.state === "stopped") g.classList.add("is-stopped");
      else if (!p.streaming && !p.revealing) {
        p.revealing = true;
        syncSend(x);
        p.timer = window.setTimeout(() => {
          p.revealed = true;
          if (!openFor(x.id)) return redraw(x.id);
          syncSend(x);
          const g2 = answerEl(t.id)?.querySelector<HTMLElement>(".ak-gen");
          if (!g2) return;
          g2.classList.add("is-revealed");
          need(g2, ".lab").innerHTML = done;
        }, 2400);
      }
    });
  }

  // 断られたら、書いた文はそのまま残る
  // from：欄に書いた文か、例の問いか、やり直す答えか。待ったあとで、文をくらべて決めない
  function send(from: "field" | { chip: string } | { again: AskTurn }): void {
    const x = item();
    if (!x) return;
    const box = key(x),
      again = typeof from === "object" && "again" in from ? from.again : null,
      isField = from === "field";
    if (isBusy(box) || (isField && !textOf(x).trim() && !refsOf(x).length && !isReading(box))) return;
    const choice = picker.choice();
    // メニューと聞き取りは、押したときに閉じる。待ったあとに開いているものは、あとから開いたもの
    if (menu || rec) {
      menu = null;
      rec?.session.keep();
      render();
    }
    const stay = here(look);
    const sent = isField
      ? press(boxOf(x), { refs: refsOf(x), stay })
      : press(again ? `${box}:${again.id}` : `${box}:chip`, { stay });
    const question = isField ? sent.text.trim() : again ? again.question : "chip" in from ? from.chip : "";
    void once(box, () =>
      sent.send("ask", (refs) => ({
        item_id: x.id,
        question,
        attachments: toAttachments(refs),
        choice,
        replace_turn_id: again?.id ?? null
      }))
    ).then(
      (out) => {
        if (!out) return;
        const p = plays.get(out.turn.id);
        if (again && p) p.shownAi = false;
        whenTyped(() => {
          if (!openFor(x.id)) return redraw(x.id);
          // できごとのほうが先に届いて、もう出ているときは、丸ごと描き直さない（出たときの動きが切れるため）
          const drawn = !again && !!p?.shownMe;
          render(drawn || !sent.untouched());
          if (drawn) toEnd();
        });
      },
      failed(x.title, { engine: choice.engine })
    );
  }

  function addRef(r: Ref | undefined): void {
    const x = item();
    if (!r || !x) return;
    const refs = refsOf(x);
    if ((r.kind === "pin" || r.kind === "artifact") && refs.some((k) => k.kind === r.kind && k.id === r.id))
      return;
    setRefs(x, [...refs, r]);
  }
  async function addFiles(files: Iterable<File> | null | undefined): Promise<void> {
    const x = item();
    if (!x) return;
    // 読んでいるあいだにほかへ移っても、つけた欄に入れる
    const box = key(x),
      stay = here(look);
    await attachTo(box, files, (add) => {
      setDraft(box, { refs: [...draftOf(box).refs, ...add] });
      whenTyped(() => {
        if (!openFor(x.id)) return redraw(x.id);
        render(true);
        if (stay()) focus();
      });
    });
  }
  function stripAt(): void {
    const x = item();
    if (x && textOf(x).endsWith("@")) setDraft(key(x), { text: textOf(x).slice(0, -1) });
  }

  // 相談の結論を、返答の欄に入れる（下書きのある案件は、下書きを書きかえる）
  function useAsReply(turn_id: string): void {
    const x = item();
    if (!x) return;
    const stay = here(look);
    // 待っているあいだにほかの欄に書きはじめていたら、その文を上書きしない
    store.call("use_as_reply", { turn_id }).then(({ body, target }) => {
      if (openFor(x.id) && stay()) onPromote(body, target === "draft");
    }, failed(x.title));
  }

  // ---------- 聞き取り（入力欄の形は変えない） ----------
  function startRec({ hold = false }: { hold?: boolean } = {}): void {
    const x = item();
    if (rec || !x) return;
    menu = null;
    const session = dictate({ place: "ask", item_id: x.id }, field, (reason) => {
      rec = null;
      if (item()?.id !== x.id || !isShown()) return;
      popin = reason === "done";
      whenTyped(() => render(reason !== "done"));
      if (reason === "done") focus();
    });
    rec = { hold, session };
    render();
  }
  function dropRec(): void {
    rec?.session.cancel();
  }
  function stopRec(insert = true, back = true): void {
    if (!rec) return;
    if (insert) rec.session.stop();
    else {
      dropRec();
      if (back) focus();
    }
  }

  // ---------- チャットを替える ----------
  // chat：戻るチャット。null なら新しいチャット。前のものは履歴に残り、答えの途中なら、裏で書き続ける
  // 書きかけの文は、どのチャットの問いにもできるので、欄に残す
  function turnTo(x: ItemSummary, chat: string | null): void {
    menu = null;
    if (isBusy(key(x)) || (chat !== null && chat === ask(x)?.chat_id)) return render();
    render();
    const stay = here(look);
    void once(key(x), () =>
      chat === null
        ? store.call("reset_ask", { item_id: x.id })
        : store.call("open_ask_chat", { item_id: x.id, chat_id: chat })
    ).then(async (out) => {
      if (!out) return;
      await typed();
      // 欄に残した文も、例の問いも、次に送ったら別のチャットの問い
      tries.forget(key(x));
      tries.forget(`${key(x)}:chip`);
      // 裏はもう替えた。取り直せなくても、できごとで描き直される
      await store.load(x.id).catch(() => {});
      whenTyped(() => {
        if (!openFor(x.id)) return;
        render(!stay());
        toEnd();
        if (stay()) focus();
      });
    }, failed(x.title));
  }

  // ---------- 操作 ----------
  el.addEventListener("click", (e) => {
    const t = targetOf(e);
    const x = item();
    if (t?.closest("[data-closeask]")) {
      if (menu) {
        menu = null;
        render();
      }
      return onClose();
    }
    if (!t || !x) return;
    if (t.closest("[data-ak-new]")) return turnTo(x, null);
    if (t.closest("[data-ak-past]")) {
      menu = menu === "past" ? null : "past";
      return render();
    }
    const pc = t.closest<HTMLElement>("[data-ak-chat]");
    if (pc) return turnTo(x, pc.dataset.akChat ?? null);
    if (t.closest("[data-ak-give]")) {
      const { chats = [], chat_id } = ask(x) ?? {},
        chat = chats.find((c) => c.id === chat_id);
      menu = null;
      return chat && attach()?.({ kind: "chat", id: chat.id, label: chat.title });
    }
    const ch = t.closest<HTMLElement>("[data-ak-chip]");
    // 訳した文字ではなく、もとの問いを送る
    if (ch) {
      const chip = ask(x)?.suggestions[[...(ch.parentElement?.children ?? [])].indexOf(ch)];
      return chip ? send({ chip }) : undefined;
    }
    if (t.closest("[data-ak-send]")) return send("field");
    if (t.closest("[data-ak-halt]")) return void once(`halt:${x.id}`, () => halt(x)).catch(failed(x.title));
    if (t.closest("[data-ak-mic]")) return rec ? stopRec(true) : startRec();
    if (t.closest("[data-ak-attach]")) {
      menu = menu === "tray" ? null : "tray";
      return render();
    }
    if (t.closest("[data-ak-model]")) {
      menu = menu === "model" ? null : "model";
      picker.open();
      return render();
    }
    if (picker.click(t, menu === "model")) return render();
    const ar = t.closest<HTMLElement>("[data-ak-addref]");
    if (ar) {
      addRef(opts[Number(ar.dataset.akAddref)]);
      stripAt();
      menu = null;
      render();
      return focus();
    }
    if (t.closest("[data-ak-addfile]")) {
      menu = null;
      render();
      return el.querySelector<HTMLElement>("[data-ak-file]")?.click();
    }
    const ur = t.closest<HTMLElement>("[data-ak-unref]");
    if (ur) {
      const refs = refsOf(x),
        [r] = refs.splice(Number(ur.dataset.akUnref), 1);
      setRefs(x, refs);
      if (r) onUnref(r);
      return render();
    }
    const fl = t.closest<HTMLElement>("[data-ak-flash]");
    if (fl) return onFlashPin(fl.dataset.akFlash ?? "");
    const cp = t.closest<HTMLElement>("[data-ak-copy]");
    if (cp) {
      void copyText(answerEl(cp.dataset.akCopy ?? "")?.innerText || "").then(() => {
        cp.innerHTML = IC.ok;
        setTimeout(() => {
          cp.innerHTML = IC.copy;
        }, 1200);
      }, failed(x.title));
      return;
    }
    const rt = t.closest<HTMLElement>("[data-ak-retry]");
    if (rt) {
      const again = turns(x).find((y) => y.id === rt.dataset.akRetry);
      return again ? send({ again }) : undefined;
    }
    const us = t.closest<HTMLElement>("[data-ak-use]");
    if (us) return useAsReply(us.dataset.akUse ?? "");
    if (menu && !t.closest(".ak-tray, .ak-pop, .ak-menu")) {
      menu = null;
      render();
    }
  });

  // 外を押したら、メニューを閉じる（押したボタンが描き直しで消えていても、通り道で判断する）
  document.addEventListener("click", (e) => {
    if (menu && !e.composedPath().includes(el)) {
      menu = null;
      render();
    }
  });

  // モデルのポップアップを開いているとき：⌘1〜3 で一覧の上から選ぶ
  onKeys("menu", (e) => {
    if (menu === "model") pickByNumber(e, el);
  });

  el.addEventListener("input", (e) => {
    const t = fieldAt(e, "input, textarea");
    const x = item();
    if (!t) return;
    if (t.matches("[data-askin]") && drawnFor) setDraft(key(drawnFor), { text: t.value });
    if (!x) return;
    if (t.matches("[data-askin]")) {
      fit(t);
      syncSend(x);
      if (e instanceof InputEvent && e.inputType === "insertText" && e.data === "@") {
        menu = "tray";
        return render();
      }
      // 「@」を文字として書き続けたら、トレイは要らない（開いているあいだは送れないので、閉じておく）
      if (menu === "tray")
        whenTyped(() => {
          menu = null;
          render(true);
        });
      return;
    }
    picker.input(t, el);
  });

  bindMotionCleanup(el);

  el.addEventListener("change", (e) => {
    const t = inputAt(e, "[data-ak-file]");
    if (!t) return;
    void addFiles(t.files);
  });

  el.addEventListener("paste", (e) => {
    if (!hits(e, "[data-askin]")) return;
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void addFiles(files);
  });

  el.addEventListener("dragover", (e) => {
    const c = near(e, "[data-ak-comp]");
    if (!c) return;
    e.preventDefault();
    c.classList.add("is-drag");
  });
  el.addEventListener("dragleave", (e) => near(e, "[data-ak-comp]")?.classList.remove("is-drag"));
  el.addEventListener("drop", (e) => {
    const c = near(e, "[data-ak-comp]");
    if (!c) return;
    e.preventDefault();
    c.classList.remove("is-drag");
    void addFiles(e.dataTransfer?.files);
  });

  el.addEventListener("keydown", (e) => {
    const at = frontOf(e);
    if (at !== "screen" && at !== "menu") return;
    if (hits(e, "[data-ak-mq]") && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      menu = null;
      render();
      focus();
      return;
    }
    const t = fieldAt(e, "[data-askin]");
    if (!t) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (rec) stopRec(false);
      else if (menu) {
        menu = null;
        render();
      } else onClose();
    } else if (at === "screen" && isSendKey(e)) {
      e.preventDefault();
      send("field");
    }
  });

  return {
    render: () => render(),
    update: () => whenTyped(() => isShown() && render(true)),
    focus,
    startRec,
    stopRec,
    keepRec: () => rec?.session.keep(),
    isRecording: () => !!rec,
    isHolding: () => !!rec?.hold,
    addRef(r: Ref) {
      syncItem();
      addRef(r);
    },
    closeMenu() {
      if (!menu) return false;
      menu = null;
      render();
      return true;
    },
    leave() {
      dropRec();
      menu = null;
    }
  };
}
