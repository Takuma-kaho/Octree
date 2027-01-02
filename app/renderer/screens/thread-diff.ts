// スレッド（S03）の横に開く差分とファイル。中身は、案件の画面（S02）の右に開くものと同じ
// 作業しているあいだも開けて、変わるたびに新しくなる
import type { ItemDetail } from "@shared/model/item";
import { blurActive, esc } from "../shell/dom";
import { pressedFile, type FileAt } from "../shell/file-links";
import { initOpenIn } from "../shell/open-in";
import { paint, repaint } from "../shell/paint";
import {
  CLOSE_DRAG,
  COL_STEP,
  DOC_COL,
  PANE_MIN,
  readDocWidth,
  SASH_W,
  writeDocWidth
} from "../shell/pane-col";
import { bindSash } from "../shell/sash";
import { initFileView } from "./file-view";
import { artName, artState, codeChange, paneCanvas } from "./item-view";

const ICON = {
  back: '<svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg>',
  close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  full: '<svg viewBox="0 0 16 16"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9"/></svg>',
  exitFull: '<svg viewBox="0 0 16 16"><path d="M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5 14 2M6.5 9.5 2 14"/></svg>'
};
export interface ThreadDiffOptions {
  // スレッドの面。差分はその右に並ぶ
  root: HTMLElement;
  detail: () => ItemDetail | undefined;
  // 開け閉めしたあと（題の下の +n −n を合わせる）
  onToggle: () => void;
}
export interface ThreadDiff {
  readonly isOpen: boolean;
  // いま出しているのが差分か（ファイルなら false）
  readonly isDiff: boolean;
  // 開いているファイル。back：差分から開いた
  readonly file: { at: FileAt; back: boolean } | null;
  // スレッドを覆っているか
  readonly isFull: boolean;
  open: () => void;
  openFile: (at: FileAt, back?: boolean) => void;
  close: () => void;
  // 内側から1つだけ閉じる（全画面 → 差分から開いたファイル → 閉じる）
  back: () => void;
  closeMenu: () => boolean;
  update: () => void;
}
const { MIN, MAX, DEFAULT } = DOC_COL;

