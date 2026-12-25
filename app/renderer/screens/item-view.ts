import { calendarHtml, eventPlanHtml } from "./calendar";
import { SOURCES } from "../data/labels";
import { markdown, rich } from "../shell/markdown";
// S02 案件の本文の部品：成果物のカードと、右のパネルの中身、やり取りの1通
// 中身は裏から届いたもの（ItemDetail）。ここは、それを試作品の見た目に並べるだけで、何も持たない
import type { Artifact, ArtifactContent } from "@shared/model/artifact";
import type { ItemDetail, ItemSummary, Message } from "@shared/model/item";
import { itemSource, sourceMark } from "../shell/item-source";
import { engineName } from "../shell/agent-ui";
import { commentsHtml, imageUrl } from "../shell/composer";
import { timeLabel } from "../shell/prefs";
import { safeColor } from "../shell/project-mark";
import { esc } from "../shell/dom";
import {
  barsHtml,
  diffHtml,
  MOCKS,
  mockShot,
  photo,
  planHtml,
  POST_LOOKS,
  postImage,
  type ChartView,
  type LineNotes
} from "./artifacts";

export const ago = (at: number): string => timeLabel(at, { suffix: " ago" });

type Kind = ArtifactContent["kind"];
export type Of<K extends Kind> = Artifact & { content: Extract<ArtifactContent, { kind: K }> };
export const isKind = <K extends Kind>(a: Artifact, kind: K): a is Of<K> => a.content.kind === kind;

// ---------- 成果物（本文の中） ----------
// 成果物ごとの見え方（この窓だけ）。view：グラフか表か。mode：写真の比べ方。folded：たたんだファイル
interface ArtState {
  view: ChartView;
  mode: "side" | "slide";
  // 重ねてくらべるつまみの位置（%）
  pos: number;
  folded: Set<number>;
  // 画像の案を作っているところ
  busy: boolean;
}
const ART_STATE = new Map<string, ArtState>();
export const artState = (id: string): ArtState => {
  let s = ART_STATE.get(id);
  if (!s) ART_STATE.set(id, (s = { view: "chart", mode: "side", pos: 50, folded: new Set(), busy: false }));
  return s;
};
// 右に分けて開けるもの。名前は右のパネルの見出しになる
const OPENABLE = {
  code_change: "Code changes",
  comparison: "Options",
  prototype: "Prototype",
  image: "Photos",
  post: "Post on X"
} as const satisfies Partial<Record<Kind, string>>;
export type OpenKind = keyof typeof OPENABLE;
export const isOpenable = (a: Artifact): a is Of<OpenKind> => a.content.kind in OPENABLE;
export const artName = (a: Artifact): string =>
  isOpenable(a) && (a.content.kind !== "prototype" || !a.name) ? OPENABLE[a.content.kind] : a.name;

// 本文を描きながら、右で開けるものを集める。open：開いているもの、sel：選んでいる選択肢（どちらも番号）
export interface ArtContext {
  arts: Of<OpenKind>[];
  open: number | null;
  sel: number;
}
const CHECK = '<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7"/></svg>';

// 絵の場所。見本の絵か、files/ に置いた画像
const demo = (src: string): string | null => (src.startsWith("demo:") ? src.slice(5) : null);
const picture = (src: string, label: string): string =>
  `<img class="ph" src="${esc(imageUrl(src))}" alt="${esc(label)}">`;
function photoHtml({ src, label }: { src: string; label: string }): string {
  const d = demo(src);
  return d === "a" || d === "b" ? photo(d) : picture(src, label);
}
export function shotHtml(src: string, name: string, more = ""): string {
  const kind = MOCKS.find((k) => k === demo(src));
  return `<div class="shot${kind ? ` ${kind}` : ""}">${kind ? mockShot(kind) : picture(src, name)}${more}</div>`;
}
// AI が作った画像（投稿の見本、スレッドの作業中にできたもの）
export const madeImage = (img: { name: string; src: string } | undefined, small = false): string => {
  if (!img) return "";
  const d = demo(img.src);
  return d === null ? picture(img.src, img.name) : postImage(Number(d), small);
};

