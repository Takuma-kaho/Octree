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
import { failed, undoFailed } from "./failure";
import { covered } from "./front";
import { repaint } from "./paint";
import { onePress } from "./press";
import { showToast, toast, toastShown, type Toast } from "./toast";
import { here } from "./turn";
import { whyFor } from "./why";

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
// - 出すのはいつも1つだけ。いちばん先に送るものを出し、Z・O・ボタンで止める。送るか止めたら、次のものを出す
// - ほかにも待っているときは、右上の「1 / 2」を押すと、次のものに替わる
// - ほかの知らせや理由の小窓が出ているあいだは、その下に1行だけ出す。見えないまま送られるものを作らないため
export interface SendingOptions {
  layer: HTMLElement;
  onOpen: (id: string) => void;
}
export function initSending({ layer, onOpen }: SendingOptions): { update: () => void } {
  let timer = 0;
  let front: (Toast & { id: string }) | null = null;
  // 「1 / 2」を押して選んだもの。送るか止めたら、いちばん先のものに戻る
  let picked: string | null = null;
  // 止めたもの。裏からの知らせが届く前に、次のものへ進むため
  const stopped = new Set<string>();
  const seen = new Set<string>();
  const restEl = document.createElement("div");
  restEl.className = "snd-rest";

  // まだ止められるもの。先に送るものから
  const waits = (): WaitingSend[] =>
    store.data.waiting_sends
      .filter((s) => !stopped.has(s.outbound_id) && s.send_at > Date.now())
      .toSorted((a, b) => a.send_at - b.send_at);
  const left = (s: WaitingSend): string =>
    `0:${String(Math.ceil((s.send_at - Date.now()) / 1000)).padStart(2, "0")}`;

  // Z も O も、送らずに判断待ちへ戻す。O は続けて開く
  function stop(s: WaitingSend, open: boolean): void {
    // 続けて押した2回目が、入れ替わって出た次のものを止めないように
    const done = onePress(),
      stay = here();
    void once(`send:${s.outbound_id}`, () => store.call("undo", { undo_id: s.undo_id }))
      .then((out) => {
        if (!out) return;
        stopped.add(s.outbound_id);
        // 待っているあいだにほかの画面を開いたり、書きはじめたりしていたら、判断待ちに戻すだけ
        if (open && stay()) onOpen(s.item_id);
      }, undoFailed(s.to))
      .finally(() => {
        update();
        done();
      });
  }
  function draw(s: WaitingSend): void {
    const gone = 30 - (s.send_at - Date.now()) / 1000;
    const shown = showToast(
      `<div class="itm-toast snd-toast" data-send="${esc(s.outbound_id)}"><b>${esc(s.to)}</b><p>${esc(s.body)}</p><div class="tr"><span>Sending in <span data-sendin></span></span><span class="grow"></span><button type="button" data-sendopen><kbd>O</kbd>Open</button><button type="button" data-sendundo><kbd>Z</kbd>Undo</button></div><span class="line" style="animation-delay:-${gone.toFixed(1)}s"></span></div>`,
      0,
      { undo: () => stop(s, false), open: () => stop(s, true), over: true }
    );
    front = { ...shown, id: s.outbound_id };
  }
  const countHtml = (at: number, n: number): string =>
    n < 2
      ? ""
      : `<button type="button" class="snd-n" data-sendnext aria-label="Next">${at + 1} / ${n}</button>`;
  const rowHtml = (s: WaitingSend, count: string): string =>
    `<div class="row" data-key="${esc(s.outbound_id)}" data-send="${esc(s.outbound_id)}"><b>${esc(s.to)}</b><span class="tx">${esc(s.body)}</span>${count}<span class="t"></span><button type="button" data-sendstop>Undo</button></div>`;
  const setText = (el: Element | null | undefined, text: string): void => {
    if (el && el.textContent !== text) el.textContent = text;
  };

  function update(): void {
    const L = waits(),
      at = Math.max(
        0,
        L.findIndex((s) => s.outbound_id === picked)
      ),
      first = L[at];
    if (front && (!front.isShown() || front.id !== first?.outbound_id)) {
      front.close();
      front = null;
    }
    // 届いた知らせは、出ているほかの知らせと入れ替える。ほかも待っているあいだは、空くのを待つ（下の行には出ている）
    const arrived = L.some((s) => !seen.has(s.outbound_id)) && L.length === 1;
    L.forEach((s) => seen.add(s.outbound_id));
    if (first && !front && whyFor() === null && (arrived || !toastShown())) draw(first);

    // ほかのものが手前に出ているあいだの、1行
    if (first && !front) {
      repaint(restEl, rowHtml(first, countHtml(at, L.length)));
      setText(restEl.querySelector(".t"), left(first));
      if (!restEl.isConnected) layer.append(restEl);
    } else restEl.remove();

    // いま出ている知らせの残り時間と、何件のうちの何件目か
    if (front && first) {
      setText(front.el.querySelector("[data-sendin]"), left(first));
      const n = front.el.querySelector(".snd-n");
      if (L.length < 2) n?.remove();
      else if (n) setText(n, `${at + 1} / ${L.length}`);
      else front.el.insertAdjacentHTML("afterbegin", countHtml(at, L.length));
    }
    // 設定などを重ねていても、待っているものは見えて、止められるように
    layer.classList.toggle("is-over", L.length > 0 && covered());

    if (L.length && !timer) timer = window.setInterval(update, 250);
    else if (!L.length && timer) {
      clearInterval(timer);
      timer = 0;
    }
  }
  layer.addEventListener("click", (e) => {
    if (near(e, "[data-sendnext]")) {
      const L = waits(),
        now = L.findIndex((s) => s.outbound_id === (picked ?? L[0]?.outbound_id));
      picked = L[(now + 1) % L.length]?.outbound_id ?? null;
      return update();
    }
    const id = near(e, "[data-sendstop]")?.closest<HTMLElement>("[data-send]")?.dataset.send;
    const s = waits().find((x) => x.outbound_id === id);
    if (s) stop(s, false);
  });
  store.on((change) => {
    if (change.type !== "send_failed") return;
    // 送れなかったものは、下書きつきで判断待ちに戻っている（E01）
    const x = store.item(change.id);
    // X は、相手によっては外のアプリからの返信を受け取らない。下書きを入れた X の画面からなら送れる
    const outside = x?.source === "x";
    toast(x?.title ?? change.to, `Couldn’t send to ${change.to}`, {
      button: outside
        ? `<button type="button" data-sendsource="${esc(change.id)}">Reply on X</button>`
        : `<button type="button" data-sendretry="${esc(change.id)}">Try again</button>`
    });
  });
  layer.addEventListener("click", (e) => {
    const id = near(e, "[data-sendretry]")?.dataset.sendretry;
    if (id) onOpen(id);
    const source = near(e, "[data-sendsource]")?.dataset.sendsource;
    if (source)
      store
        .call("open_in_source", { item_id: source, reply: true })
        .catch(failed(store.item(source)?.title ?? "X", { at: "X" }));
  });
  update();
  return { update };
}
