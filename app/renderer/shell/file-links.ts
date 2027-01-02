// 答えに出てきたファイル名を、押せるようにする（押すと、右で中身を読める）
// - 押せるのは、作業したフォルダに本当にあるものだけ。あるかどうかは裏に聞き、分かったら描き直す
import type { ItemDetail } from "@shared/model/item";
import { store } from "../store";
import { esc, near } from "./dom";

// フォルダの中の場所と、書いてあった行
export interface FileAt {
  path: string;
  line: number | null;
}
// 案件ごとの、名前 → 場所。なかったものは null（あとで作られることがあるので、しばらくしたら聞き直す）
interface Known {
  at: FileAt | null;
  asked: number;
}
const known = new Map<string, { folder: string; files: Map<string, Known> }>();
const AGAIN = 10000;
// 1回に聞ける数と、名前の長さ（shared/ops の find_files と同じ）
const MAX = 100;
const LONG = 1000;
// 覚えておく案件の数。古いものから忘れる
const KEEP = 50;
// 別のプロジェクトへ移すと、同じ名前でも別のファイルになる
export const folderOf = ({ item, run }: ItemDetail): string =>
  JSON.stringify([item.project_id, run?.id, run?.folder_path, run?.separate_copy]);
function filesOf(d: ItemDetail): Map<string, Known> {
  const id = d.item.id,
    folder = folderOf(d),
    was = known.get(id);
  if (was?.folder === folder) return was.files;
  known.delete(id);
  const files = new Map<string, Known>();
  known.set(id, { folder, files });
  const [oldest] = known.keys();
  if (known.size > KEEP && oldest !== undefined) known.delete(oldest);
  return files;
}
const redraws = new Set<() => void>();
export const onFiles = (redraw: () => void): void => void redraws.add(redraw);

let waiting = new Map<string, { files: Map<string, Known>; names: Set<string> }>();
function flush(): void {
  const asks = waiting;
  waiting = new Map();
  for (const [item_id, { files: mine, names }] of asks) {
    const list = [...names];
    for (let i = 0; i < list.length; i += MAX)
      store.call("find_files", { item_id, names: list.slice(i, i + MAX) }).then(
        ({ files }) => {
          for (const { name, path, line } of files) mine.set(name, { at: { path, line }, asked: Date.now() });
          if (files.length) for (const redraw of redraws) redraw();
        },
        // 分からなければ、ふつうの文字のまま
        () => {}
      );
  }
}
// 場所が分かっていれば返す。まだなら裏に聞く
export function fileAt(d: ItemDetail, name: string): FileAt | null {
  if (!d.run || !name || name.length > LONG) return null;
  const files = filesOf(d),
    was = files.get(name);
  if (!was?.at && (!was || Date.now() - was.asked > AGAIN)) {
    files.set(name, { at: null, asked: Date.now() });
    if (!waiting.size) setTimeout(flush);
    const id = d.item.id,
      asks = waiting.get(id);
    if (asks?.files === files) asks.names.add(name);
    else waiting.set(id, { files, names: new Set([name]) });
  }
  return was?.at ?? null;
}
// 開こうとしたら、もうなかった
export const forgetFile = (d: ItemDetail, path: string): void => {
  const files = filesOf(d);
  for (const [name, { at }] of files) if (at?.path === path) files.set(name, { at: null, asked: Date.now() });
};

const CODE = /<code(?: data-file="([^"]*)")?>([^<]+)<\/code>/g;
const PLAIN: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"' };
const plain = (s: string): string => s.replace(/&(amp|lt|gt|quot);/g, (_, k: string) => PLAIN[k] ?? "");
// ファイルの名前らしいもの。コマンドや式、版の番号は聞かない
const looksLike = (s: string): boolean =>
  s.length <= 400 && /^[^\s`<>|*?"'(){};=$]+$/.test(s) && /[./]/.test(s) && !/^(?:https?:|v?[\d.]+$)/.test(s);
export const fileAttr = ({ path, line }: FileAt): string =>
  `data-openfile="${esc(path)}"${line ? ` data-at="${line}"` : ""}`;
// 整えた文（shell/markdown）の中の名前を、押せるものに替える
export const linkFiles = (html: string, d: ItemDetail): string =>
  html.replace(CODE, (all, target: string | undefined, text: string) => {
    const name = plain(target ?? text);
    const at = target || looksLike(name) ? fileAt(d, name) : null;
    return at ? `<code class="md-file" role="button" tabindex="0" ${fileAttr(at)}>${text}</code>` : all;
  });
// 押したもの。ファイル名でなければ null
export function pressedFile(t: Element): FileAt | null {
  const el = t.closest<HTMLElement>("[data-openfile]");
  return el?.dataset.openfile ? { path: el.dataset.openfile, line: Number(el.dataset.at) || null } : null;
}
// 文の中の名前はボタンの部品ではないので、Enter は自分で受ける
if (typeof document !== "undefined")
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) near(e, ".md-file")?.click();
  });
