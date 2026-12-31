// 入力欄（1つの部品）。相談・新しいスレッド（最初と返信）・案件への返信で、同じものを使う
// - 並び：[＋][モデル] ……… [マイク][送る]。右端は操作だけなので、狭くても送るが消えない
// - 場所ごとに変えるのは、入力欄の薄い文字・モデルを出すか（人への返信では出さない）・大きさ（新しいスレッドの最初だけ大きい）だけ
// - 狭いときは、考える深さ（Medium など）を隠し、モデル名は省略する（styles/agent-ui.css）
// 押したときの動きは、各画面が data-ak-* を見て行う（send・mic・attach・model・addref・image・unref・file）
import { IC, micHtml, sendHtml, type ModelPicker } from "./agent-ui";
import type { Attachment, AttachmentView, DiffComment } from "@shared/model/item";
import { esc } from "./dom";
import { preview } from "./previews";

// 入力欄につけたもの（まだ送っていないもの）。画像とファイルは、裏に渡す形（base64）のまま持つ
export type FileRef = Extract<Attachment, { data: string }>;
export interface PinRef {
  kind: "pin";
  id: string;
  n: number;
  label: string;
}
export interface ArtRef {
  kind: "artifact";
  id: string;
  label: string;
}
// 相談のチャットをまるごと。label は最初の質問
export interface ChatRef {
  kind: "chat";
  id: string;
  label: string;
}
// 差分の1行へのコメント。id は持たない（書き直したものは、送っている途中の前のものとは別）
export type CommentRef = DiffComment & { kind: "comment" };
export type Ref = FileRef | PinRef | ArtRef | ChatRef | CommentRef;
// もう裏にあるもの（自動の作業を直すとき、前に付けたもの）
export type KeptRef = AttachmentView & { kind: "image" | "file"; src: string };
// 裏に渡す形。コメントだけは、付けたものとは別に渡す
export const toAttachments = (refs: Ref[]): Attachment[] =>
  refs.flatMap((r): Attachment[] =>
    r.kind === "comment"
      ? []
      : r.kind === "pin"
        ? [{ kind: "pin", pin_id: r.id }]
        : r.kind === "artifact"
          ? [{ kind: "artifact", artifact_id: r.id }]
          : r.kind === "chat"
            ? [{ kind: "chat", chat_id: r.id }]
            : [r]
  );
export const toComments = (refs: Ref[]): DiffComment[] =>
  refs.flatMap((r) =>
    r.kind === "comment"
      ? [{ artifact_id: r.artifact_id, path: r.path, side: r.side, line: r.line, body: r.body }]
      : []
  );

// o：{ input, text, placeholder, aria, refs, unrefAttr, rec, tray, trayOn, picker, modelOn, anim, cls, file, accept }
// - input：入力欄につける印（例 data-askin）。キーの動きは各画面がこれで見分ける
// - tray：＋ のトレイ（trayHtml の結果）。開いていなければ空
// - picker：モデルの部品。null ならモデルを出さない
// - noSend：送る（↑）を出さない（決めるボタンが別にあるとき。自動の作業を作る画面）
export interface ComposerOptions {
  recipients?: string;
  input: string;
  text: string;
  placeholder: string;
  aria?: string;
  refs: (Ref | KeptRef)[];
  unrefAttr?: string;
  rec: boolean;
  tray: string;
  trayOn: boolean;
  picker: ModelPicker | null;
  modelOn: boolean;
  anim: boolean;
  cls?: string;
  file?: string;
  noSend?: boolean;
  // 送れるか。決めなければ、書いたものか付けたものがあるとき
  ready?: boolean | undefined;
  // 送る（↑）の場所に出す ■・▶。出さないなら空
  halt?: string;
}
export function composerHtml(o: ComposerOptions): string {
  const { refs, text } = o;
  return `<div class="ak-cwrap${o.cls ? ` ${o.cls}` : ""}">
      ${o.tray}
      <div class="ak-comp${o.rec ? " is-rec" : ""}" data-ak-comp>
        ${o.recipients ?? ""}
        ${refs.length ? `<div class="ak-attrow">${refs.map((r, i) => refHtml(r, i, o.unrefAttr)).join("")}</div>` : ""}
        <textarea translate="no" ${o.input} rows="1" placeholder="${esc(o.rec ? "Listening…" : o.placeholder)}"${o.aria ? ` aria-label="${esc(o.aria)}"` : ""}>${esc(text)}</textarea>
        <div class="ak-tool">
          <button type="button" class="ak-tb${o.trayOn ? " is-on" : ""}" data-ak-attach aria-label="Add">${IC.plus}</button>
          ${o.picker ? o.picker.trigHtml(o.modelOn) : ""}
          <span class="grow"></span>
          ${micHtml(o.rec)}
          ${o.noSend ? "" : o.halt && !text.trim() && !refs.length ? o.halt : sendHtml(o.ready ?? (!!text.trim() || refs.length > 0))}
        </div>
      </div>
      ${o.modelOn && o.picker ? o.picker.html(o.anim) : ""}
      <input type="file" multiple hidden ${o.file || "data-ak-file"}>
    </div>`;
}

