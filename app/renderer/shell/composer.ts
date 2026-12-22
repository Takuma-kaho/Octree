// 入力欄（1つの部品）。相談・新しいスレッド（最初と返信）・案件への返信で、同じものを使う
// - 並び：[＋][モデル] ……… [マイク][送る]。右端は操作だけなので、狭くても送るが消えない
// - 場所ごとに変えるのは、入力欄の薄い文字・モデルを出すか（人への返信では出さない）・大きさ（新しいスレッドの最初だけ大きい）だけ
// - 狭いときは、考える深さ（Medium など）を隠し、モデル名は省略する（styles/agent-ui.css）
// 押したときの動きは、各画面が data-ak-* を見て行う（send・mic・attach・model・addref・image・unref・file）
import { IC, micHtml, sendHtml, type ModelPicker } from "./agent-ui";
import { esc } from "./dom";

// 入力欄につけたもの。相談と返信では、ピンと成果物も参照できる
export interface ImageRef {
  kind: "img";
  url: string;
  name: string;
  id?: undefined;
  n?: undefined;
  label?: undefined;
}
export interface FileRef {
  kind: "file";
  name: string;
  id?: undefined;
  n?: undefined;
  label?: undefined;
}
export interface PinRef {
  kind: "pin";
  id: string;
  n: number;
  label: string;
}
export interface ArtRef {
  kind: "art";
  label: string;
  id?: undefined;
  n?: undefined;
}
export type Ref = ImageRef | FileRef | PinRef | ArtRef;

// o：{ input, text, placeholder, aria, refs, unrefAttr, rec, tray, trayOn, picker, modelOn, anim, cls, file, accept }
// - input：入力欄につける印（例 data-askin）。キーの動きは各画面がこれで見分ける
// - tray：＋ のトレイ（trayHtml の結果）。開いていなければ空
// - picker：モデルの部品。null ならモデルを出さない
// - noSend：送る（↑）を出さない（決めるボタンが別にあるとき。自動の作業を作る画面）
export interface ComposerOptions {
  input: string;
  text: string;
  placeholder: string;
  aria?: string;
  refs: Ref[];
  unrefAttr?: string;
  rec: boolean;
  tray: string;
  trayOn: boolean;
  picker: ModelPicker | null;
  modelOn: boolean;
  anim: boolean;
  cls?: string;
  file?: string;
  accept?: string;
  noSend?: boolean;
  // 送る（↑）の場所に出す ■・▶。出さないなら空
  halt?: string;
}
export function composerHtml(o: ComposerOptions): string {
  const { refs, text } = o;
  return `<div class="ak-cwrap${o.cls ? ` ${o.cls}` : ""}">
      ${o.tray}
      <div class="ak-comp${o.rec ? " is-rec" : ""}" data-ak-comp>
        ${refs.length ? `<div class="ak-attrow">${refs.map((r, i) => refHtml(r, i, o.unrefAttr)).join("")}</div>` : ""}
        <textarea ${o.input} rows="1" placeholder="${esc(o.rec ? "Listening…" : o.placeholder)}"${o.aria ? ` aria-label="${esc(o.aria)}"` : ""}>${esc(text)}</textarea>
        <div class="ak-tool">
          <button type="button" class="ak-tb${o.trayOn ? " is-on" : ""}" data-ak-attach aria-label="Add" title="Add">${IC.plus}</button>
          ${o.picker ? o.picker.trigHtml(o.modelOn) : ""}
          <span class="grow"></span>
          ${micHtml(o.rec)}
          ${o.noSend ? "" : o.halt && !text.trim() && !refs.length ? o.halt : sendHtml(!!text.trim() || refs.length > 0)}
        </div>
      </div>
      ${o.modelOn && o.picker ? o.picker.html(o.anim) : ""}
      <input type="file" multiple hidden ${o.file || "data-ak-file"}${o.accept ? ` accept="${o.accept}"` : ""}>
    </div>`;
}

// つけたもののチップ（画像・ピン・成果物・ファイル）。i が負なら消すボタンなし（送ったあとの吹き出し）
export function refHtml(r: Ref, i: number, unrefAttr = "data-ak-unref"): string {
  const rm =
    i >= 0 ? `<button type="button" class="x" ${unrefAttr}="${i}" aria-label="Remove">${IC.x}</button>` : "";
  if (r.kind === "img")
    return `<span class="ak-thumb" style="background-image:url('${r.url}')" title="${esc(r.name)}">${rm}</span>`;
  if (r.kind === "pin")
    return `<span class="ak-ref" data-ak-flash="${esc(r.id)}" title="Show Pin ${r.n}"><span class="pin">${r.n}</span>${esc(r.label)}${rm}</span>`;
  return `<span class="ak-ref is-art">${IC.doc}${esc(r.kind === "art" ? r.label : r.name)}${rm}</span>`;
}

// ＋ のトレイ（入力欄と同じ幅で、入力欄の後ろに重なる）
// refs：つけられるもの（ピン・成果物）。imgAttr・fileAttr：画像・ファイルの行につける印（fileAttr がなければファイルの行は出さない）
export interface TrayOptions {
  refs?: (PinRef | ArtRef)[];
  anim: boolean;
  addAttr?: string;
  imgAttr?: string;
  fileAttr?: string;
}
export function trayHtml({
  refs = [],
  anim,
  addAttr = "data-ak-addref",
  imgAttr = "data-ak-image",
  fileAttr = ""
}: TrayOptions): string {
  return `<div class="ak-tray${anim ? " is-new" : ""}" role="menu">
      ${refs.length ? `<div class="sec">Reference</div>${refs.map((o, k) => `<button type="button" role="menuitem" ${addAttr}="${k}">${o.kind === "pin" ? `<span class="pin">${o.n}</span><span class="nm">Pin ${o.n} · ${esc(o.label)}</span>` : `${IC.doc}<span class="nm">${esc(o.label)}</span>`}</button>`).join("")}<div class="hr"></div>` : ""}
      <button type="button" role="menuitem" ${imgAttr}>${IC.image}<span class="nm">Image</span><kbd>⌘V</kbd></button>
      ${fileAttr ? `<button type="button" role="menuitem" ${fileAttr}>${IC.doc}<span class="nm">File</span></button>` : ""}
    </div>`;
}

// 入力欄の高さを中身に合わせる
export function fitInput(t: HTMLElement, max = 140): void {
  t.style.height = "auto";
  t.style.height = `${Math.min(max, t.scrollHeight)}px`;
}

// 貼りつけ・落としたファイルから、画像のチップを作る
export const imageRefs = (files: Iterable<File> | null | undefined): ImageRef[] =>
  [...(files || [])]
    .filter((f) => f.type.startsWith("image/"))
    .map((f): ImageRef => ({ kind: "img", url: URL.createObjectURL(f), name: f.name || "image.png" }));