// 絵の選択肢。sel：いま選んでいる番号（0 から）。本文では押すと大きく見る（zoom）、右のパネルでは押すと選ぶ
// 選んでいるものだけ細い枠と ✓。おすすめは名前の横の小さな文字だけ
const optsHtml = (a: Of<"comparison">, sel = 0, act: "zoom" | "choose" = "zoom"): string =>
  `<div class="itm-opts n${a.content.options.length}">${a.content.options
    .map(
      ({ key, name, image, recommended }, i) =>
        `<button type="button" class="itm-opt${i === sel ? " is-chosen" : ""}" data-oi="${i}" ${act === "zoom" ? `data-zoom="${i}"` : `data-choose="${i}"`}>${shotHtml(image, name, `<span class="check">${CHECK}</span>`)}<div class="cap"><b>${esc(key)}</b><span class="nm">${esc(name)}</span>${recommended ? '<span class="rec">Recommended</span>' : ""}</div></button>`
    )
    .join("")}</div>`;
// 文章の選択肢（A・B・C）。押すと選ぶ
const choicesHtml = (a: Of<"choices">, sel = 0): string =>
  `<div class="itm-choices">${a.content.options
    .map(
      ({ key, name, description, recommended }, i) =>
        `<button type="button" class="itm-choice${i === sel ? " is-chosen" : ""}" data-oi="${i}" data-choose="${i}"><span class="l">${esc(key)}</span><span class="tx"><b>${esc(name)}</b>${description ? `<span>${esc(description)}</span>` : ""}</span>${recommended ? '<span class="rec">Recommended</span>' : ""}</button>`
    )
    .join("")}</div>`;
// X の投稿の見本。本文は小さく、右のパネルは大きく。下に AI が作った画像の案（押して選ぶ・もう1枚作る）
function postHtml(a: Of<"post">): string {
  const { images, chosen_image, account, account_name, text } = a.content,
    { busy } = artState(a.id);
  const looks = images
    .map(
      (img, i) =>
        `<button type="button" class="gen-pick${i === chosen_image ? " is-on" : ""}" data-postvar="${i}" aria-label="${esc(img.name)}">${madeImage(img, true)}</button>`
    )
    .join("");
  const more =
    images.length < POST_LOOKS.length
      ? `<button type="button" class="gen-new" data-postnew aria-label="Make another"${busy ? " disabled" : ""}>${busy ? '<span class="gen-spin"></span>' : '<svg viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9"/></svg>'}</button>`
      : "";
  return `<div class="xp is-big" data-aid="${esc(a.id)}"><div class="xp-h"><span class="xp-av">${esc([...account_name][0] ?? "")}</span><span class="xp-nm"><b>${esc(account_name)}</b><small>${esc(account)}</small></span></div><div class="xp-tx">${esc(text)}</div><div class="xp-img">${madeImage(images[chosen_image])}</div><div class="gen-row">${looks}${more}</div></div>`;
}
// 写真をくらべる：並べる｜重ねてスライド
function photosPane(a: Of<"image">): string {
  const s = artState(a.id),
    id = esc(a.id),
    [one, two] = a.content.images;
  if (!one || !two)
    return `<div class="pv-photos">${one ? `<figure><div class="img">${photoHtml(one)}</div><figcaption>${esc(one.label)}</figcaption></figure>` : ""}</div>`;
  const seg = `<div class="pv-ph-bar" data-aid="${id}"><span class="ch-seg ch-icseg"><button type="button" class="${s.mode === "side" ? "is-on" : ""}" data-phmode="side" aria-label="Side by side"><svg viewBox="0 0 16 16"><rect x="1.5" y="3.5" width="5.5" height="9" rx="1.2"/><rect x="9" y="3.5" width="5.5" height="9" rx="1.2"/></svg></button><button type="button" class="${s.mode === "slide" ? "is-on" : ""}" data-phmode="slide" aria-label="Slider"><svg viewBox="0 0 16 16"><rect x="1.5" y="3.5" width="13" height="9" rx="1.2"/><path d="M8 2v12"/></svg></button></span></div>`;
  if (s.mode === "slide")
    return `${seg}<div class="pv-slide" data-aid="${id}" style="--pos:${s.pos}%"><div class="ly">${photoHtml(one)}</div><div class="ly is-top">${photoHtml(two)}</div><i class="hd"><span></span></i><span class="lb l">Current</span><span class="lb r">New</span><input type="range" min="0" max="100" value="${s.pos}" data-phpos aria-label="Compare"></div>`;
  return `${seg}<div class="pv-photos">${[one, two].map((p) => `<figure><div class="img">${photoHtml(p)}</div><figcaption>${esc(p.label)}</figcaption></figure>`).join("")}</div>`;
}

