// 右で開くファイルの中身（案件とスレッドで同じ部品）。読むだけで、直すのは「Open in …」から
// - コードは行の番号つき。文書（.md）は整えて、画像はそのまま見せる
// - 答えに行が書いてあれば、そこまで送って色を付ける
import type { ItemDetail } from "@shared/model/item";
import type { OpOutput } from "@shared/ops";
import { esc } from "../shell/dom";
import { failed } from "../shell/failure";
import { forgetFile, type FileAt } from "../shell/file-links";
import { documentHtml } from "../shell/markdown";
import { store } from "../store";
import { hl, UNFOLD } from "./artifacts";
import { codeChange } from "./item-view";

type Body = OpOutput<"read_file">;
export interface FileView {
  // 開いているもの。なければ null
  readonly at: FileAt | null;
  // 差分から来たか（戻れるように ‹ を出す）
  readonly back: boolean;
  open: (d: ItemDetail, at: FileAt, back: boolean) => void;
  // 描き直さない
  close: () => void;
  html: () => string;
  // 描いたあと。開いて最初の1回だけ、書いてあった行まで送る
  settle: (el: HTMLElement) => void;
  // 作業が進んだとき。変わっているかもしれないので、読み直す
  refresh: (d: ItemDetail) => void;
}
const stamp = (d: ItemDetail): string => {
  const c = codeChange(d)?.content;
  return `${d.run?.id} ${d.run?.state} ${c?.added} ${c?.removed}`;
};
const moreHtml = `<div class="dif-more" role="img" aria-label="More lines">${UNFOLD}</div>`;
const linesHtml = (text: string, line: number | null, more: boolean): string => {
  const list = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  return `<div class="dif fil">${list
    .map(
      (s, i) =>
        `<div class="dif-ln${i + 1 === line ? " is-at" : ""}"><span class="no">${i + 1}</span><code>${hl(s)}</code></div>`
    )
    .join("")}${more ? moreHtml : ""}</div>`;
};
// redraw：中身が届いたとき。gone：読めなくて閉じるとき
export function initFileView(redraw: () => void, gone: () => void): FileView {
  let at: FileAt | null = null,
    back = false,
    body: Body | null = null,
    seen = "",
    moved = false;
  function read(d: ItemDetail, first: boolean): void {
    const want = at;
    if (!want) return;
    seen = stamp(d);
    store.call("read_file", { item_id: d.item.id, path: want.path }).then(
      (got) => {
        if (at !== want || JSON.stringify(got) === JSON.stringify(body)) return;
        body = got;
        redraw();
      },
      (error: unknown) => {
        // 読み直しで読めなくなっても、読んでいたものはそのまま残す
        if (at !== want || !first) return;
        forgetFile(d, want.path);
        gone();
        failed(d.item.title)(error);
      }
    );
  }
  return {
    get at() {
      return at;
    },
    get back() {
      return back;
    },
    open(d, next, from) {
      at = { ...next };
      back = from;
      body = null;
      moved = false;
      read(d, true);
    },
    close() {
      at = body = null;
      back = false;
    },
    html() {
      if (!at || !body) return "";
      if (body.src) return `<img class="fil-img" src="${esc(body.src)}" alt="${esc(body.path)}">`;
      if (body.text === null) return '<p class="fil-none">This file can’t be shown here</p>';
      return /\.(?:md|markdown)$/i.test(body.path) && !at.line
        ? `<div class="fil-doc md-report" translate="no">${documentHtml(body.text)}${body.more ? moreHtml : ""}</div>`
        : linesHtml(body.text, at.line, body.more);
    },
    settle(el) {
      if (moved || !body) return;
      moved = true;
      el.querySelector(".dif-ln.is-at")?.scrollIntoView({ block: "center" });
    },
    refresh(d) {
      if (at && seen !== stamp(d)) read(d, false);
    }
  };
}
