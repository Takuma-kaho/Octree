// 任せる範囲（P14）。下書きを送るとき、この相手への次からの返信を、AIがどこまでしてよいか
// - 「送る」の左に、いまの段階を出す。押すと選べる（はじめは「先に聞く」）
// - 直さずに送り続けた相手には、1つ上の段階をすすめる（橙の点）
// - 「30秒後に送る」「すぐに送る」の相手から届いたら、案件にせずに返信する。待っているあいだは右上の知らせで取り消せる
// 段階も、待っている送信も、裏が持つ。ここは見せることと、押されたことを伝えることだけ
import type { SendLevel } from "@shared/codes";
import type { SendingChoice } from "@shared/model/item";
import type { WaitingSend } from "@shared/model/world";
import { once, store } from "../store";
import { ic, IC } from "./agent-ui";
import { esc, must, near } from "./dom";
import { undoFailed } from "./failure";
import { clearToast, showToast, toast } from "./toast";

export const SEND_LEVELS: [value: SendLevel, name: string, icon: string, desc: string][] = [
  [
    "human_first",
    "Ask me first",
    ic('<circle cx="8" cy="8" r="5.6"/><path d="M5.6 8.2 7.3 9.9 10.5 6.3"/>'),
    "Waits in To decide"
  ],
  [
    "grace",
    "Send after 30s",
    ic('<circle cx="8" cy="8" r="5.6"/><path d="M8 4.8V8l2.2 1.4"/>'),
    "You can undo until then"
  ],
  ["direct", "Send right away", IC.send, "Only shows up in Done"]
];

export function sendMenu({ target, level, streak, suggested }: SendingChoice, cls = ""): string {
  return `<div class="ak-menu is-right is-up snd-menu ${cls}" role="menu"><h5>Next replies to ${esc(target)}</h5>${SEND_LEVELS.map(([k, n, i, d]) => `<button type="button" class="ak-mi" role="menuitemradio" aria-checked="${level === k}" data-sendset="${k}">${i}<span class="tx">${n}<small>${k === suggested ? `Last ${streak} went out unchanged` : d}</small></span>${k === suggested ? '<span class="snd-rec" aria-label="Recommended"></span>' : ""}${level === k ? '<span class="chk">✓</span>' : ""}</button>`).join("")}</div>`;
}
export function sendChip({ level, suggested }: SendingChoice, open = false): string {
  const L = must(
    SEND_LEVELS.find((l) => l[0] === level),
    "send level"
  );
  return `<button type="button" class="snd-chip${open ? " is-on" : ""}" data-sendlv aria-haspopup="menu" aria-expanded="${open}">${L[2]}<span>${L[1]}</span>${IC.chev}${suggested ? '<i class="snd-rec"></i>' : ""}</button>`;
}

// ---------- 30秒待って送るもの（知らせ I23） ----------
export interface SendingOptions {
  layer: HTMLElement;
  onOpen: (id: string) => void;
}
export function initSending({ layer, onOpen }: SendingOptions): { update: () => void } {
  let timer = 0;
  // いちばん先に送るものから見せる
  const next = (): WaitingSend | undefined =>
    store.data.waiting_sends.toSorted((a, b) => a.send_at - b.send_at)[0];
  const shown = (): HTMLElement | null => layer.querySelector<HTMLElement>(".snd-toast");

  function draw(s: WaitingSend): void {
    const gone = 30 - (s.send_at - Date.now()) / 1000;
    showToast(
      `<div class="itm-toast snd-toast" data-send="${esc(s.outbound_id)}"><b>${esc(s.to)}</b><p>${esc(s.body)}</p><div class="tr"><span>Sending in <span data-sendin></span></span><span class="grow"></span><button type="button" data-sendopen><kbd>O</kbd>Open</button><button type="button" data-sendundo><kbd>Z</kbd>Undo</button></div><span class="line" style="animation-delay:-${gone.toFixed(1)}s"></span></div>`,
      0
    );
  }
  // ほかの知らせに置きかわったら、空いたときに残り時間から出し直す
  function tick(): void {
    const s = next(),
      el = shown();
    if (!s) return;
    const left = Math.ceil((s.send_at - Date.now()) / 1000);
    if (left <= 0) {
      // 送り終わったかは、裏からのできごとで分かる。ここでは知らせを閉じるだけ
      if (el) clearToast();
      return;
    }
    if (el ? el.dataset.send !== s.outbound_id : !layer.firstElementChild) draw(s);
    const t = layer.querySelector<HTMLElement>("[data-sendin]");
    if (t) t.textContent = `0:${String(left).padStart(2, "0")}`;
  }
  function update(): void {
    const s = next(),
      el = shown();
    // 送った・戻したものの知らせは閉じる
    if (el && !store.data.waiting_sends.some((x) => x.outbound_id === el.dataset.send)) clearToast();
    if (s && !timer) {
      // 届いた知らせは、出ているほかの知らせと入れ替える。理由を書く欄だけは、書き終わるまで待つ
      if (!layer.querySelector("input")) draw(s);
      timer = window.setInterval(tick, 250);
      tick();
    } else if (!s && timer) {
      clearInterval(timer);
      timer = 0;
    }
  }
  // Z も O も、送らずに判断待ちへ戻す。O は続けて開く
  const stop = (open: boolean): void => {
    const s = store.data.waiting_sends.find((x) => x.outbound_id === shown()?.dataset.send);
    if (!s) return;
    void once(`send:${s.outbound_id}`, () => store.call("undo", { undo_id: s.undo_id })).then((done) => {
      if (done && open) onOpen(s.item_id);
    }, undoFailed(s.to));
  };
  layer.addEventListener("click", (e) => {
    const open = !!near(e, "[data-sendopen]");
    if (!open && !near(e, "[data-sendundo]")) return;
    e.stopPropagation();
    stop(open);
  });
  document.addEventListener(
    "keydown",
    (e) => {
      if (
        !shown() ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.isComposing ||
        near(e, "input, textarea, [contenteditable]")
      )
        return;
      const k = e.key.toLowerCase();
      if (k === "z" || k === "o") {
        e.preventDefault();
        e.stopImmediatePropagation();
        stop(k === "o");
      }
    },
    true
  );
  store.on((change) => {
    if (change.type !== "send_failed") return;
    // 送れなかったものは、下書きつきで判断待ちに戻っている（E01）
    const x = store.item(change.id);
    toast(x?.title ?? change.to, `Couldn’t send to ${change.to}`, {
      button: `<button type="button" data-sendretry="${esc(change.id)}">Try again</button>`
    });
  });
  layer.addEventListener("click", (e) => {
    const id = near(e, "[data-sendretry]")?.dataset.sendretry;
    if (id) onOpen(id);
  });
  update();
  return { update };
}