const cardHead = (title: string, note: string, lead = ""): string =>
  `<div class="itm-art-h">${lead}<b>${esc(title)}</b>${note ? `<span class="r">${esc(note)}</span>` : ""}</div>`;

function openable(a: Of<OpenKind>, i: number, isOpen: boolean, sel: number): string {
  const cls = `itm-art is-openable${isOpen ? " is-open" : ""}`;
  const at = `data-pane="${i}"`;
  if (isKind(a, "code_change")) {
    const { files, added, removed, pull_request } = a.content;
    return `<div class="${cls}" ${at}>${cardHead("Code changes", `${files.length} files · +${added} −${removed}`, pull_request ? sourceMark("github") : "")}<div>${files
      .map(
        (f) =>
          `<div class="itm-file"><span>${esc(f.path)}</span><span class="add">+${f.added}</span><span class="del">${f.removed ? `−${f.removed}` : ""}</span></div>`
      )
      .join("")}</div></div>`;
  }
  if (isKind(a, "comparison"))
    return `<div class="itm-art is-options">${cardHead("Options", `${a.content.options.length} designs`)}<div class="itm-art-pad">${optsHtml(a, sel)}</div></div>`;
  if (isKind(a, "prototype") && !a.content.demo)
    return `<div class="${cls}" ${at}>${cardHead(artName(a), "Prototype")}<div class="itm-page">${frame(a, 0, true)}</div></div>`;
  if (isKind(a, "prototype"))
    return `<div class="${cls}" ${at}>${cardHead(artName(a), "Prototype")}<div class="itm-form">${(a.content.demo?.fields ?? []).map((f) => `<div class="fld">${esc(f)}<span></span></div>`).join("")}${a.content.demo ? `<div class="btn">${esc(a.content.demo.button)}</div>` : ""}</div></div>`;
  if (isKind(a, "image"))
    return `<div class="${cls}" style="max-width:360px" ${at}>${cardHead("Photos", a.content.caption)}<div class="itm-photos2">${a.content.images.map((p) => `<div>${photoHtml(p)}</div>`).join("")}</div></div>`;
  if (isKind(a, "post"))
    return `<div class="${cls}" style="max-width:420px" ${at}>${cardHead("Post on X", "", sourceMark("x"))}<div class="itm-post-body"><div>${esc(a.content.text)}</div><div class="img">${madeImage(a.content.images[a.content.chosen_image])}</div></div></div>`;
  return "";
}

