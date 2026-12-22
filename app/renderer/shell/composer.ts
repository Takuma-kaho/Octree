// 入力欄（1つの部品）。相談・新しいスレッド（最初と返信）・案件への返信で、同じものを使う
// - 並び：[＋][モデル] ……… [マイク][送る]。右端は操作だけなので、狭くても送るが消えない
// - 場所ごとに変えるのは、入力欄の薄い文字・モデルを出すか（人への返信では出さない）・大きさ（新しいスレッドの最初だけ大きい）だけ
// - 狭いときは、考える深さ（Medium など）を隠し、モデル名は省略する（styles/agent-ui.css）
// 押したときの動きは、各画面が data-ak-* を見て行う（send・mic・attach・model・addref・image・unref・file）
import { IC, micHtml, sendHtml, type ModelPicker } from "./agent-ui";
import type { Attachment, AttachmentView } from "@shared/model/item";
import { esc } from "./dom";
import { toast } from "./toast";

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
export type Ref = FileRef | PinRef | ArtRef;
// もう裏にあるもの（自動の作業を直すとき、前に付けたもの）
export type KeptRef = AttachmentView & { kind: "image" | "file"; src: string };
export const toAttachment = (r: Ref): Attachment =>
  r.kind === "pin"
    ? { kind: "pin", pin_id: r.id }
    : r.kind === "artifact"
      ? { kind: "artifact", artifact_id: r.id }
      : r;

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

// 絵の場所として style に入れてよいもの（files/ の中）だけを、画面から読める住所にする
export function imageUrl(src: string | null): string {
  const file = /^file:([A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+)$/.exec(src ?? "");
  return file?.[1] ? `app://octree/files/${file[1]}` : "";
}
// まだ送っていない画像。描くたびに大きな文字を並べないよう、短い住所にして使い回す
const previews = new WeakMap<FileRef, string>();
function preview(r: FileRef): string {
  let url = previews.get(r);
  if (url === undefined) {
    const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
    previews.set(r, (url = URL.createObjectURL(new Blob([bytes], { type: r.mime }))));
  }
  return url;
}
const thumb = (url: string, name: string, rm = ""): string =>
  `<span class="ak-thumb"${url ? ` style="background-image:url('${url}')"` : ""} title="${esc(name)}">${rm}</span>`;
const pinChip = (id: string, n: number, label: string, rm = ""): string =>
  `<span class="ak-ref" data-ak-flash="${esc(id)}" title="Show Pin ${n}"><span class="pin">${n}</span>${esc(label)}${rm}</span>`;
const docChip = (name: string, rm = ""): string =>
  `<span class="ak-ref is-art">${IC.doc}${esc(name)}${rm}</span>`;

// つけたもののチップ（画像・ピン・成果物・ファイル）。× で外す
export function refHtml(r: Ref | KeptRef, i: number, unrefAttr = "data-ak-unref"): string {
  const rm = `<button type="button" class="x" ${unrefAttr}="${i}" aria-label="Remove">${IC.x}</button>`;
  if (r.kind === "image") return thumb("src" in r ? imageUrl(r.src) : preview(r), r.name, rm);
  if (r.kind === "pin") return pinChip(r.id, r.n, r.label, rm);
  return docChip(r.kind === "artifact" ? r.label : r.name, rm);
}
// 送ったあとのチップ。名前だけでは分からないもの（ピンの場所など）は、label で補う
export function viewHtml(a: AttachmentView, label?: string): string {
  if (a.kind === "image") return thumb(imageUrl(a.src), a.name);
  if (a.kind === "pin") return pinChip(a.src ?? "", Number(/\d+/.exec(a.name)?.[0] ?? 0), label ?? "");
  return docChip(label ?? a.name);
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

// 選んだ・貼りつけた・落としたファイルを読む。画像として出せない形式は、ファイルとして付ける
const LIMIT = 10 * 1024 * 1024;
export async function readFiles(
  files: Iterable<File> | null | undefined,
  { imagesOnly = false }: { imagesOnly?: boolean } = {}
): Promise<FileRef[]> {
  const list = [...(files ?? [])].filter((f) => !imagesOnly || f.type.startsWith("image/"));
  const small = list.filter((f) => f.size <= LIMIT);
  if (small.length < list.length)
    toast(list.find((f) => f.size > LIMIT)?.name ?? "", "Files can be up to 10 MB");
  return Promise.all(
    small.map(async (f): Promise<FileRef> => {
      const url = await dataUrl(f);
      return {
        kind: /^image\/(png|jpeg|webp)$/.test(f.type) ? "image" : "file",
        name: f.name || "image.png",
        mime: f.type || "application/octet-stream",
        data: url.slice(url.indexOf(",") + 1)
      };
    })
  );
}
const dataUrl = (f: File): Promise<string> =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => fail(new Error("file could not be read"));
    reader.readAsDataURL(f);
  });
