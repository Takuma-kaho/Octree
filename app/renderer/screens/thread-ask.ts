// スレッド（S03）の横で聞く、相談のパネル。中身と会話は案件（S02）の相談と同じもの（ask.ts）
// 作業している会話とは別に聞くので、聞いても作業は止まらず、作業への指示にもならない
import type { ItemSummary } from "@shared/model/item";
import { ASK_COL, DOC_BESIDE_ASK, readAskWidth, writeAskWidth } from "../shell/ask-col";
import type { ChatRef } from "../shell/composer";
import { blurActive } from "../shell/dom";
import { itemSource } from "../shell/item-source";
import { bindSash } from "../shell/sash";
import { initAsk } from "./ask";

export interface ThreadAskOptions {
  // スレッドの面。パネルはその右に並ぶ
  root: HTMLElement;
  item: () => ItemSummary | undefined;
  // 開け閉めしたあと（下の帯の印を合わせる）
  onToggle: () => void;
  onPromote: (text: string) => void;
  onAttach: (chat: ChatRef) => void;
}
export interface ThreadAsk {
  readonly isOpen: boolean;
  open: () => void;
  // カーソルがパネルの中にあれば true
  readonly hasFocus: boolean;
  readonly field: HTMLTextAreaElement | null;
  // 聞き取り。keep：聞き取ったところまでを残してやめる。stop：元の文に戻してやめる
  readonly isRecording: boolean;
  keepRec: () => void;
  // insert：聞き取った文を欄に入れて終わる。back：カーソルを相談の欄に戻す
  stopRec: (insert?: boolean, back?: boolean) => void;
  // Space を押しているあいだ、相談に話す
  holdRec: () => void;
  readonly isHolding: boolean;
  // 開いていたメニューを閉じたら true
  closeMenu: () => boolean;
  close: () => void;
  update: () => void;
}
const { DEFAULT, MIN, MAX } = ASK_COL;
// 右へこれだけ引きすぎたら閉じる
const CLOSE_DRAG = 110,
  STEP = 10;

export function initThreadAsk({ root, item, onToggle, onPromote, onAttach }: ThreadAskOptions): ThreadAsk {
  const side = document.createElement("div");
  side.className = "nt-side";
  side.hidden = true;
  side.innerHTML = `<button type="button" class="itm-sash" data-sash="ask" role="separator" aria-orientation="vertical" aria-label="Ask width" aria-valuemin="${MIN}" aria-valuemax="${MAX}"></button><aside class="itm-ask" aria-label="Ask"></aside>`;
  const [sash, el] = side.children as unknown as [HTMLElement, HTMLElement];
  let width = DEFAULT;

  const panel = initAsk({
    el,
    item,
    headExtra: () => "",
    // ピンと成果物は、案件の画面にだけある
    refOptions: () => [],
    refLabel: () => undefined,
    freshRefs: (refs) => refs.filter((r) => r.kind === "image" || r.kind === "file"),
    isShown: () => !side.hidden,
    onClose: () => close(),
    onPromote: (text) => {
      close();
      onPromote(text);
    },
    // 人とのやり取りは、ここからは続けられないので、付ける先もない
    attach: () => {
      const x = item();
      if (!x || !itemSource(x).engine) return null;
      return (chat) => {
        close();
        onAttach(chat);
      };
    },
    onFlashPin: () => {},
    onUnref: () => {}
  });

  const full = (): number => root.parentElement?.clientWidth ?? 0;
  const clamp = (w: number): number => Math.round(Math.max(MIN, Math.min(MAX, full() - DOC_BESIDE_ASK, w)));
  // 並べきれない幅では、本文の上に重ねる
  function layout(): void {
    if (side.hidden) return;
    // 重ねているあいだは、幅は変えられない。選んである幅は、そのまま覚えておく
    const over = full() < DOC_BESIDE_ASK + MIN,
      w = over ? width : clamp(width);
    side.classList.toggle("is-over", over);
    side.style.width = `min(${w}px, 100%)`;
    root.style.marginRight = over ? "" : `${w}px`;
    sash.setAttribute("aria-valuenow", String(w));
  }
  new ResizeObserver(layout).observe(root.parentElement ?? root);
  function resize(w: number): void {
    width = clamp(w);
    layout();
  }

  function open(): void {
    if (!item()) return;
    width = readAskWidth();
    // 開いているあいだだけ、画面に置く（案件の画面の相談と、2つ並ばないように）
    root.after(side);
    side.hidden = false;
    layout();
    panel.render();
    onToggle();
    panel.focus();
  }
  function close(): void {
    if (side.hidden) return;
    panel.leave();
    // 隠れた欄にカーソルが残っていると、すぐ次に押したキーがそこへ入る
    if (side.contains(document.activeElement)) blurActive();
    side.hidden = true;
    side.remove();
    root.style.marginRight = "";
    onToggle();
  }

  bindSash(sash, {
    onStart: () => ({ w0: el.offsetWidth }),
    onMove: (x, d) => {
      const next = d.w0 - (x - d.startX);
      if (next < MIN - CLOSE_DRAG) close();
      else resize(next);
    },
    onEnd: () => writeAskWidth(width),
    onReset: () => {
      resize(DEFAULT);
      writeAskWidth(width);
    },
    onKey: (e) => {
      if (e.key === "ArrowLeft") resize(width + STEP);
      else if (e.key === "ArrowRight" && width - STEP < MIN) {
        close();
        return true;
      } else if (e.key === "ArrowRight") resize(width - STEP);
      else if (e.key === "Home") resize(MIN);
      else if (e.key === "End") resize(MAX);
      else return false;
      writeAskWidth(width);
      return true;
    }
  });

  return {
    get isOpen() {
      return !side.hidden;
    },
    get hasFocus() {
      return el.contains(document.activeElement);
    },
    get field() {
      return el.querySelector<HTMLTextAreaElement>("[data-askin]");
    },
    get isRecording() {
      return panel.isRecording();
    },
    keepRec: panel.keepRec,
    stopRec: (insert = false, back = true) => panel.stopRec(insert, back),
    holdRec: () => panel.startRec({ hold: true }),
    get isHolding() {
      return panel.isHolding();
    },
    closeMenu: panel.closeMenu,
    open,
    close,
    update: panel.update
  };
}