function artifact(a: Artifact, ctx?: ArtContext): string {
  if (isOpenable(a)) {
    // 前のやり取りの中では出さない（右に開けるのは、いまの回のものだけ）
    if (!ctx) return "";
    const i = ctx.arts.push(a) - 1;
    return openable(a, i, ctx.open === i, ctx.sel);
  }
  const c = a.content;
  switch (c.kind) {
    case "choices":
      return `<div class="itm-art is-options">${isKind(a, "choices") ? choicesHtml(a, ctx?.sel ?? 0) : ""}</div>`;
    case "command":
      return `<div class="itm-code"><span class="dim">$</span> ${esc(c.line)}</div>`;
    case "error":
      return `<div class="itm-code"><span class="bad">${esc(c.line)}</span>   <span class="dim">${esc(c.note)}</span></div>`;
    case "test_result":
      return `<div class="itm-art">${a.name ? `<div class="itm-art-h"><b>${esc(a.name)}</b><span class="r add">${esc(c.summary ?? "")}</span></div>` : ""}${c.rows
        .map((r) => `<div class="itm-ok">${esc(r.name)}<span class="t">${esc(r.result)}</span></div>`)
        .join("")}</div>`;
    case "report":
      return planHtml(c);
    case "table":
      return `<div class="itm-art">${cardHead(a.name || "Table", c.note)}<table class="itm-tbl">${c.rows
        .map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`)
        .join(
          ""
        )}${c.total === null ? "" : `<tr class="total"><td>合計</td><td>${esc(c.total)}</td></tr>`}</table></div>`;
    case "chart": {
      if (c.shape.form === "bars")
        return `<div data-aid="${esc(a.id)}">${barsHtml(a.name, c.note, c.shape, artState(a.id).view)}</div>`;
      const { done, left } = c.shape;
      return `<div class="itm-art">${cardHead(a.name, `${done} / ${done + left}`)}<div class="itm-bar"><i style="flex:${done};background:var(--working)"></i><i style="flex:${left};background:var(--accent)"></i></div><div class="itm-legend"><span style="--c:var(--working)">Done ${done}</span><span style="--c:var(--accent)">${esc(c.note)}</span></div></div>`;
    }
    case "file":
      return `<div class="itm-art">${cardHead(a.name || "File", "")}</div>`;
    // 右に開けるものは、上で出している
    case "code_change":
    case "comparison":
    case "image":
    case "post":
    case "prototype":
      return "";
  }
}

// ---------- 成果物（右のパネルで大きく） ----------
export type Device = "desk" | "tablet" | "phone";
export const DEVICE: Record<Device, string> = { desk: "560px", tablet: "400px", phone: "280px" };
// 試作品のページ。右のパネルの「Page」で切り替える
export const FORM_PAGES = ["入力", "確認", "完了"];
export const pageNames = (a: Of<"prototype">) =>
  a.content.demo ? FORM_PAGES : a.content.html_pages.map((p) => p.name);
function frame(a: Of<"prototype">, page: number, small = false) {
  if (!/^art_[0-9a-f-]{36}$/.test(a.id) || !a.content.html_pages[page]) return "";
  return `<iframe class="pv-page" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer" ${small ? "inert tabindex=-1" : ""} src="octree-page://${page}-${a.id.slice(4)}/"></iframe>`;
}
function formPage(a: Of<"prototype">, page: number): string {
  if (!a.content.demo) return frame(a, page) + '<div class="pane-cover"></div>';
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
  const { fields = [], button = "" } = a.content.demo ?? {};
  return `<div class="pv-form"><h3>ご予約</h3><p class="sub">喫茶ミナト</p>${fields.map((f) => `<div class="fld">${esc(f)}<span></span></div>`).join("")}<div class="btn">${esc(button)}</div></div>`;
}
export function paneCanvas(
  a: Of<OpenKind>,
  d: ItemDetail,
  notes: Omit<LineNotes, "sent">,
  sel = 0,
  page = 0
): string {
  if (isKind(a, "prototype")) return formPage(a, page);
  if (isKind(a, "comparison")) return `<div class="pv-compare">${optsHtml(a, sel, "choose")}</div>`;
  if (isKind(a, "code_change"))
    return `<div data-aid="${esc(a.id)}">${diffHtml(a.id, a.content.files, artState(a.id).folded, { ...notes, sent: d.messages.flatMap((m) => m.comments) })}</div>`;
  if (isKind(a, "image")) return photosPane(a);
  return isKind(a, "post") ? postHtml(a) : "";
}