export function initThreadDiff({ root, detail, onToggle }: ThreadDiffOptions): ThreadDiff {
  const side = document.createElement("div");
  side.className = "nt-side is-diff";
  side.hidden = true;
  side.innerHTML = `<button type="button" class="itm-sash" data-sash="doc" role="separator" aria-orientation="vertical" aria-label="Item width" aria-valuemin="${MIN}" aria-valuemax="${MAX}"></button><section class="itm-pane" aria-label="Artifact"></section>`;
  const [sash, el] = side.children as unknown as [HTMLElement, HTMLElement];
  let docW = DEFAULT,
    wantFull = false,
    diffTop = 0; // ファイルを開く前に、差分で見ていたところ
  const file = initFileView(
    () => render(true),
    () => (file.back ? backToDiff() : close())
  );
  const openIn = initOpenIn(
    () => render(true),
    () => file.at
  );

  const room = (): number => root.parentElement?.clientWidth ?? 0;
  const maxDoc = (): number => Math.max(MIN, Math.min(MAX, room() - PANE_MIN));
  const clamp = (w: number): number => Math.round(Math.max(MIN, Math.min(maxDoc(), w)));
  // 並べきれない幅では、差分だけを出す
  const narrow = (): boolean => room() < MIN + PANE_MIN + SASH_W;
  const isFull = (): boolean => wantFull || narrow();

  function layout(): void {
    if (side.hidden) return;
    const full = isFull();
    side.classList.toggle("is-full", full);
    side.style.width = full ? "100%" : `${room() - clamp(docW)}px`;
    root.style.marginRight = full ? "" : side.style.width;
    // 下に隠れたスレッドに、カーソルが入らないように
    root.inert = full;
    sash.setAttribute("aria-valuenow", String(clamp(docW)));
  }
  new ResizeObserver(() => {
    if (side.hidden) return;
    layout();
    render(true);
  }).observe(root.parentElement ?? root);

  function render(quiet = false): void {
    const d = detail(),
      a = d && codeChange(d);
    if (side.hidden) return;
    if (!d || !(a || file.at)) return close();
    const head = file.at
      ? `${file.back ? `<button type="button" class="chrome-btn pane-back" data-backdiff aria-label="Back">${ICON.back}</button>` : ""}<b class="pane-title is-path" translate="no" data-full>${esc(file.at.path)}</b>`
      : `<b class="pane-title">${esc(a ? artName(a) : "")}</b>`;
    (quiet ? repaint : paint)(
      el,
      `<div class="pane-h">${head}<span class="grow"></span>${openIn.html(d)}
        ${narrow() ? "" : `<button type="button" class="chrome-btn" data-togglefull aria-label="${wantFull ? "Exit full screen" : "Full screen"}">${wantFull ? ICON.exitFull : ICON.full}</button>`}
        <button type="button" class="chrome-btn" data-closepane aria-label="Close">${ICON.close}</button></div>
      <div class="pane-body${file.at ? " is-file" : ""}"><div class="pane-canvas">${file.at || !a ? file.html() : paneCanvas(a, d, { add: false, mine: [], writing: new Map() })}</div></div>`
    );
    file.settle(el);
  }
  function setFull(on: boolean): void {
    wantFull = on;
    layout();
    render(true);
  }
  function open(): void {
    const d = detail();
    if (!d || !codeChange(d)) return;
    file.close();
    show();
  }
  function openFile(at: FileAt, back = false): void {
    const d = detail();
    if (!d) return;
    if (back) diffTop = el.querySelector(".pane-body")?.scrollTop ?? 0;
    openIn.reset();
    file.open(d, at, back);
    show();
  }
  function show(): void {
    if (side.hidden) {
      docW = readDocWidth();
      wantFull = false;
      root.after(side);
      side.hidden = false;
      layout();
    }
    render();
    onToggle();
  }
  function backToDiff(): void {
    openIn.reset();
    file.close();
    render();
    const body = el.querySelector(".pane-body");
    if (body) body.scrollTop = diffTop;
    onToggle();
  }
  function close(): void {
    if (side.hidden) return;
    openIn.reset();
    file.close();
    if (side.contains(document.activeElement)) blurActive();
    side.hidden = true;
    side.remove();
    root.style.marginRight = "";
    root.inert = false;
    onToggle();
  }
  side.addEventListener("click", (e) => {
    const t = e.target as HTMLElement,
      d = detail(),
      a = d && codeChange(d);
    if (!d) return;
    if (openIn.click(t, d)) return;
    if (t.closest("[data-closepane]")) return close();
    if (t.closest("[data-togglefull]")) return setFull(!wantFull);
    if (t.closest("[data-backdiff]")) return backToDiff();
    const at = pressedFile(t);
    if (at) return openFile(at, true);
    const fold = t.closest<HTMLElement>("[data-fold]");
    if (!fold || !a) return;
    const { folded } = artState(a.id),
      i = Number(fold.dataset.fold);
    if (!folded.delete(i)) folded.add(i);
    render(true);
  });

  // 左へ引きすぎると全画面、右へ引きすぎると閉じる（案件の画面と同じ）
  bindSash(sash, {
    onStart: () => ({ w0: clamp(docW) }),
    onMove: (x, d) => {
      const next = d.w0 + x - d.startX;
      if (side.hidden || wantFull) return;
      if (next < MIN - CLOSE_DRAG) return setFull(true);
      if (next > maxDoc() + CLOSE_DRAG) return close();
      docW = clamp(next);
      layout();
    },
    onEnd: () => writeDocWidth(docW),
    onReset: () => {
      docW = DEFAULT;
      layout();
      writeDocWidth(docW);
    },
    onKey: (e) => {
      if (e.key === "ArrowLeft") {
        if (docW - COL_STEP < MIN) {
          setFull(true);
          return true;
        }
        docW = clamp(docW - COL_STEP);
      } else if (e.key === "ArrowRight") {
        if (docW + COL_STEP > maxDoc()) {
          close();
          return true;
        }
        docW = clamp(docW + COL_STEP);
      } else if (e.key === "Home") docW = MIN;
      else if (e.key === "End") docW = maxDoc();
      else return false;
      layout();
      writeDocWidth(docW);
      return true;
    }
  });

  return {
    get isOpen() {
      return !side.hidden;
    },
    get isDiff() {
      return !side.hidden && !file.at;
    },
    get file() {
      return file.at && { at: file.at, back: file.back };
    },
    get isFull() {
      return !side.hidden && isFull();
    },
    open,
    openFile,
    close,
    back: () => (wantFull && !narrow() ? setFull(false) : file.back ? backToDiff() : close()),
    closeMenu: openIn.closeMenu,
    update() {
      const d = detail();
      if (d) file.refresh(d);
      render(true);
    }
  };
}
