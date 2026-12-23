// まだ送っていない画像の住所。描くたびに大きな文字を並べないよう、短い住所にして使い回す
// 住所を作ると、画像は手放すまで窓に残る。外した・送った・捨てたら手放す
import type { FileRef } from "./composer";

const urls = new Map<FileRef, string>();
// もう持ち主はいないが、まだ画面に出ているかもしれないもの
const gone = new Set<FileRef>();
let timer = 0;

export function preview(r: FileRef): string {
  gone.delete(r);
  let url = urls.get(r);
  if (url === undefined) {
    const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
    urls.set(r, (url = URL.createObjectURL(new Blob([bytes], { type: r.mime }))));
  }
  return url;
}
export function letGo(refs: Iterable<object>): void {
  for (const r of refs) if (urls.has(r as FileRef)) gone.add(r as FileRef);
  if (gone.size) timer ||= window.setTimeout(sweep, 200);
}
function sweep(): void {
  timer = 0;
  for (const r of gone) {
    const url = urls.get(r) ?? "";
    const at = [...document.querySelectorAll(`[style*="${url}"]`)];
    // 見えているあいだは、描き直して消えるまで待つ
    if (at.some((el) => el.checkVisibility())) continue;
    // 隠れた画面は、次に開くまで描き直されない。待たずに、そこの絵も外す
    at.forEach((el) => el.removeAttribute("style"));
    URL.revokeObjectURL(url);
    urls.delete(r);
    gone.delete(r);
  }
  if (gone.size) timer = window.setTimeout(sweep, 1000);
}