// ---------- やり取り ----------
const paras = (m: Message): string[] => (m.body ?? "").split("\n\n").filter(Boolean);
const artsOf = (d: ItemDetail, m: Message): Artifact[] => d.artifacts.filter((a) => a.message_id === m.id);
// 本文に並べる1通（下書きは下の枠に出す。作業の記録とコマンドは、まとめとして名前を付けたものだけ。残りはスレッドの画面に出す）
const shown = (m: Message): boolean =>
  m.kind === "work_log" ? !!m.label && m.work?.kind !== "moved" : m.kind !== "draft" && m.kind !== "command";
export const earlier = (d: ItemDetail): Message[] =>
  d.messages.filter((m) => m.seq < d.current_from_seq && shown(m));
export const current = (d: ItemDetail): Message[] =>
  d.messages.filter((m) => m.seq >= d.current_from_seq && shown(m));

// 名前の頭の1文字。@hiro_dev のような名前は、書き方も名前のうちなので大文字にしない
function initial(m: Message): string {
  const c = [...(m.author_name ?? "")][0] ?? "";
  return m.author_address === `@${m.author_name}` ? c : c.toUpperCase();
}
const agentMark = (m: Message, x: ItemSummary): string =>
  x.app ? itemSource(x).mark : sourceMark(m.engine ?? itemSource(x).engine ?? "claude_code");

// 止まった理由の題（engines/runtime-failure）だけは、本プロダクトの文なので画面の言語で出す。本文は付かない
const own = (m: Message): boolean => m.failed && m.body === null;
// エージェントの報告と問いは、箇条書きや強調があれば整えて見せる
function textHtml(m: Message, ps: string[]): string {
  const text = ps.join("\n\n");
  if (m.author_kind === "agent" && ["report", "question"].includes(m.kind) && rich(text))
    return `<div class="itm-p md-report" translate="no">${markdown(text)}</div>`;
  return ps.map((p) => `<p class="itm-p"${own(m) ? "" : ' translate="no"'}>${esc(p)}</p>`).join("");
}
// 本文が長いときは3行でたたむ（下がうっすら消える）。押すと全部。文字のボタンは置かない
export function bodyHtml(m: Message, ps: string[]): string {
  const h = textHtml(m, ps);
  if (ps.join("").length < 140) return h;
  return `<div class="itm-bodywrap"><div class="itm-body is-clamp" data-clamp>${h}</div><button type="button" class="itm-bodymore" data-clampbtn aria-label="Show all"><svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg></button></div>`;
}
export function toggleBody(target: Element): void {
  const body =
    target.closest("[data-clampbtn]")?.previousElementSibling ?? target.closest("[data-clamp].is-clamp");
  if (body) body.parentElement?.classList.toggle("is-open", !body.classList.toggle("is-clamp"));
}
export function triggerHtml(trigger: ItemDetail["trigger"]): string {
  if (!trigger) return "";
  const { source, sender, title, at, item_id } = trigger;
  const who = sender || SOURCES[source].name;
  return `<button type="button" class="itm-trigger" data-trigger="${esc(item_id)}" aria-label="${esc(who + " · " + title)}">${sourceMark(source)}<b translate="no" data-full>${esc(who)}</b><span class="tx" translate="no" data-full>${esc(title)}</span><span>${timeLabel(at)}</span></button>`;
}
function triggerFor(m: Message, d: ItemDetail): string {
  return d.trigger && m === d.messages.find((x) => x.author_kind === "user") ? triggerHtml(d.trigger) : "";
}
// 前のやり取り：1回を1行に。最初に頼んだことと、最後の1回だけ見せて、あいだは「⋯」にたたむ。行を押すと、その回だけ全文
export function histHtml(d: ItemDetail): string {
  const list = earlier(d);
  if (!list.length) return "";
  const mid = list.length > 2 ? list.length - 2 : 0;
  const rows = list.map((m, i) => {
    const me = m.author_kind === "user";
    const mark = me
      ? '<span class="itm-hme"></span>'
      : !d.item.app && m.author_kind === "person"
        ? `<span class="itm-hav" style="background:${safeColor(m.author_color)}">${esc(initial(m))}</span>`
        : agentMark(m, d.item);
    const ps = [m.headline, ...paras(m)].filter((p) => p !== null);
    const hide = mid && i > 0 && i < list.length - 1;
    return `<div class="itm-hrow${me ? " is-you" : ""}" data-hrow${hide ? " hidden" : ""}><button type="button" class="itm-hl" data-hl>${mark}<span class="tx"${own(m) ? "" : ' translate="no"'}>${esc(ps[0] ?? m.comments[0]?.body ?? "")}</span><span class="t">${ago(m.at)}</span></button><div class="itm-hfull" hidden>${textHtml(m, ps)}${commentsHtml(m.comments)}${artsOf(
      d,
      m
    )
      .map((a) => artifact(a))
      .join("")}</div>${triggerFor(m, d)}</div>`;
  });
  if (mid)
    rows.splice(
      1,
      0,
      `<button type="button" class="itm-hmore" data-hmore aria-label="Show ${mid} more"><span>⋯</span>${mid}</button>`
    );
  return `<div class="itm-hist">${rows.join("")}</div>`;
}