// 絵の場所として style に入れてよいもの（files/ の中）だけを、画面から読める住所にする
export function imageUrl(src: string | null): string {
  const file = /^file:([A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+)$/.exec(src ?? "");
  return file?.[1] ? `app://octree/files/${file[1]}` : "";
}
const thumb = (url: string, name: string, rm = ""): string =>
  `<span class="ak-thumb"${url ? ` style="background-image:url('${url}')"` : ""} role="img" aria-label="${esc(name)}">${rm}</span>`;
const pinChip = (id: string, n: number, label: string, rm = ""): string =>
  `<span class="ak-ref" data-ak-flash="${esc(id)}"><span class="pin">${n}</span>${esc(label)}${rm}</span>`;
const docChip = (name: string, rm = ""): string =>
  `<span class="ak-ref is-art">${IC.doc}${esc(name)}${rm}</span>`;
const chatChip = (title: string, rm = ""): string =>
  `<span class="ak-ref is-chat">${IC.chat}<span class="tx" translate="no" data-full="${esc(title)}">${esc(title)}</span>${rm}</span>`;
const placeOf = (c: DiffComment): string => `${c.path.split("/").at(-1) ?? ""}:${c.line}`;

// つけたもののチップ（画像・ピン・成果物・ファイル・行へのコメント）。× で外す
export function refHtml(r: Ref | KeptRef, i: number, unrefAttr = "data-ak-unref"): string {
  const rm = `<button type="button" class="x" ${unrefAttr}="${i}" aria-label="Remove">${IC.x}</button>`;
  if (r.kind === "image") return thumb("src" in r ? imageUrl(r.src) : preview(r), r.name, rm);
  if (r.kind === "pin") return pinChip(r.id, r.n, r.label, rm);
  if (r.kind === "chat") return chatChip(r.label, rm);
  if (r.kind === "comment")
    return `<span class="ak-ref is-line" data-ak-line="${i}">${IC.chat}<span translate="no" data-full="${esc(`${r.path}:${r.line}`)}">${esc(placeOf(r))}</span>${rm}</span>`;
  return docChip(r.kind === "artifact" ? r.label : r.name, rm);
}
// 送ったあとのチップ。名前だけでは分からないもの（ピンの場所など）は、label で補う
export function viewHtml(a: AttachmentView, label?: string): string {
  if (a.kind === "image") return thumb(imageUrl(a.src), a.name);
  if (a.kind === "chat") return chatChip(a.name);
  if (a.kind === "pin") return pinChip(a.src ?? "", Number(/\d+/.exec(a.name)?.[0] ?? 0), label ?? "");
  return docChip(label ?? a.name);
}
// 送ったあとのコメント。どの行に何を書いたかの一覧
export const commentsHtml = (list: DiffComment[]): string =>
  list.length
    ? `<ul class="ak-cmts">${list.map((c) => `<li><code data-full="${esc(`${c.path}:${c.line}`)}">${esc(placeOf(c))}</code><span translate="no">${esc(c.body)}</span></li>`).join("")}</ul>`
    : "";

// ＋ のトレイ（入力欄と同じ幅で、入力欄の後ろに重なる）
// refs：つけられるもの（ピン・成果物）。画像もファイルも「File」の1行から選ぶ
export interface TrayOptions {
  refs?: (PinRef | ArtRef)[];
  anim: boolean;
  addAttr?: string;
}
export function trayHtml({ refs = [], anim, addAttr = "data-ak-addref" }: TrayOptions): string {
  return `<div class="ak-tray${anim ? " is-new" : ""}" role="menu">
      ${refs.length ? `<div class="sec">Reference</div>${refs.map((o, k) => `<button type="button" role="menuitem" ${addAttr}="${k}">${o.kind === "pin" ? `<span class="pin">${o.n}</span><span class="nm">Pin ${o.n} · ${esc(o.label)}</span>` : `${IC.doc}<span class="nm">${esc(o.label)}</span>`}</button>`).join("")}<div class="hr"></div>` : ""}
      <button type="button" role="menuitem" data-ak-addfile>${IC.doc}<span class="nm">File</span></button>
    </div>`;
}

// 入力欄の高さを中身に合わせる
export function fitInput(t: HTMLElement, max = 140): void {
  t.style.height = "auto";
  t.style.height = `${Math.min(max, t.scrollHeight)}px`;
}
