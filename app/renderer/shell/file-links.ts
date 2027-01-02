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
const known = new Map<string, Map<string, Known>>();
const AGAIN = 10000;
const MAX = 100;
const redraws = new Set<() => void>();
export const onFiles = (redraw: () => void): void => void redraws.add(redraw);

let waiting = new Map<string, Set<string>>();
function flush(): void {
  const asks = waiting;
  waiting = new Map();
  for (const [item_id, names] of asks) {
    const list = [...names].slice(0, MAX);
    store.call("find_files", { item_id, names: list }).then(
      ({ files }) => {
        const mine = known.get(item_id);
        for (const { name, path, line } of files) mine?.set(name, { at: { path, line }, asked: Date.now() });
        if (files.length) for (const redraw of redraws) redraw();
      },
      // 分からなければ、ふつうの文字のまま
      () => {}
    );
  }
}
// 場所が分かっていれば返す。まだなら裏に聞く
export function fileAt(d: ItemDetail, name: string): FileAt | null {
  if (!d.run) return null;
  const id = d.item.id,
    mine = known.get(id) ?? new Map<string, Known>();
  known.set(id, mine);
  const was = mine.get(name);
  if (!was?.at && (!was || Date.now() - was.asked > AGAIN)) {
    mine.set(name, { at: null, asked: Date.now() });
    if (!waiting.size) setTimeout(flush);
    waiting.set(id, (waiting.get(id) ?? new Set()).add(name));
  }
  return was?.at ?? null;
}
// 開こうとしたら、もうなかった
export const forgetFile = (d: ItemDetail, path: string): void => {
  const mine = known.get(d.item.id);
  for (const [name, { at }] of mine ?? [])
    if (at?.path === path) mine?.set(name, { at: null, asked: Date.now() });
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
