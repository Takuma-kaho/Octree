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
import { ITEMS, priOf, PROJECTS, SOURCES, type Item, type ItemState, type PriKey } from "../data/demo";
import {
  DETAILS,
  type Art,
  type AskData,
  type ChoicesArt,
  type CompareArt,
  type Detail,
  type FormArt,
  type OpenableArt,
  type PhotosArt,
  type PostArt,
  type Turn
} from "../data/demo-detail";
import { sourceMark } from "../shell/sidebar-nav";
import { initAsk, type AskPanel } from "./ask";
import { bindSash, readWidth, writeWidth } from "../shell/sash";
import { captureSegs, playSegs } from "../shell/seg";
import { projMark } from "../shell/project-mark";
import { learnFromHide, learnFromPriority } from "../data/demo-settings";
import { isSendKey, timeLabel, prefs } from "../shell/prefs";
import { PRI_NAME, PRI_ORDER, priBars, priMenu, projMenu } from "../shell/pri-menu";
import {
  createModelPicker,
  PROVIDERS,
  DEFAULT_EFFORT,
  keepInside,
  type ProviderKey
} from "../shell/agent-ui";
import { esc, fieldAt, hits, inputAt, keysOf, must, near, need, oneOf, targetOf } from "../shell/dom";
import {
  composerHtml as composer,
  trayHtml as tray,
  fitInput,
  imageRefs,
  type ArtRef,
  type PinRef,
  type Ref
} from "../shell/composer";
import { HEARD } from "../data/demo-thread";
import { countSent, SEND_LEVELS, sendChip, sendMenu, setSendLevel } from "../shell/sending";
import {
  mockShot,
  photo,
  postImage,
  POST_LOOKS,
  diffHtml,
  barsHtml,
  planHtml,
  type ChartView
} from "./artifacts";

const ago = (m: number): string => timeLabel(m, { suffix: " ago" });
// 列の幅（px）。CLOSE_DRAG：最小幅からさらにこれだけ引くと、その列を閉じる（左サイドバーと同じ）
const COLS = {
  DOC: { DEFAULT: 380, MIN: 320, MAX: 680 },
  PANE_MIN: 400,
  ASK: { DEFAULT: 340, MIN: 300, MAX: 600 },
  CLOSE_DRAG: 110,
  STEP: 10
};
// 並べきれないときの決まり（fit）：本文＋成果物が入らない → 成果物を全画面に。成果物＋相談が入らない → タブで切り替え。
// 本文＋相談が入らない → 相談を本文の上に重ねる。ドラッグで広げた幅も、狭くなったら入る幅まで縮める
const SASH_W = 8;
const OVERLAY_DOC = 340; // 相談を横に並べるとき、本文に残したい幅
const KEY_DOC = "octree.item-doc-width.v1";
const KEY_ASK = "octree.item-ask-width.v1";