export function turnHtml(m: Message, d: ItemDetail, ctx: ArtContext): string {
  const x = d.item,
    t = ago(m.at);
  const ps = paras(m);
  const arts = artsOf(d, m)
    .map((a) => artifact(a, ctx))
    .join("");
  if (m.author_kind === "user")
    return `<div class="itm-turn"><div class="itm-th"><span class="itm-av" style="background:#7a7a7a">中</span><b>You</b><span class="t">${t}</span></div>${ps.map((p) => `<p class="itm-p" translate="no">${esc(p)}</p>`).join("")}${commentsHtml(m.comments)}${triggerFor(m, d)}</div>`;
  if (!x.app && m.author_kind === "person")
    return `<div class="itm-turn"><div class="itm-th"><span class="itm-av" style="background:${safeColor(m.author_color)}">${esc(initial(m))}</span><b translate="no">${esc(m.author_name ?? "")}</b><span class="sub" translate="no">${esc(m.author_address ?? "")}</span><span class="t">${itemSource(x).mark} ${t}</span></div>${m.quote ? `<div class="itm-quote" translate="no">${bodyHtml(m, m.quote.split(/\n{2,}/))}</div>` : ""}${d.event && m === d.messages.findLast((a) => a.author_kind === "person") ? calendarHtml(d.event, x.title, m.body ?? "", (text) => bodyHtml(m, text.split(/\n{2,}/))) : ps.map((p) => `<p class="itm-p" translate="no">${esc(p)}</p>`).join("")}${arts}</div>`;
  const options = d.proposal?.options;
  const plan =
    m.kind === "proposal" && m === d.messages.findLast((a) => a.kind === "proposal")
      ? options
        ? (options[ctx.sel]?.event ?? options.find((o) => o.event)?.event)
        : d.change
      : null;
  const card = plan ? eventPlanHtml(plan, (text) => bodyHtml(m, text.split(/\n{2,}/))) : "";
  // 答えを待って止まっているのは、許可を聞いているときだけ
  const paused = !x.app && d.request && d.request.kind !== "question" && m === current(d).at(-1);
  return `<div class="itm-turn${m.failed ? " is-fail" : ""}"><div class="itm-th"><span class="itm-av app">${agentMark(m, x)}</span><b>${esc(x.app?.name ?? engineName(m.engine ?? itemSource(x).engine ?? "claude_code"))}</b>${m.label ? `<span class="sub">${esc(m.label)}</span>` : ""}<span class="t">${plan ? sourceMark("google_calendar") + " " : ""}${t}</span></div>${!plan && m.headline ? `<p class="itm-q"${own(m) ? "" : ' translate="no"'}>${esc(m.headline)}</p>` : ""}${bodyHtml(m, ps)}${card}${arts}${paused ? '<div class="itm-paused">Work is paused until you answer</div>' : ""}</div>`;
}