const ICON = {
  reply:
    '<svg viewBox="0 0 16 16"><path d="M13.5 7.8c0 2.8-2.5 5-5.5 5-.9 0-1.8-.2-2.5-.5l-3 1.2 1-2.6c-.6-.9-1-2-1-3.1 0-2.8 2.5-5 5.5-5s5.5 2.2 5.5 5Z"/></svg>',
  ask: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.8"/><path d="M6.4 6.4a1.7 1.7 0 1 1 2.4 1.6c-.5.2-.8.6-.8 1.1v.3"/><circle cx="8" cy="11.3" r=".5" fill="currentColor"/></svg>',
  done: '<svg viewBox="0 0 16 16"><path d="M1.8 8.6 4.5 11.2 9.6 5"/><path d="M7.6 10.6l.6.6 5.1-6.2"/></svg>',
  hide: '<svg viewBox="0 0 16 16"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z"/><circle cx="8" cy="8" r="1.8"/><path d="M3 13 13 3"/></svg>',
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
// 録音中の帯。スペース長押しなら「離して送る」、マイクのボタンで始めたら「押して送る」。Edit（R）なら送らずに、聞き取った文を返信の欄に入れる
const vside = (attr: string, name: string, key: string, d: string): string =>
  `<button type="button" class="voice-side" ${attr} aria-label="${name}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg><span>${name}</span> <kbd>${key}</kbd></button>`;
const voiceBar = (click: boolean): string =>
  `<div class="voice-bar">${vside("data-vcancel", "Cancel", "esc", "M4 4l8 8M12 4l-8 8")}<button type="button" class="voice-rec" data-vsend>${wave()}<span class="lb">${click ? "Click to send" : "Release to send"}</span><span class="voice-time" data-vtime>0:00</span></button>${vside("data-vedit", "Edit", "R", "M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-2.7.7.7-2.7Z")}</div>`;

// ---------- 成果物（本文の中） ----------
// 成果物ごとの見え方。view：グラフか表か。v：選んでいる画像の案。made：作った案の数。mode：写真の比べ方。folded：たたんだファイル
interface ArtState {
  id: number;
  view: ChartView;
  v: number;
  made: number;
  mode: "side" | "slide";
  // 重ねてくらべるつまみの位置（%）
  pos: number;
  folded: Set<number>;
  busy: boolean;
}
const ART_STATE = new WeakMap<Art, ArtState>();
const ART_LIST: Art[] = [];
const artState = (a: Art): ArtState => {
  let s = ART_STATE.get(a);
  if (!s)
    ART_STATE.set(
      a,
      (s = {
        id: ART_LIST.push(a) - 1,
        view: "chart",
        v: 0,
        made: 3,
        mode: "side",
        pos: 50,
        folded: new Set(),
        busy: false
      })
    );
  return s;
};
const artOf = (el: Element): Art =>
  must(ART_LIST[Number(el.closest<HTMLElement>("[data-aid]")?.dataset.aid)], "artifact");
const stateOf = (el: Element): ArtState => artState(artOf(el));
// 右に分けて開けるもの。名前は右のパネルの見出しになる
const OPENABLE: Record<OpenableArt["type"], string> = {
  code: "Code changes",
  compare: "Options",
  form: "予約フォーム",
  photos: "Photos",
  post: "Post on X"
};
const isOpenable = (a: Art): a is OpenableArt => a.type in OPENABLE;
// 本文を描きながら、右で開けるものを集める。open：開いているもの、sel：選んでいる選択肢（どちらも番号）
interface ArtContext {
  arts: OpenableArt[];
  open: number | null;
  sel: number;
}
const CHECK = '<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7"/></svg>';
// 絵の選択肢。sel：いま選んでいる番号（0 から）。本文では押すと大きく見る（zoom）、右のパネルでは押すと選ぶ
// 選んでいるものだけ細い枠と ✓。おすすめは名前の横の小さな文字だけ
const optsHtml = (a: CompareArt, sel = 0, act: "zoom" | "choose" = "zoom"): string =>
  `<div class="itm-opts n${a.options.length}">${a.options
    .map(
      ([k, name, kind, rec], i) =>
        `<button type="button" class="itm-opt${i === sel ? " is-chosen" : ""}" data-oi="${i}" ${act === "zoom" ? `data-zoom="${i}" title="Click to enlarge"` : `data-choose="${i}"`}><div class="shot ${kind}">${mockShot(kind)}<span class="check">${CHECK}</span></div><div class="cap"><b>${k}</b><span class="nm">${esc(name)}</span>${rec ? '<span class="rec">Recommended</span>' : ""}</div></button>`
    )
    .join("")}</div>`;
// 文章の選択肢（A・B・C）。押すと選ぶ
const choicesHtml = (a: ChoicesArt, sel = 0): string =>
  `<div class="itm-choices">${a.options
    .map(
      ([k, name, desc, rec], i) =>
        `<button type="button" class="itm-choice${i === sel ? " is-chosen" : ""}" data-oi="${i}" data-choose="${i}"><span class="l">${k}</span><span class="tx"><b>${esc(name)}</b>${desc ? `<span>${esc(desc)}</span>` : ""}</span>${rec ? '<span class="rec">Recommended</span>' : ""}</button>`
    )
    .join("")}</div>`;
// X の投稿の見本。本文は小さく、右のパネルは大きく。下に AI が作った画像の案（押して選ぶ・もう1枚作る）
function postHtml(a: PostArt, big: boolean): string {
  const s = artState(a);
  const looks = Array.from(
    { length: s.made },
    (_, i) =>
      `<button type="button" class="gen-pick${i === s.v ? " is-on" : ""}" data-postvar="${i}" aria-label="${POST_LOOKS[i] ?? ""}" title="${POST_LOOKS[i] ?? ""}">${postImage(i, true)}</button>`
  ).join("");
  const more =
    s.made < POST_LOOKS.length
      ? `<button type="button" class="gen-new" data-postnew title="Make another" aria-label="Make another"${s.busy ? " disabled" : ""}>${s.busy ? '<span class="gen-spin"></span>' : '<svg viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9"/></svg>'}</button>`
      : "";
  return `<div class="xp${big ? " is-big" : ""}" data-aid="${s.id}"><div class="xp-h"><span class="xp-av">メ</span><span class="xp-nm"><b>メモアプリ</b><small>@memo_app_jp</small></span></div><div class="xp-tx">${esc(a.text)}</div><div class="xp-img">${postImage(s.v)}</div><div class="gen-row">${looks}${more}</div></div>`;
}
// 写真をくらべる：並べる｜重ねてスライド
function photosPane(a: PhotosArt): string {
  const s = artState(a);
  const seg = `<div class="pv-ph-bar" data-aid="${s.id}"><span class="ch-seg ch-icseg"><button type="button" class="${s.mode === "side" ? "is-on" : ""}" data-phmode="side" title="Side by side" aria-label="Side by side"><svg viewBox="0 0 16 16"><rect x="1.5" y="3.5" width="5.5" height="9" rx="1.2"/><rect x="9" y="3.5" width="5.5" height="9" rx="1.2"/></svg></button><button type="button" class="${s.mode === "slide" ? "is-on" : ""}" data-phmode="slide" title="Slider" aria-label="Slider"><svg viewBox="0 0 16 16"><rect x="1.5" y="3.5" width="13" height="9" rx="1.2"/><path d="M8 2v12"/></svg></button></span></div>`;
  if (s.mode === "slide") {
    return `${seg}<div class="pv-slide" data-aid="${s.id}" style="--pos:${s.pos}%"><div class="ly">${photo("a")}</div><div class="ly is-top">${photo("b")}</div><i class="hd"><span></span></i><span class="lb l">Current</span><span class="lb r">New</span><input type="range" min="0" max="100" value="${s.pos}" data-phpos aria-label="Compare"></div>`;
  }
  return `${seg}<div class="pv-photos"><figure><div class="img">${photo("a")}</div><figcaption>Current top photo</figcaption></figure><figure><div class="img">${photo("b")}</div><figcaption>New photo</figcaption></figure></div>`;
}

function openable(a: OpenableArt, i: number, isOpen: boolean, sel: number): string {
  const cls = `itm-art is-openable${isOpen ? " is-open" : ""}`;
  switch (a.type) {
    case "code":
      return `<div class="${cls}" data-pane="${i}" title="Open beside"><div class="itm-art-h">${a.pr ? sourceMark("github") : ""}<b>Code changes</b><span class="r">${esc(a.total)}</span></div><div>${a.files
        .map(
          ([f, add, del]) =>
            `<div class="itm-file"><span>${esc(f)}</span><span class="add">+${add}</span><span class="del">${del ? `−${del}` : ""}</span></div>`
        )
        .join("")}</div></div>`;
    case "compare":
      return `<div class="itm-art is-options"><div class="itm-art-h"><b>Options</b><span class="r">${a.options.length} designs</span></div><div class="itm-art-pad">${optsHtml(a, sel)}</div></div>`;
    case "form":
      return `<div class="${cls}" data-pane="${i}" title="Open beside"><div class="itm-art-h"><b>予約フォーム</b><span class="r">Prototype</span></div><div class="itm-form">${a.fields
        .map((f) => `<div class="fld">${esc(f)}<span></span></div>`)
        .join("")}<div class="btn">${esc(a.button)}</div></div></div>`;
    case "photos":
      return `<div class="${cls}" style="max-width:360px" data-pane="${i}" title="Open beside"><div class="itm-art-h"><b>Photos</b><span class="r">${esc(a.caption)}</span></div><div class="itm-photos2"><div>${photo("a")}</div><div>${photo("b")}</div></div></div>`;
    case "post":
      return `<div class="${cls}" style="max-width:420px" data-pane="${i}" title="Open beside"><div class="itm-art-h">${sourceMark("x")}<b>Post on X</b></div><div class="itm-post-body"><div>${esc(a.text)}</div><div class="img">${postImage(artState(a).v)}</div></div></div>`;
  }
}

function artifact(a: Art, ctx?: ArtContext): string {
  if (isOpenable(a)) {
    // 前のやり取りの中では出さない（右に開けるのは、いまの回のものだけ）
    if (!ctx) return "";
    const i = ctx.arts.push(a) - 1;
    return openable(a, i, ctx.open === i, ctx.sel);
  }
  switch (a.type) {
    case "choices":
      return `<div class="itm-art is-options">${choicesHtml(a, ctx?.sel ?? 0)}</div>`;
    case "command":
      return `<div class="itm-code"><span class="dim">$</span> ${esc(a.line)}</div>`;
    case "error":
      return `<div class="itm-code"><span class="bad">${esc(a.line)}</span>   <span class="dim">${esc(a.note)}</span></div>`;
    case "checks":
      return `<div class="itm-art">${a.title ? `<div class="itm-art-h"><b>${esc(a.title)}</b><span class="r add">${esc(a.sum ?? "")}</span></div>` : ""}${a.rows
        .map(([n, t]) => `<div class="itm-ok">${esc(n)}<span class="t">${esc(t)}</span></div>`)
        .join("")}</div>`;
    case "progress":
      return `<div class="itm-art"><div class="itm-art-h"><b>${esc(a.title)}</b><span class="r">${a.done} / ${a.done + a.left}</span></div><div class="itm-bar"><i style="flex:${a.done};background:var(--working)"></i><i style="flex:${a.left};background:var(--accent)"></i></div><div class="itm-legend"><span style="--c:var(--working)">Done ${a.done}</span><span style="--c:var(--accent)">${esc(a.note)}</span></div></div>`;
    case "plan":
      return planHtml(a);
    case "invoice":
      return `<div class="itm-art"><div class="itm-art-h"><b>Invoice</b><span class="r">${esc(a.month)}</span></div><table class="itm-tbl">${a.rows
        .map(([n, v]) => `<tr><td>${esc(n)}</td><td>${esc(v)}</td></tr>`)
        .join("")}<tr class="total"><td>合計</td><td>${esc(a.total)}</td></tr></table></div>`;
    case "bars":
      return `<div data-aid="${artState(a).id}">${barsHtml(a, artState(a).view)}</div>`;
  }
}

// ---------- 成果物（右のパネルで大きく） ----------
type Device = "desk" | "tablet" | "phone";
const DEVICE: Record<Device, string> = { desk: "560px", tablet: "400px", phone: "280px" };
// 試作品のページ。右のパネルの「Page」で切り替える
const FORM_PAGES = ["入力", "確認", "完了"];
function formPage(a: FormArt, page: number): string {
  if (page === 1) {
    return `<div class="pv-form"><h3>内容の確認</h3><p class="sub">喫茶ミナト</p>${[
      ["お名前", "中村 陽"],
      ["日時", "3月8日（土）12:30"],
      ["人数", "2名"],
      ["電話番号", "090-0000-0000"]
    ]
      .map(([k, v]) => `<div class="pv-row"><span>${k}</span><b>${v}</b></div>`)
      .join("")}<div class="btn">予約する</div><div class="btn is-ghost">戻って直す</div></div>`;
  }
  if (page === 2) {
    return `<div class="pv-form is-done"><div class="pv-check">✓</div><h3>ご予約を受け付けました</h3><p class="sub">確認のメールをお送りしました。当日お待ちしています。</p><div class="btn is-ghost">トップへ戻る</div></div>`;
  }
  return `<div class="pv-form"><h3>ご予約</h3><p class="sub">喫茶ミナト</p>${a.fields.map((f) => `<div class="fld">${esc(f)}<span></span></div>`).join("")}<div class="btn">${esc(a.button)}</div></div>`;
}
function paneCanvas(a: OpenableArt, sel = 0, page = 0): string {
  switch (a.type) {
    case "form":
      return formPage(a, page);
    case "compare":
      return `<div class="pv-compare">${optsHtml(a, sel, "choose")}</div>`;
    case "code":
      return `<div data-aid="${artState(a).id}">${a.files[0]?.[3] ? diffHtml(a.files, artState(a).folded) : diffHtml(a.files.map(([f, ad, dl]) => [f, ad, dl]))}</div>`;
    case "photos":
      return photosPane(a);
    case "post":
      return postHtml(a, true);
  }
}

// ---------- 会話のカード ----------
// 本文が長いときは3行でたたむ（下がうっすら消える）。押すと全部。文字のボタンは置かない
function bodyHtml(ps: string[] = []): string {
  const h = ps.map((p) => `<p class="itm-p">${esc(p)}</p>`).join("");
  if (ps.join("").length < 140) return h;
  return `<div class="itm-bodywrap"><div class="itm-body is-clamp" data-clamp>${h}</div><button type="button" class="itm-bodymore" data-clampbtn aria-label="Show all"><svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg></button></div>`;
}
// 1回のやり取りの中身だけ（名前の行なし）。前のやり取りを開いたときに使う
function turnBody(t: Turn): string {
  if (t.you || t.person)
    return `<p class="itm-p">${esc(t.text ?? "")}</p>${(t.art || []).map((a) => artifact(a)).join("")}`;
  return `${t.q ? `<p class="itm-p">${esc(t.q)}</p>` : ""}${(t.p || []).map((p) => `<p class="itm-p">${esc(p)}</p>`).join("")}${(t.art || []).map((a) => artifact(a)).join("")}${t.text ? `<p class="itm-p">${esc(t.text)}</p>` : ""}`;
}
// 前のやり取り：1回を1行に。最初に頼んだことと、最後の1回だけ見せて、あいだは「⋯」にたたむ。行を押すと、その回だけ全文
function histHtml(list: Turn[], x: Item): string {
  const agentKey = x.src === "cc" || x.src === "codex" ? x.src : "cc";
  const line = (t: Turn): string => t.text || t.q || (t.p || [])[0] || "";
  const mid = list.length > 2 ? list.length - 2 : 0;
  const rows = list.map((t, i) => {
    const mark = t.you
      ? '<span class="itm-hme"></span>'
      : t.person
        ? `<span class="itm-hav" style="background:${t.color}">${esc(t.initial)}</span>`
        : sourceMark(agentKey);
    const hide = mid && i > 0 && i < list.length - 1;
    return `<div class="itm-hrow${t.you ? " is-you" : ""}" data-hrow${hide ? " hidden" : ""}><button type="button" class="itm-hl" data-hl>${mark}<span class="tx">${esc(line(t))}</span><span class="t">${esc(t.time || "")}</span></button><div class="itm-hfull" hidden>${turnBody(t)}</div></div>`;
  });
  if (mid)
    rows.splice(
      1,
      0,
      `<button type="button" class="itm-hmore" data-hmore aria-label="Show ${mid} more"><span>⋯</span>${mid}</button>`
    );
  return `<div class="itm-hist">${rows.join("")}</div>`;
}

function turn(t: Turn, x: Item, ctx: ArtContext): string {
  if (t.you) {
    return `<div class="itm-turn"><div class="itm-th"><span class="itm-av" style="background:#7a7a7a">中</span><b>You</b><span class="t">${esc(t.time)}</span></div><p class="itm-p">${esc(t.text)}</p></div>`;
  }
  if (t.person) {
    return `<div class="itm-turn"><div class="itm-th"><span class="itm-av" style="background:${t.color}">${esc(t.initial)}</span><b>${esc(t.person)}</b><span class="sub">${esc(t.sub || "")}</span><span class="t">${sourceMark(x.src)} ${ago(x.min)}</span></div><p class="itm-p">${esc(t.text)}</p>${(t.art || []).map((a) => artifact(a, ctx)).join("")}</div>`;
  }
  const agentKey = x.src === "cc" || x.src === "codex" ? x.src : "cc";
  return `<div class="itm-turn${t.fail ? " is-fail" : ""}"><div class="itm-th"><span class="itm-av app">${sourceMark(agentKey)}</span><b>${esc(SOURCES[agentKey].name)}</b>${t.sub ? `<span class="sub">${esc(t.sub)}</span>` : ""}<span class="t">${t.time ? esc(t.time) : ago(x.min)}</span></div>${t.q ? `<p class="itm-q">${esc(t.q)}</p>` : ""}${bodyHtml(t.p)}${(t.art || []).map((a) => artifact(a, ctx)).join("")}${t.paused ? '<div class="itm-paused">Work is paused until you answer</div>' : ""}${t.text ? `<p class="itm-p">${esc(t.text)}</p>` : ""}</div>`;
}

// 決めた中身：押したボタンの名前か、送った文
type Decided = { chose?: string; reply?: string };
// 上の帯に出すこと。show だけなら、案件の帯に切り替える
export type ItemChrome =
  | { show: true }
  | { show?: undefined; title: string; pos: number; total: number; canPrev: boolean; canNext: boolean };
export interface ItemOptions {
  root: HTMLElement;
  layer: HTMLElement;
  moreBtn: HTMLElement;
  // was：まだ判断待ちなら、いまの案件と並び
  onExit: (was: { id: string; ids: string[] } | null) => void;
  onChange: () => void;
  onChrome: (o: ItemChrome) => void;
  onSent: (x: Item) => void;
}
export interface ItemScreen {
  open: (id: string, ids: string[]) => void;
  exit: () => void;
  go: (delta: number) => void;
  isOpen: () => boolean;
  done: () => void;
  undo: () => void;
  current: () => string | null;
  refresh: () => void;
}
interface Pin {
  id: string;
  n: number;
  page: number;
  path: number[] | null;
  fx: number;
  fy: number;
  x: number;
  y: number;
  sent: boolean;
}
export function initItem({
  root,
  layer,
  moreBtn,
  onExit,
  onChange,
  onChrome,
  onSent
}: ItemOptions): ItemScreen {
  let list: string[] = [];
  let cur = 0;
  let mode: "pill" | "reply" | "voice" = "pill";
  let askOpen = false;
  let prefill = "";
  const replyDrafts: Record<string, string> = {}; // 返答を閉じても、書きかけは案件ごとに残す
  // 直前に決めたもの（取り消すため）
  let last: {
    id: string;
    prev: ItemState;
    at: number;
    list: string[];
    was: Pick<Item, "ai" | "work" | "result" | "chose" | "reply">;
  } | null = null;
  // 録音中。click：ボタンで始めた（Space を押している間ではない）
  let rec: { t0: number; click: boolean; timer: number } | null = null;
  let toastTimer = 0;
  let renderedId: string | null = null;
  // 右のパネル（成果物）
  let paneIdx: number | null = null;
  let paneArts: OpenableArt[] = [];
  let full = false;
  let commenting = false;
  let device: Device = "desk";
  let paneTab: "art" | "ask" = "art"; // 狭いときだけ使う：art | ask
  let page = 0; // 試作品のページ
  let pageMenu = false;
  let zoomIdx: number | null = null; // 大きく見ている選択肢の絵
  // マークアップのピン：成果物ごと（キー＝案件:成果物）に [{ id, n, page, path, fx, fy, x, y, sent }]
  // - page：付けたページ（試作品の入力・確認・完了）。ほかのページでは出さない
  // - path・fx・fy：押した部品と、その中の位置。端末の切り替えで大きさが変わっても、同じところを指す
  // - sent：相談で送ったか。送る前にチップを消したら、ピンも消す
  // - 番号：送る前のピンは、消したら詰める。送ったピンは会話の「Pin 3」とずれないように、そのまま残す
  //   （送った 1・2 があれば、新しいピンは 3 から。全部消して何も送っていなければ 1 に戻る）
  const pins: Record<string, Pin[]> = {};
  const pinSeq: Record<string, number> = {};
  const chosen: Record<string, number> = {}; // 案件ごとに、いま選んでいる選択肢（はじめはおすすめ＝0）

  root.innerHTML = `
    <div class="itm-left">
      <div class="itm-scroll"><div class="itm-doc"></div></div>
      <div class="itm-fade"></div>
      <div class="itm-dock"></div>
      <div class="itm-zoom" hidden></div>
    </div>
    <button type="button" class="itm-sash" data-sash="doc" role="separator" aria-orientation="vertical" aria-label="Item width" title="Drag to resize · Double-click to reset"></button>
    <section class="itm-pane" aria-label="Artifact"></section>
    <button type="button" class="itm-sash" data-sash="ask" role="separator" aria-orientation="vertical" aria-label="Ask width" title="Drag to resize · Double-click to reset"></button>
    <aside class="itm-ask" aria-label="Ask"></aside>`;
  const docEl = need(root, ".itm-doc");
  const scrollEl = need(root, ".itm-scroll");
  const dockEl = need(root, ".itm-dock");
  const zoomEl = need(root, ".itm-zoom");
  const paneEl = need(root, ".itm-pane");
  const askEl = need(root, ".itm-ask");
  const leftEl = need(root, ".itm-left");
  const sashDoc = need(root, '[data-sash="doc"]');
  const sashAsk = need(root, '[data-sash="ask"]');

  const byId = (id: string | undefined): Item | undefined => ITEMS.find((x) => x.id === id);
  const item = (): Item | undefined => byId(list[cur]);
  const detail = (x: Item): Detail =>
    DETAILS[x.id] || {
      reason: "decision",
      turns: [{ agent: true, ...(x.ai !== undefined && { q: x.ai }) }],
      opts: [["Got it", "Marked done", "done"]]
    };
  const agentName = (x: Item): string => (x.src === "codex" ? "Codex" : "Claude Code");
  const replyTo = (x: Item): string => detail(x).draft?.to || x.who || agentName(x);
  const isOpen = (): boolean => !root.hidden;
  // いまの幅で、どう並べるか（fit で決める）
  let forceFull = false; // 本文と成果物が並ばないので、成果物を全画面にしている
  let tabbed = false; // 成果物と相談をタブで切り替えている
  let overlayAsk = false; // 相談を本文の上に重ねている
  const isFull = (): boolean => paneIdx !== null && (full || forceFull);
  // 全画面のときは、決める操作を成果物のパネルの右下に出す
  const dock = (): HTMLElement => (isFull() && paneEl.querySelector<HTMLElement>(".pane-dock")) || dockEl;
  const openArt = (): OpenableArt | undefined => (paneIdx === null ? undefined : paneArts[paneIdx]);
  const pinKey = (): string => `${item()?.id}:${paneIdx}`;
  const pinPage = (a: OpenableArt): number => (a.type === "form" ? page : 0);
  const pinLabel = (a: OpenableArt, pg: number): string =>
    a.type === "form" ? `${OPENABLE[a.type]} · ${FORM_PAGES[pg] ?? ""}` : OPENABLE[a.type];
  const findPin = (id: string): { key: string; p: Pin } | null => {
    const key = id.split("#")[0] ?? "";
    const p = (pins[key] || []).find((q) => q.id === id);
    return p ? { key, p } : null;
  };
  function dropPin(id: string): void {
    const f = findPin(id);
    if (!f) return;
    pins[f.key] = (pins[f.key] || []).filter((q) => q.id !== id);
    renumber(f.key);
  }
  // 送っていないピンを、送ったピンの次から順に振り直して、相談のチップの番号もそろえる
  function renumber(key: string): void {
    const L = pins[key] || [];
    let n = L.reduce((m, q) => (q.sent ? Math.max(m, q.n) : m), 0);
    L.forEach((q) => {
      if (!q.sent) q.n = ++n;
    });
    askPanel.setPinNumbers(new Map(L.map((q) => [q.id, q.n])));
  }
  const selIdx = (x: Item): number => chosen[x.id] ?? 0;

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
    const ov = !pane && askOpen && W < OVERLAY_DOC + COLS.ASK.MIN + SASH_W;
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

  function askData(x: Item): AskData {
    const d = detail(x);
    if (d.ask) return d.ask;
    return {
      read: "提案と、これまでのやり取り",
      chips: ["くわしく説明して", "前提は合ってる？", "あなたならどうする？"],
      answers: [
        ["", `材料を見るかぎり、おすすめは「${d.opts[0][0]}」です。${d.turns.find((t) => t.p)?.p?.[0] || ""}`]
      ],
      promote: `${d.opts[0][0]} で進めて。`
    };
  }

  // 参照に選べるもの（ピン・成果物）。相談と返信の ＋ で同じものを使う
  const refOptions = (): (PinRef | ArtRef)[] => {
    const out: (PinRef | ArtRef)[] = [];
    const a = openArt();
    if (a)
      (pins[pinKey()] || []).forEach((p) =>
        out.push({ kind: "pin", id: p.id, n: p.n, label: pinLabel(a, p.page) })
      );
    paneArts.forEach((p) => out.push({ kind: "art", label: OPENABLE[p.type] }));
    return out;
  };
  // チップを押したら、そのピンの成果物とページを開いて光らせる
  const flashPin = (id: string): void => {
    const f = findPin(id);
    if (!f) return;
    const [itemId, idx] = f.key.split(":");
    if (itemId !== item()?.id) return;
    if (paneIdx !== Number(idx)) openPane(Number(idx));
    if (openArt()?.type === "form" && page !== f.p.page) {
      page = f.p.page;
      renderPane();
    }
    if (tabbed && paneTab !== "art") {
      paneTab = "art";
      layout();
      renderPane();
      renderAsk();
    }
    const pin = paneEl.querySelector<HTMLElement>(`.pane-pin[data-pin="${CSS.escape(f.p.id)}"]`);
    if (!pin) return;
    pin.classList.remove("is-flash");
    void pin.offsetWidth;
    pin.classList.add("is-flash");
  };

  // 右の相談パネル。ピンや成果物を参照に選べるようにする
  const askPanel: AskPanel = initAsk({
    el: askEl,
    item,
    data: askData,
    agentName,
    headExtra: () => (paneIdx !== null ? tabsHtml() : ""),
    refOptions,
    isShown: () => isOpen() && askOpen && !(tabbed && paneTab !== "ask"),
    onClose: () => closeAsk(),
    onPromote: (text, toDraft) => promote(text, toDraft),
    onFlashPin: flashPin,
    // 送る前のチップを消したら、そのピンも消す
    onUnref: (r) => {
      if (r.kind !== "pin") return;
      const f = findPin(r.id);
      if (!f || f.p.sent) return;
      dropPin(r.id);
      renderPane();
    },
    // 送ったら、そのピンは会話に残す
    onSent: (refs) =>
      refs.forEach((r) => {
        if (r.kind === "pin") {
          const f = findPin(r.id);
          if (f) f.p.sent = true;
        }
      }),
    // New conversation：その案件のピンを全部消す
    onReset: (itemId) => {
      Object.keys(pins).forEach((k) => {
        if (k.startsWith(itemId + ":")) delete pins[k];
      });
      renderPane();
    }
  });

  // ---------- 列の幅（引っぱる・自動で閉じる） ----------
  let docW = readWidth(KEY_DOC, COLS.DOC);
  let askW = readWidth(KEY_ASK, COLS.ASK);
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
    const rest = paneIdx === null ? OVERLAY_DOC : isFull() ? COLS.PANE_MIN : widthOf(leftEl) + COLS.PANE_MIN;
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
    writeWidth(KEY_ASK, askW);
  }
  function smooth(): void {
    root.classList.add("is-animating");
    clearTimeout(animTimer);
    animTimer = window.setTimeout(() => root.classList.remove("is-animating"), 240);
  }
  function sashLabels(): void {
    const docEdge = isFull();
    sashDoc.title = docEdge ? "Drag right to show the item" : "Drag to resize · Double-click to reset";
    sashDoc.setAttribute("aria-label", docEdge ? "Show the item" : "Item width");
    sashAsk.title = askOpen ? "Drag to resize · Double-click to reset" : "Drag left to open Ask";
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
        askW = COLS.ASK.MIN;
        applyCols();
        openAsk();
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
  function redrawThread(): void {
    const x = item();
    if (!x) return;
    const ctx: ArtContext = { arts: [], open: paneIdx, sel: selIdx(x) };
    const th = docEl.querySelector<HTMLElement>(".itm-thread");
    if (th)
      th.innerHTML = detail(x)
        .turns.map((t) => turn(t, x, ctx))
        .join("");
    paneArts = ctx.arts;
  }
  function render(anim = false): void {
    const x = item();
    if (!x) return exit();
    if (x.id !== renderedId) {
      // 別の案件に移ったら、右のパネルは閉じる
      renderedId = x.id;
      paneIdx = null;
      full = false;
      commenting = false;
      paneTab = "art";
      page = 0;
      pageMenu = false;
      closeZoom();
      paneEl.innerHTML = "";
    }
    const d = detail(x);
    const ctx: ArtContext = { arts: [], open: paneIdx, sel: selIdx(x) };
    if (menu) {
      menu = null;
      renderMenu();
    }
    docEl.innerHTML = `
      <h1 class="itm-title">${esc(x.title)}</h1>
      ${metaHtml(x)}
      ${d.earlier ? histHtml(d.earlier, x) : ""}
      <div class="itm-thread">${d.turns.map((t) => turn(t, x, ctx)).join("")}</div>
      ${d.rule ? `<div class="itm-rule">↺ ${esc(d.rule)}</div>` : ""}
      ${d.draft ? `<div class="itm-draft"><div class="to">To ${esc(d.draft.to)}</div><div class="tx" contenteditable="true" spellcheck="false" data-draft>${esc(d.draft.text)}</div><div class="df">${sourceMark("cc")}<span>Drafted by Claude Code</span><span class="grow"></span><span class="sendgrp">${x.who ? `<span class="snd-host">${sendChip(x.src, x.who)}</span>` : ""}<button type="button" class="itm-sendb" data-opt="0">${esc(d.draft.send)} <kbd>⌘↵</kbd></button></span></div></div>` : ""}`;
    paneArts = ctx.arts;
    scrollEl.scrollTop = 0;
    if (anim) {
      docEl.classList.remove("is-entering");
      void docEl.offsetWidth;
      docEl.classList.add("is-entering");
    }
    mode = "pill";
    layout();
    renderPane();
    renderDock();
    if (askOpen) renderAsk();
    onChrome({
      title: x.title,
      pos: cur + 1,
      total: list.length,
      canPrev: cur > 0,
      canNext: cur < list.length - 1
    });
  }

  // 下の選択肢の行：絵や文章の選択肢があれば「A 一覧」、なければボタンの名前。おすすめに橙の点
  function choiceRows(x: Item): { k: string; name: string; rec: boolean }[] {
    const d = detail(x);
    const art = d.turns.flatMap((t) => t.art || []).find((a) => a.type === "compare" || a.type === "choices");
    return d.opts.map(([label], i) => {
      const o = art?.options[i];
      return o ? { k: o[0], name: o[1], rec: !!o[3] } : { k: "", name: label, rec: i === 0 };
    });
  }
  // マイク・返答と、乗せると伸びる 相談・完了・非表示（名前とキーは吹き出しで）
  const sideActs =
    (): string => `<button type="button" class="itm-ib" data-mic aria-label="Talk" data-tip="Talk|Space">${ICON.mic}</button>
      <button type="button" class="itm-ib" data-reply aria-label="Reply" data-tip="Reply|R">${ICON.reply}</button>
      <span class="itm-more">
        <span class="vr"></span>
        <button type="button" class="itm-ib itm-askb${askOpen ? " is-on" : ""}" data-ask aria-label="Ask" data-tip="Ask|A">${ICON.ask}</button>
        <button type="button" class="itm-ib" data-done aria-label="Mark done" data-tip="Done|E">${ICON.done}</button>
        <button type="button" class="itm-ib" data-hide aria-label="Hide" data-tip="Hide|X">${ICON.hide}</button>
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
  let replyRec = false; // 返信欄のマイク（聞き取った文を入れる）
  const replyRefsBy: Record<string, Ref[]> = {}; // 案件ごとの、つけたもの（書きかけと同じく残す）
  const replyRefs = (): Ref[] => {
    const x = item();
    return x ? (replyRefsBy[x.id] ||= []) : [];
  };
  const isAgent = (x: Item): boolean => x.src === "cc" || x.src === "codex";
  const engineOf = (x: Item): ProviderKey => (x.src === "codex" ? "codex" : "claude");
  function syncReplyPicker(x: Item): void {
    if (replyPickFor === x.id) return;
    replyPickFor = x.id;
    const p = engineOf(x);
    replyPicker.model = { p, name: PROVIDERS[p].models[0], effort: DEFAULT_EFFORT };
    replyPicker.fast = false;
    replyMenu = false;
  }
  const replyInput = (): HTMLTextAreaElement | null =>
    root.querySelector<HTMLTextAreaElement>("[data-replyin]");
  const keepReply = (): void => {
    const v = replyInput()?.value,
      x = item();
    if (v !== undefined && x) replyDrafts[x.id] = v;
  };
  function replyHtml(x: Item): string {
    const agent = isAgent(x);
    const anim = (replyMenu && !replyMenuShown) || (replyTray && !replyTrayShown);
    replyMenuShown = replyMenu;
    replyTrayShown = replyTray;
    if (!replyMenu) replyPicker.close();
    if (replyTray) replyOpts = refOptions();
    // 入力欄は相談・新しいスレッドと同じ部品。人への返信ではモデルを出さない
    return composer({
      cls: "itm-replywrap",
      input: "data-replyin",
      text: prefill || replyDrafts[x.id] || "",
      placeholder: `Reply to ${replyTo(x)}…`,
      refs: replyRefs(),
      rec: replyRec,
      tray: replyTray ? tray({ refs: replyOpts, anim }) : "",
      trayOn: replyTray,
      picker: agent ? replyPicker : null,
      modelOn: replyMenu,
      anim,
      accept: "image/*"
    });
  }

  function renderDock(): void {
    const x = item();
    if (!x) return;
    hideTip();
    const d = detail(x);
    const target = dock();
    if (target !== dockEl) dockEl.innerHTML = "";
    else paneEl.querySelector(".pane-dock")?.replaceChildren();
    if (mode === "reply") {
      syncReplyPicker(x);
      const prev = captureSegs(target);
      target.innerHTML = replyHtml(x);
      playSegs(target, prev);
      replyPicker.afterRender(target);
      prefill = "";
      if (replyMenu) return;
      requestAnimationFrame(() => {
        const t = target.querySelector<HTMLTextAreaElement>("[data-replyin]");
        if (t) {
          fitInput(t);
          t.focus();
          t.setSelectionRange(t.value.length, t.value.length);
        }
      });
      return;
    }
    if (mode === "voice") {
      target.innerHTML = voiceBar(!!rec?.click);
      // 訳したあとの幅で見て、入らなければ両脇をアイコンだけにする
      requestAnimationFrame(() => {
        const b = target.querySelector<HTMLElement>(".voice-bar");
        b?.classList.toggle("is-tight", b.scrollWidth > (target.parentElement?.clientWidth ?? 0) - 24);
      });
      return;
    }
    const sel = selIdx(x);
    if (d.opts.length < 2) {
      target.innerHTML = `<div class="itm-pill"><button type="button" class="itm-go" data-opt="0">${esc(d.opts[0][0])} <kbd>↵</kbd></button>${sideActs()}</div>`;
      return;
    }
    // 選択肢とボタンがひと続きの形。選んだ行がそのまま「決める」ボタン（↵）。下じきが上下に滑る
    const prev = captureSegs(target);
    target.innerHTML = `<div class="itm-stack">
      <div class="itm-stack-opts" data-seg="dock" data-axis="y" role="listbox" aria-label="Choices">
        ${choiceRows(x)
          .map(
            (r, i) =>
              `<button type="button" class="itm-op${i === sel ? " is-on" : ""}" role="option" aria-selected="${i === sel}" data-row="${i}" title="${esc(`${r.k ? `${r.k} ` : ""}${r.name}${r.rec ? " · Recommended" : ""}`)}"><span class="n">${i + 1}</span>${r.k ? `<span class="l">${esc(r.k)}</span>` : ""}<span class="nm">${esc(r.name)}</span><span class="end">${r.rec ? '<span class="rd"></span>' : ""}<kbd>↵</kbd></span></button>`
          )
          .join("")}
      </div>
      <div class="itm-stack-acts">${sideActs()}</div>
    </div>`;
    playSegs(target, prev);
  }

  // ---------- 選択肢の絵を大きく見る ----------
  function compareArt(): CompareArt | undefined {
    return paneArts.find((a) => a.type === "compare");
  }
  function renderZoom(): void {
    const a = compareArt(),
      x = item(),
      o = zoomIdx === null ? undefined : a?.options[zoomIdx];
    if (!a || !x || !o) {
      zoomEl.hidden = true;
      return;
    }
    const [k, name, kind, rec] = o;
    const chosenNow = selIdx(x) === zoomIdx;
    zoomEl.hidden = false;
    zoomEl.innerHTML = `<div class="zh"><b>${esc(k)} ${esc(name)}</b>${rec ? '<span class="rec">Recommended</span>' : ""}${chosenNow ? '<span class="chosen">✓ Chosen</span>' : ""}<span class="grow"></span><span class="hint">← → to compare · 1–${a.options.length} to choose</span><button type="button" class="chrome-btn" data-zoomclose aria-label="Close" title="Close  Esc">${ICON.close}</button></div>
      <div class="zb"><button type="button" class="nav" data-zoomstep="-1" aria-label="Previous">${ICON.chev}</button><div class="zf"><div class="shot ${kind}">${mockShot(kind)}</div></div><button type="button" class="nav is-next" data-zoomstep="1" aria-label="Next">${ICON.chev}</button></div>`;
  }
  function openZoom(i: number): void {
    const a = compareArt();
    if (!a) return;
    zoomIdx = (i + a.options.length) % a.options.length;
    renderZoom();
  }
  function closeZoom(): void {
    zoomIdx = null;
    zoomEl.hidden = true;
  }

  // ---------- ボタンの名前とキーの吹き出し ----------
  const tipEl = document.createElement("div");
  tipEl.className = "itm-tipf";
  tipEl.hidden = true;
  document.body.appendChild(tipEl);
  let tipTimer = 0;
  function hideTip(): void {
    clearTimeout(tipTimer);
    tipEl.hidden = true;
  }
  root.addEventListener("pointerover", (e) => {
    const b = near(e, "[data-tip]");
    if (!b || (e.relatedTarget instanceof Node && b.contains(e.relatedTarget))) return;
    clearTimeout(tipTimer);
    tipTimer = window.setTimeout(() => {
      if (!b.isConnected) return;
      const [label = "", key] = (b.dataset.tip ?? "").split("|");
      tipEl.innerHTML = `${esc(label)}${key ? `<kbd>${esc(key)}</kbd>` : ""}`;
      tipEl.hidden = false;
      const r = b.getBoundingClientRect();
      tipEl.style.left = `${Math.round(r.left + r.width / 2 - tipEl.offsetWidth / 2)}px`;
      tipEl.style.top = `${Math.round(r.top - tipEl.offsetHeight - 8)}px`;
    }, 350);
  });
  root.addEventListener("pointerout", (e) => {
    const b = near(e, "[data-tip]");
    if (b && !(e.relatedTarget instanceof Node && b.contains(e.relatedTarget))) hideTip();
  });
  root.addEventListener("pointerdown", hideTip);

  // ---------- 右のパネル：成果物 ----------
  const tabsHtml = (): string => {
    const a = openArt();
    return `<div class="pane-tabs" data-seg="tabs"><button type="button" class="${paneTab === "art" ? "is-on" : ""}" data-tab="art">${esc(a ? OPENABLE[a.type] : "Artifact")}</button><button type="button" class="${paneTab === "ask" ? "is-on" : ""}" data-tab="ask"><span class="ask-dot"></span>Ask</button></div>`;
  };

  function renderPane(): void {
    const a = openArt(),
      x = item();
    if (!a || !x) {
      paneEl.innerHTML = "";
      return;
    }
    const isForm = a.type === "form";
    const prevSegs = captureSegs(paneEl);
    paneEl.innerHTML = `
      <div class="pane-h">
        ${tabsHtml()}
        <b class="pane-title">${esc(OPENABLE[a.type])}</b>
        ${
          isForm
            ? `<div class="pane-seg" data-seg="device">${keysOf(DEVICE)
                .map(
                  (k) =>
                    `<button type="button" class="${device === k ? "is-on" : ""}" data-device="${k}" aria-label="${k}">${ICON[k]}</button>`
                )
                .join(
                  ""
                )}</div><span class="pane-pagewrap"><button type="button" class="pane-chip" data-pagemenu aria-expanded="${pageMenu}">Page · ${FORM_PAGES[page] ?? ""} ${ICON.chev}</button>${pageMenu ? `<div class="pane-pagemenu" role="menu">${FORM_PAGES.map((n, i) => `<button type="button" role="menuitem" class="${i === page ? "is-on" : ""}" data-page="${i}"><span class="n">${i + 1}</span>${n}</button>`).join("")}</div>` : ""}</span>`
            : ""
        }
        <span class="grow"></span>
        ${isFull() ? `<button type="button" class="pane-btn${askOpen ? " is-on" : ""}" data-ask title="Ask">${ICON.ask}<span>Ask</span></button>` : ""}
        <button type="button" class="chrome-btn pane-cmt${commenting ? " is-on" : ""}" data-comment="${commenting ? 0 : 1}" aria-label="Comment" title="Comment">${ICON.reply}</button>
        <button type="button" class="chrome-btn" data-togglefull aria-label="${full ? "Exit full screen" : "Full screen"}" title="${full ? "Exit full screen  Esc" : "Full screen"}">${full ? ICON.exitFull : ICON.full}</button>
        <button type="button" class="chrome-btn" data-closepane aria-label="Close" title="Close">${ICON.close}</button>
      </div>
      <div class="pane-body${commenting ? " is-commenting" : ""}">
        <div class="pane-canvas" style="--fw:${isForm ? DEVICE[device] : "620px"}">${paneCanvas(a, selIdx(x), page)}</div>
      </div>
      <div class="pane-foot"><div class="pane-seg is-round" data-seg="mode"><button type="button" class="${commenting ? "" : "is-on"}" data-comment="0">${ICON.pointer}Interact</button><button type="button" class="${commenting ? "is-on" : ""}" data-comment="1">${ICON.reply}Comment</button></div></div>
      <div class="pane-dock"></div>`;
    playSegs(paneEl, prevSegs);
    placePins();
  }

  // ---------- ピンを置く ----------
  // 押した部品を、canvas からの道順（子の番号の並び）で覚える
  function pathOf(from: Element, canvas: Element): number[] | null {
    const path: number[] = [];
    let el: Element | null = from;
    while (el && el !== canvas) {
      path.unshift([...(el.parentElement?.children ?? [])].indexOf(el));
      el = el.parentElement;
    }
    return el === canvas ? path : null;
  }
  function elOf(path: number[] | null, canvas: Element): Element | null {
    let el = canvas;
    for (const i of path || []) {
      const next = el.children[i];
      if (!next || next.classList.contains("pane-pin")) return null;
      el = next;
    }
    return el === canvas ? null : el;
  }
  function placePins(): void {
    const canvas = paneEl.querySelector<HTMLElement>(".pane-canvas");
    const a = openArt();
    if (!canvas || !a) return;
    canvas.querySelectorAll<HTMLElement>(".pane-pin").forEach((n) => n.remove());
    const pg = pinPage(a);
    const cr = canvas.getBoundingClientRect();
    if (!cr.width) return;
    for (const p of pins[pinKey()] || []) {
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
      canvas.append(pin);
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
    fit();
    if (tabbed && !stay) paneTab = "ask";
    layout();
    renderAsk();
    renderPane();
    renderDock();
    if (!(tabbed && paneTab !== "ask")) askPanel.focus();
  }
  function closeAsk(): void {
    askOpen = false;
    paneTab = "art";
    layout();
    if (item()) {
      renderPane();
      renderDock();
    }
  }

  // 相談の結論を、返答の欄に入れる（下書きのある案件は、下書きを書きかえる）
  function promote(text: string, toDraft: boolean): void {
    if (toDraft) {
      const t = docEl.querySelector<HTMLElement>("[data-draft]");
      if (t) {
        t.textContent = text;
        t.classList.add("is-flash");
        setTimeout(() => t.classList.remove("is-flash"), 900);
      }
      closeAsk();
      return;
    }
    prefill = text;
    closeAsk();
    mode = "reply";
    renderDock();
  }

  // ---------- 決める・返答する（どちらもバトンを渡すので、次の案件へ） ----------
  // 題の下の行：プロジェクト · 優先度（押すと変えられる）
  function metaHtml(x: Item): string {
    const pj = PROJECTS[x.proj];
    return `<div class="itm-meta">${projMark(pj)}${esc(pj?.name ?? "")}<span class="sep">·</span><span class="itm-prihost"><button type="button" class="itm-pri${menu === "metapri" ? " is-on" : ""}" data-primenu aria-haspopup="menu" title="Change priority">${priBars(priOf(x))}${PRI_NAME[priOf(x)]}</button></span>${detail(x).learned ? '<span class="sep">·</span>learned' : ""}</div>`;
  }
  const renderMeta = (): void => {
    const m = docEl.querySelector(".itm-meta"),
      x = item();
    if (m && x) m.outerHTML = metaHtml(x);
  };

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
      return root.querySelector(".itm-prihost")?.insertAdjacentHTML("beforeend", priMenu(priOf(x), cls));
    if (menu === "pri") moreEl.innerHTML = priMenu(priOf(x), "is-right" + cls);
    else if (menu === "proj") moreEl.innerHTML = projMenu(x.proj, "is-right" + cls);
    else
      moreEl.innerHTML = `<div class="ak-menu is-right itm-mm${cls}" role="menu" aria-label="More">
        <button type="button" class="ak-mi" role="menuitem" data-mm="unread">${ICON.unread}<span class="tx">Mark as unread</span></button>
        <button type="button" class="ak-mi" role="menuitem" data-mm="pri">${priBars(priOf(x))}<span class="tx">Change priority</span><span class="sub">${PRI_NAME[priOf(x)]}</span>${ICON.chevR}</button>
        <button type="button" class="ak-mi" role="menuitem" data-mm="proj">${projMark(PROJECTS[x.proj])}<span class="tx">Move to project</span><span class="sub">${esc(PROJECTS[x.proj]?.name ?? "")}</span>${ICON.chevR}</button>
        <button type="button" class="ak-mi" role="menuitem" data-mm="open">${ICON.out}<span class="tx">Open in ${SOURCES[x.src].name}</span></button>
        <div class="hr"></div>
        <button type="button" class="ak-mi" role="menuitem" data-mm="hide">${ICON.hideMi}<span class="tx">Hide</span></button>
      </div>`;
  }
  const closeMenu = (): boolean => {
    if (!menu) return false;
    menu = null;
    renderMenu();
    return true;
  };
  function setPri(to: PriKey): void {
    const x = item();
    menu = null;
    renderMenu();
    if (!x || x.pri === to) return;
    x.pri = to;
    const r = prefs.learn ? learnFromPriority(x.who || SOURCES[x.src].name, PRI_NAME[to]) : null;
    renderMeta();
    onChange();
    toast(x.title, r ? `Priority: ${PRI_NAME[to]} · rule learned` : `Priority: ${PRI_NAME[to]}`);
  }
  function setProj(id: string): void {
    const x = item();
    menu = null;
    renderMenu();
    if (!x || x.proj === id) return;
    x.proj = id;
    renderMeta();
    onChange();
    toast(x.title, `Moved to ${PROJECTS[id]?.name ?? ""}`);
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
        x.unread = true;
        return exit();
      }
      if (k === "open") return toast(x.title, `Opened in ${SOURCES[x.src].name}`);
      if (k === "hide") return openWhy();
    }
    const sp = near(e, "[data-setpri]");
    const to = oneOf(PRI_ORDER, sp?.dataset.setpri);
    if (to) return setPri(to);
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
  const addReplyImages = (files: Iterable<File> | null | undefined): boolean => {
    const add = imageRefs(files);
    if (!add.length) return false;
    keepReply();
    replyRefs().push(...add);
    renderDock();
    return true;
  };
  root.addEventListener("change", (e) => {
    const t = inputAt(e, ".itm-replywrap [data-ak-file]");
    if (t) addReplyImages(t.files);
  });
  root.addEventListener("paste", (e) => {
    if (hits(e, "[data-replyin]") && addReplyImages(e.clipboardData?.files)) e.preventDefault();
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
      addReplyImages(e.dataTransfer?.files);
    }
  });
  root.addEventListener("input", (e) => {
    // 写真を重ねてくらべるつまみ
    const t = fieldAt(e, "input, textarea");
    if (!t) return;
    if (t.matches("[data-phpos]")) {
      const box = must(t.closest<HTMLElement>(".pv-slide"), "photo slider");
      stateOf(box).pos = Number(t.value);
      box.style.setProperty("--pos", `${t.value}%`);
      return;
    }
    if (t.matches("[data-replyin]")) {
      const sb = root.querySelector<HTMLButtonElement>(".itm-replywrap [data-ak-send]");
      if (sb) sb.disabled = !t.value.trim() && !replyRefs().length;
      fitInput(t);
      if (e instanceof InputEvent && e.inputType === "insertText" && e.data === "@") {
        keepReply();
        replyTray = true;
        replyMenu = false;
        return renderDock();
      }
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
  document.addEventListener("pointerdown", (e) => {
    if (menu && !moreEl.contains(targetOf(e)) && !moreBtn.contains(targetOf(e)) && !near(e, ".itm-prihost"))
      closeMenu();
  });

  // 決めたら、次の案件へ。In progress・Done で開いたときに「何を決めたか」を見せるため、決めた中身も残す
  // how：{ chose: 押したボタンの名前 } か { reply: 送った文 }
  function handOff(status: string, nextState: ItemState, how: Decided = {}): void {
    const x = item();
    if (!x) return;
    last = {
      id: x.id,
      prev: x.state,
      at: cur,
      list: [...list],
      was: { ai: x.ai, work: x.work, result: x.result, chose: x.chose, reply: x.reply }
    };
    x.state = nextState;
    x.unread = false;
    x.result = status;
    x.ai = status;
    x.chose = how.chose;
    x.reply = how.reply;
    if (nextState === "progress") x.work = "Working";
    askPanel.forget(x.id);
    Object.keys(pins).forEach((k) => {
      if (k.startsWith(x.id + ":")) delete pins[k];
    });
    closeAsk();
    list.splice(cur, 1);
    onChange();
    toast(x.title, status, true);
    if (!list.length) return exit();
    cur = Math.min(cur, list.length - 1);
    render(true);
  }

  // 選択肢を選ぶ（まだ決めない）。下のボタンが選んだものに変わり、↵ で決まる
  function choose(i: number): void {
    const x = item();
    if (!x || !detail(x).opts[i]) return;
    chosen[x.id] = i;
    root
      .querySelectorAll<HTMLElement>("[data-oi]")
      .forEach((el) => el.classList.toggle("is-chosen", Number(el.dataset.oi) === i));
    renderDock();
    if (zoomIdx !== null) renderZoom();
  }

  function renderSend(open: boolean): void {
    const h = root.querySelector<HTMLElement>(".snd-host"),
      x = item();
    if (!h || !x?.who) return;
    h.innerHTML = sendChip(x.src, x.who, open) + (open ? sendMenu(x.src, x.who, "is-new") : "");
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
      opt = x && detail(x).opts[i];
    if (!x || !opt) return;
    const [name, msg, next] = opt;
    if (!msg) {
      // 「自分で書く」などは、返答の欄を開く
      mode = "reply";
      renderDock();
      return;
    }
    dock().querySelector(`.itm-go[data-opt="${i}"], .itm-op[data-row="${i}"]`)?.classList.add("is-flash");
    // 下書きを送るときは、直した文も残す
    const d = detail(x).draft;
    const how: Decided =
      d && i === 0
        ? { reply: docEl.querySelector<HTMLElement>("[data-draft]")?.innerText.trim() || d.text }
        : { chose: name };
    if (d && i === 0 && x.who) countSent(x.src, x.who, how.reply === d.text);
    setTimeout(() => {
      handOff(msg, next, how);
      if (d && i === 0) onSent(x);
    }, 160);
  }

  function undo(): void {
    const x = last && byId(last.id);
    if (!last || !x) return;
    x.state = last.prev;
    Object.assign(x, last.was);
    list = last.list;
    cur = last.at;
    last = null;
    layer.innerHTML = "";
    onChange();
    root.hidden = false;
    onChrome({ show: true });
    render(true);
  }

  function toast(title: string, status: string, canUndo = false): void {
    clearTimeout(toastTimer);
    layer.innerHTML = `<div class="itm-toast"><b>${esc(title)}</b><div class="tr"><span>${esc(status)}</span><span class="grow"></span>${canUndo ? '<button type="button" data-undo><kbd>O</kbd>Open</button><button type="button" data-undo><kbd>Z</kbd>Undo</button>' : ""}</div>${canUndo ? '<span class="line"></span>' : ""}</div>`;
    toastTimer = window.setTimeout(() => {
      layer.innerHTML = "";
    }, 4000);
  }

  function openWhy(): void {
    layer.innerHTML = `<div class="itm-why"><b>Why didn’t this need you?</b><input data-whyin placeholder="Optional" autocomplete="off"><div class="wr"><button type="button" data-whycancel>Cancel <kbd>esc</kbd></button><button type="button" class="pri" data-whyok>Hide <kbd>↵</kbd></button></div></div>`;
    requestAnimationFrame(() => layer.querySelector<HTMLElement>("[data-whyin]")?.focus());
  }

  // 返答をやめて、元の選択肢に戻る（書きかけは残す）
  function closeReply(): void {
    const x = item();
    const v = replyInput()?.value ?? "";
    if (x) {
      if (v.trim()) replyDrafts[x.id] = v;
      else delete replyDrafts[x.id];
    }
    replyMenu = false;
    replyTray = false;
    replyRec = false;
    mode = "pill";
    renderDock();
  }

  // ---------- 音声 ----------
  // 本文側のマイク（下のトークボタンと Space）。相談のマイクとは別。相談が録音中なら、そちらはやめてから始める
  // Space は、相談のパネルにフォーカスがあるときだけ相談の録音になる
  function startVoice(click = false): void {
    if (rec || !item()) return;
    if (!click && askOpen && document.activeElement?.closest?.(".itm-ask"))
      return askPanel.startRec({ hold: true });
    if (askPanel.isRecording()) askPanel.stopRec(false);
    const t0 = Date.now();
    rec = { t0, click, timer: 0 };
    mode = "voice";
    renderDock();
    rec.timer = window.setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      root.querySelectorAll<HTMLElement>("[data-vtime]").forEach((el) => {
        el.textContent = `0:${String(s).padStart(2, "0")}`;
      });
    }, 250);
  }
  function stopVoice(send: boolean): void {
    if (!rec) return;
    clearInterval(rec.timer);
    rec = null;
    mode = "pill";
    if (send) handOff("Transcribing reply", "progress");
    else renderDock();
  }
  // 録音を止めて、聞き取った文を返信の欄に入れる（書きかけがあれば、その後ろに足す）。直してから送る
  const eat = new Set<string>(); // Space と R を押したまま欄に移っても、離すまで文字を入れない
  function editVoice(): void {
    const x = item();
    if (!rec || !x) return;
    if (!rec.click) eat.add(" ");
    clearInterval(rec.timer);
    rec = null;
    const v = (replyDrafts[x.id] || "").trimEnd();
    replyDrafts[x.id] = v ? `${v} ${HEARD.reply}` : HEARD.reply;
    mode = "reply";
    renderDock();
    root.querySelector("[data-replyin]")?.classList.add("is-popin");
  }

  // ---------- 開く・閉じる ----------
  function open(id: string, ids: string[]): void {
    const x = byId(id);
    if (!x) return;
    list = ids.filter((i) => byId(i)?.state === "decide");
    if (!list.includes(id)) list.unshift(id);
    cur = list.indexOf(id);
    x.unread = false;
    root.hidden = false;
    askOpen = false;
    renderedId = null;
    onChrome({ show: true });
    render(true);
  }
  function exit(): void {
    // 進む（→）で戻れるように、まだ判断待ちなら、いまの案件と並びを渡す
    const x = item();
    const was = x && x.state === "decide" ? { id: x.id, ids: [...list] } : null;
    closeMenu();
    closeAsk();
    closeZoom();
    hideTip();
    paneIdx = null;
    full = false;
    layout();
    root.hidden = true;
    onExit(was);
  }
  function go(delta: number): void {
    const n = cur + delta;
    if (n < 0 || n >= list.length) return;
    cur = n;
    render(true);
  }

  // ---------- クリック ----------
  root.addEventListener("click", (e) => {
    const t = targetOf(e);
    if (!t) return;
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
      const x = item(),
        v = x && replyDrafts[x.id];
      if (x && v?.endsWith("@")) replyDrafts[x.id] = v.slice(0, -1);
      if (r && !replyRefs().some((q) => q.kind === r.kind && q.label === r.label && q.id === r.id))
        replyRefs().push(r);
      replyTray = false;
      return renderDock();
    }
    if (t.closest(".itm-replywrap [data-ak-image]")) {
      keepReply();
      replyTray = false;
      renderDock();
      return root.querySelector<HTMLElement>(".itm-replywrap [data-ak-file]")?.click();
    }
    const run = t.closest<HTMLElement>(".itm-replywrap [data-ak-unref]");
    if (run) {
      keepReply();
      replyRefs().splice(Number(run.dataset.akUnref), 1);
      return renderDock();
    }
    const rfl = t.closest<HTMLElement>(".itm-replywrap [data-ak-flash]");
    if (rfl) return flashPin(rfl.dataset.akFlash ?? "");
    if (t.closest(".itm-replywrap [data-ak-mic]")) {
      keepReply();
      const x = item();
      if (replyRec && x) {
        const v = replyDrafts[x.id] || "";
        replyDrafts[x.id] = v ? `${v.trimEnd()} ${HEARD.reply}` : HEARD.reply;
      }
      replyRec = !replyRec;
      replyTray = false;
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
      if (x?.who && lv) setSendLevel(x.src, x.who, lv);
      return renderSend(false);
    }
    if (sh) return renderSend(!root.querySelector<HTMLElement>(".snd-menu"));
    if (root.querySelector<HTMLElement>(".snd-menu")) renderSend(false);
    const o = t.closest<HTMLElement>("[data-opt]");
    if (o) return decide(Number(o.dataset.opt));
    // 下の選択肢の行：選んでいる行をもう一度押すと決める
    const rw = t.closest<HTMLElement>("[data-row]");
    if (rw) {
      const i = Number(rw.dataset.row),
        x = item();
      return x && i === selIdx(x) ? decide(i) : choose(i);
    }
    // 成果物の中の操作（右のパネルでコメント中は、ピンを立てるほうが先）
    if (!(commenting && t.closest(".pane-canvas"))) {
      const cv = t.closest<HTMLElement>("[data-chartview]");
      if (cv) {
        stateOf(cv).view = cv.dataset.chartview === "table" ? "table" : "chart";
        return redrawThread();
      }
      const pv = t.closest<HTMLElement>("[data-postvar]");
      if (pv) {
        e.stopPropagation();
        stateOf(pv).v = Number(pv.dataset.postvar);
        redrawThread();
        return renderPane();
      }
      const pn = t.closest<HTMLElement>("[data-postnew]");
      if (pn) {
        const s = stateOf(pn);
        if (s.busy) return;
        s.busy = true;
        redrawThread();
        renderPane();
        setTimeout(() => {
          s.busy = false;
          s.made = Math.min(POST_LOOKS.length, s.made + 1);
          s.v = s.made - 1;
          redrawThread();
          renderPane();
        }, 1200);
        return;
      }
      const pm = t.closest<HTMLElement>("[data-phmode]");
      if (pm) {
        stateOf(pm).mode = pm.dataset.phmode === "slide" ? "slide" : "side";
        return renderPane();
      }
      const fd = t.closest<HTMLElement>("[data-fold]");
      if (fd) {
        const f = stateOf(fd).folded,
          k = Number(fd.dataset.fold);
        if (!f.delete(k)) f.add(k);
        return renderPane();
      }
      if (t.closest("[data-ext]")) return toast("GitHub", "Opens in your browser");
      // 差分の行にコメント：そのまま Claude Code への指示になる
      const da = t.closest<HTMLElement>("[data-difcm]");
      if (da) {
        const ln = must(da.closest(".dif-ln"), "diff line");
        if (!ln.nextElementSibling?.matches(".dif-cm"))
          ln.insertAdjacentHTML(
            "afterend",
            `<div class="dif-cm"><span class="nt-me"></span><textarea rows="1" data-difin placeholder="Reply…"></textarea><button type="button" class="dif-send" data-difsend aria-label="Send"><svg viewBox="0 0 16 16"><path d="M8 12.5v-9M4.5 7 8 3.5 11.5 7"/></svg></button></div>`
          );
        ln.classList.add("is-cm");
        ln.nextElementSibling?.querySelector("textarea")?.focus();
        return;
      }
      const dsd = t.closest<HTMLElement>("[data-difsend]");
      if (dsd) {
        const box = dsd.closest(".dif-cm");
        const v = box?.querySelector("textarea")?.value.trim();
        if (!box || !v) return;
        box.outerHTML = `<div class="dif-cmt"><span class="nt-me"></span><p>${esc(v)}</p></div>`;
        const x = item();
        return x && toast(x.title, `Sent to ${PROVIDERS[engineOf(x)].name}`);
      }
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
      const c = canvas.getBoundingClientRect();
      const target = t.closest(".pane-pin") ? null : t;
      const el = target && target !== canvas && canvas.contains(target) ? target : null;
      const r = el?.getBoundingClientRect();
      const key = pinKey();
      const seq = (pinSeq[key] = (pinSeq[key] || 0) + 1);
      const n = (pins[key] || []).reduce((m, q) => Math.max(m, q.n), 0) + 1;
      const p: Pin = {
        id: `${key}#${seq}`,
        n,
        page: pinPage(a),
        sent: false,
        path: el ? pathOf(el, canvas) : null,
        fx: r?.width ? (e.clientX - r.left) / r.width : 0,
        fy: r?.height ? (e.clientY - r.top) / r.height : 0,
        x: Math.max(1, Math.min(96, ((e.clientX - c.left) / c.width) * 100)),
        y: Math.max(3, Math.min(99, ((e.clientY - c.top) / c.height) * 100))
      };
      (pins[key] || (pins[key] = [])).push(p);
      askPanel.addRef({ kind: "pin", id: p.id, n, label: pinLabel(a, p.page) });
      renderPane();
      return openAsk({ stay: true });
    }
    if (t.closest("[data-ask]")) return askOpen ? closeAsk() : openAsk();
    if (t.closest("[data-closeask]")) return closeAsk();
    if (t.closest("[data-reply]")) {
      mode = "reply";
      return renderDock();
    }
    if (t.closest(".itm-replywrap [data-ak-send]")) {
      const v = replyInput()?.value.trim(),
        x = item();
      if (v && x) {
        delete replyDrafts[x.id];
        delete replyRefsBy[x.id];
        replyRec = false;
        replyTray = false;
        const other = isAgent(x) && replyPicker.model.p !== engineOf(x);
        replyMenu = false;
        // 人への返事は送ったら Done。エンジンへの返事は、作業が続くので In progress
        handOff(
          other ? `Started in ${PROVIDERS[replyPicker.model.p].name}` : `Sent to ${replyTo(x)}`,
          isAgent(x) ? "progress" : "done",
          { reply: v }
        );
      }
      return;
    }
    if (t.closest("[data-mic]")) return rec ? stopVoice(true) : startVoice(true);
    // 相談のマイクを押したら、本文側の録音はやめる（同時に2つは録らない）
    if (t.closest("[data-ak-mic]") && rec) stopVoice(false);
    if (t.closest("[data-vsend]")) return stopVoice(true);
    if (t.closest("[data-vcancel]")) return stopVoice(false);
    if (t.closest("[data-vedit]")) return editVoice();
    if (t.closest("[data-done]")) return handOff("Marked done", "done");
    if (t.closest("[data-hide]")) return openWhy();
    const hm = t.closest<HTMLElement>("[data-hmore]");
    if (hm) {
      hm.parentElement?.querySelectorAll<HTMLElement>("[data-hrow][hidden]").forEach((r) => {
        r.hidden = false;
      });
      hm.remove();
      return;
    }
    const hl = t.closest<HTMLElement>("[data-hl]");
    const f = hl?.nextElementSibling;
    if (hl && f instanceof HTMLElement) {
      f.hidden = !f.hidden;
      hl.classList.toggle("is-open", !f.hidden);
      return;
    }
    const cb = t.closest<HTMLElement>("[data-clampbtn]");
    if (cb) {
      const clamped = cb.previousElementSibling?.classList.toggle("is-clamp");
      cb.parentElement?.classList.toggle("is-open", !clamped);
      return;
    }
    const cl = t.closest<HTMLElement>("[data-clamp].is-clamp");
    if (cl) {
      cl.classList.remove("is-clamp");
      cl.parentElement?.classList.add("is-open");
      return;
    }
  });

  layer.addEventListener("click", (e) => {
    if (near(e, "[data-undo]")) return undo();
    if (near(e, "[data-whycancel]")) {
      layer.innerHTML = "";
      return;
    }
    if (near(e, "[data-whyok]")) {
      const w = layer.querySelector<HTMLInputElement>("[data-whyin]")?.value.trim(),
        x = item();
      layer.innerHTML = "";
      if (w && x) learnFromHide(x.title, w);
      handOff(w ? "Hidden · rule learned" : "Hidden", "hidden");
    }
  });

  // ---------- キー ----------
  document.addEventListener("keydown", (e) => {
    if (!isOpen() || e.isComposing || e.keyCode === 229) return;
    if (document.querySelector<HTMLElement>(".search-scrim:not([hidden])")) return;
    const typing = hits(e, "input, textarea, [contenteditable='true']");
    if (e.repeat && eat.has(e.key)) return e.preventDefault();

    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      const x = item();
      if (hits(e, "[data-replyin]"))
        root.querySelector<HTMLElement>(".itm-replywrap [data-ak-send]")?.click();
      else if (x && detail(x).draft) decide(0);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (hits(e, "[data-difin]")) {
      const b = near(e, ".dif-cm");
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        b?.querySelector<HTMLElement>("[data-difsend]")?.click();
      }
      if (e.key === "Escape") {
        b?.previousElementSibling?.classList.remove("is-cm");
        b?.remove();
      }
      return;
    }
    if (hits(e, "[data-whyin]")) {
      if (e.key === "Escape") layer.innerHTML = "";
      if (e.key === "Enter") {
        e.preventDefault();
        layer.querySelector<HTMLElement>("[data-whyok]")?.click();
      }
      return;
    }
    if (replyMenu && e.key === "Escape") {
      e.preventDefault();
      keepReply();
      replyMenu = false;
      renderDock();
      return;
    }
    if (hits(e, "[data-replyin]")) {
      if (e.key === "Escape") {
        e.preventDefault();
        if (replyRec) {
          keepReply();
          replyRec = false;
          renderDock();
        } else if (replyTray) {
          keepReply();
          replyTray = false;
          renderDock();
        } else closeReply();
      } else if (isSendKey(e)) {
        e.preventDefault();
        root.querySelector<HTMLElement>(".itm-replywrap [data-ak-send]")?.click();
      }
      return;
    }
    if (typing) return;

    if (e.key === " ") {
      e.preventDefault();
      if (!e.repeat) startVoice();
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

    if (/^[1-9]$/.test(e.key)) {
      const n = Number(e.key) - 1,
        x = item();
      if (x && detail(x).opts[n]) {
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
      // Esc は内側から順に閉じる：メニュー → 全画面 → 相談 → 成果物 → Inbox へ戻る
      case "Escape":
        if (closeMenu()) break;
        if (root.querySelector<HTMLElement>(".snd-menu")) {
          renderSend(false);
          break;
        }
        if (askPanel.closeMenu()) break;
        if (zoomIdx !== null) {
          closeZoom();
          break;
        }
        if (pageMenu) {
          pageMenu = false;
          renderPane();
          break;
        }
        if (full) toggleFull();
        else if (askOpen) closeAsk();
        else if (paneIdx !== null) closePane();
        else exit();
        break;
      case "Enter": {
        e.preventDefault();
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
        mode = "reply";
        renderDock();
        break;
      case "e":
        handOff("Marked done", "done");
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
        if (x && detail(x).opts[n]) choose(n);
        break;
      }
      case "z":
      case "o":
        undo();
        break;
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

  // current：いま開いている案件（起動したとき前の画面に戻るため）。refresh：時刻の出し方や言語が変わったとき
  return {
    open,
    exit,
    go,
    isOpen,
    done: () => handOff("Marked done", "done"),
    undo,
    current: () => (isOpen() ? (item()?.id ?? null) : null),
    refresh: () => {
      if (isOpen()) {
        render();
        renderDock();
      }
    }
  };
}
