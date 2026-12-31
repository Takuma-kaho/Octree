// 過去のやり取り・自分の入力の目次・残りの作業（案件とスレッドの画面で同じもの）
// - ふだんは、いちばん新しいやり取りだけ。「Earlier messages」を押すと、全部がつながって出る
// - 自分の入力は右の吹き出し、その答えはすぐ下。1往復ごとに大きくあけて、どれがどの答えかを見分けられるようにする
// - 右は、エンジンが立てた計画の進み具合。長い案件で過去を開くと、下に自分の入力の目次が出る（押すとそこへ飛ぶ）
import type { Engine } from "@shared/codes";
import type { ItemDetail, Message } from "@shared/model/item";
import { engineName } from "./agent-ui";
import { esc } from "./dom";
import { sourceMark } from "./item-source";
import { isStill, prefs } from "./prefs";

const svg = (d: string, cls = ""): string =>
  `<svg${cls ? ` class="${cls}"` : ""} viewBox="0 0 16 16"><path d="${d}"/></svg>`;
const CHEV = svg("M4 6l4 4 4-4", "chev"),
  CHECK = svg("M3 8.5 6.5 12 13 4.5"),
  LIST = svg("M2 4l1.2 1.2L5.5 3M2 10.5l1.2 1.2 2.3-2.2M8 4.5h6M8 11h6");

// 自分の入力がこれより少なければ、目次は出さない
const LONG = 5;

// 1つの入力と、その答え。own：書いた文（選んだボタンの名前なら false で、画面の言葉として訳す）
export interface Said {
  text: string;
  at: number;
  own: boolean;
}
export interface Exchange {
  said: Said | null;
  at: number;
  engine: Engine | undefined;
  html: string;
}

export const clockLabel = (at: number): string => {
  const d = new Date(at);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};
function dayName(at: number): string {
  const d = new Date(at),
    yesterday = new Date();
  if (d.toDateString() === yesterday.toDateString()) return "<span>Today</span>";
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return "<span>Yesterday</span>";
  const text = new Intl.DateTimeFormat(prefs().language, {
    weekday: "short",
    month: "short",
    day: "numeric"
  }).format(d);
  return `<span translate="no">${esc(text)}</span>`;
}

export const bubbleHtml = (time: string, inner: string, cls = "", key = ""): string =>
  `<div class="pst-me${cls}"${key ? ` data-key="${esc(key)}"` : ""}><span class="t">${time}</span><div class="pst-bub">${inner}</div></div>`;

// エンジンが、長くなった会話を要約した記録。頼んだ文と答えのあいだに、エンジンが替わったときと同じ1行で出す
export const isCompacted = (m: Message): boolean => m.work?.kind === "compacted";
export const compactedHtml = (m: Message): string =>
  compactedLine(m.failed, m.engine ? sourceMark(m.engine) : "");
export const compactedLine = (failed: boolean, mark = ""): string =>
  `<div class="pst-sep is-compacted"><span class="tk">${mark}<span>${failed ? "Couldn’t compact" : "Compacted"}</span></span></div>`;

// 日が変わったところと、エンジンが替わったところに、1行はさむ
export function exchangesHtml(list: Exchange[], open: boolean): string {
  let n = -1;
  return list
    .map((x, i) => {
      const before = list[i - 1],
        day = dayName(x.at),
        last = list.slice(0, i).findLast((e) => e.engine)?.engine;
      const seps = open
        ? [
            !before || dayName(before.at) !== day ? day : "",
            last && x.engine && last !== x.engine
              ? `<span class="tk">${sourceMark(x.engine)}<span>${engineName(x.engine)} took over</span></span>`
              : ""
          ].filter(Boolean)
        : [];
      if (x.said) n++;
      return `${seps.length ? `<div class="pst-sep">${seps.join("<i>·</i>")}</div>` : ""}<section class="pst-ex"${x.said ? ` data-ex="${n}"` : ""}>${x.html}</section>`;
    })
    .join("");
}

// 開閉のボタンに並べる印は、ここまで
const MARKS = 4;

export interface Past {
  readonly open: boolean;
  // ほかの案件に移ったとき
  reset: () => void;
  // 開閉のボタン。marks：前に話した相手とエンジン → その印（自分の印は出さない）。null なら、前のやり取りがないので出さない
  // 印の HTML は、同じロゴでも描くたびに中の id が変わる。同じものは、だれの印かでまとめる
  button: (marks: ReadonlyMap<string, string> | null) => string;
  side: (d: ItemDetail, said: Said[]) => string;
  // 押されたものが、ここの部品なら true
  click: (t: Element) => boolean;
  // 描き直したあとに、いま読んでいる場所を目次に合わせる
  sync: () => void;
}
// 下の帯の右はしに置く。過去を読んでいるあいだ（is-away）だけ伸びて出る
export const LATEST = `<span class="pst-latest"><span class="vr"></span><button type="button" class="itm-ib" data-pst-latest aria-label="Latest" data-tip="Latest">${svg("M8 3v10M4 9l4 4 4-4")}</button></span>`;

// scroll：中身が動く枠。redraw：開閉したあとに画面を描き直す。away の印（is-away）は root に付ける
export function initPast({
  root,
  scroll,
  redraw
}: {
  root: HTMLElement;
  scroll: () => HTMLElement | null;
  redraw: () => void;
}): Past {
  let open = false;
  // 作業リストをたたんでいるか。過去を開いているあいだは、目次のために、はじめはたたむ
  let shut = false,
    shutOpen = true,
    // 目次から飛んでいるあいだは、通りすぎる行に印を付けない
    jumping = 0,
    folded = false;
  const exchanges = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>("[data-ex]")];

  function todoHtml(d: ItemDetail, fold: boolean): string {
    const { item, todo, proposal, request } = d;
    if (!todo.length) return "";
    const waits = item.state === "needs_decision";
    // 作業が終わっただけの案件には、決めることがない
    const asks = waits && proposal && (request || proposal.options.some((o) => o.next_kind !== "other"));
    const rows = {
      decide: asks ? [proposal.question] : [],
      left: todo.filter((t) => !t.done).map((t) => t.text),
      done: todo.filter((t) => t.done).map((t) => t.text)
    };
    const group = (name: string, list: string[], cls = ""): string =>
      list.length
        ? `<h6>${name}</h6>${list.map((t) => `<div class="pst-row${cls}">${cls ? CHECK : "<i></i>"}<span translate="no">${esc(t)}</span></div>`).join("")}`
        : "";
    const all = rows.decide.length + todo.length;
    return `<div class="pst-todo${fold ? " is-shut" : ""}"><button type="button" class="pst-head" data-pst-todo aria-expanded="${!fold}">${LIST}<span>${rows.done.length} of ${all} done</span>${CHEV}</button><div class="pst-fold"><div>${group("To decide", rows.decide)}${group(item.state === "done" ? "Not done" : "In progress", rows.left)}${group("Done", rows.done, " is-done")}${waits && rows.done.length === all ? '<button type="button" class="pst-finish" data-done>Mark thread done</button>' : ""}</div></div></div>`;
  }
  function indexHtml(said: Said[]): string {
    return `<nav class="pst-index" aria-label="Your messages"><h6><span>Your messages</span><em>${said.length}</em></h6><div class="pst-list">${said
      .map(({ text, at, own }, i) => {
        const day = dayName(at),
          prev = said[i - 1];
        return `${prev && dayName(prev.at) === day ? "" : `<div class="pst-day">${day}</div>`}<button type="button" class="pst-to" data-pst-to="${i}"><span${own ? ' translate="no"' : ""}>${esc(text)}</span></button>`;
      })
      .join("")}</div></nav>`;
  }

  // 枠の上から何 px 下にあるか（文字の大きさの設定で、アプリ全体が縮んでいる分を戻す）
  const below = (el: Element, s: HTMLElement): number => {
    const box = s.getBoundingClientRect();
    return (el.getBoundingClientRect().top - box.top) / (box.height / s.offsetHeight || 1);
  };
  function mark(i: number, force = false): void {
    const list = root.querySelector<HTMLElement>(".pst-list");
    if (!list) return;
    list.querySelectorAll<HTMLElement>(".pst-to").forEach((r) => {
      const on = Number(r.dataset.pstTo) === i;
      if (r.classList.contains("is-on") === on && !(force && on)) return;
      r.classList.toggle("is-on", on);
      if (!on) return;
      const top = r.offsetTop - list.offsetTop,
        end = top + r.offsetHeight;
      if (top < list.scrollTop + 30) list.scrollTop = top - 34;
      else if (end > list.scrollTop + list.clientHeight) list.scrollTop = end - list.clientHeight + 6;
    });
    more();
  }
  // 目次の下に続きがあるときだけ、下をうすくする
  function more(): void {
    const list = root.querySelector<HTMLElement>(".pst-list");
    list?.classList.toggle("is-more", list.scrollHeight - list.clientHeight - list.scrollTop > 4);
  }
  function sync(): void {
    const s = scroll(),
      all = exchanges(),
      last = all.at(-1);
    // いちばん新しいやり取りが、画面の外にある
    root.classList.toggle("is-away", open && !!s && !!last && below(last, s) > s.clientHeight - 90);
    if (!open || jumping || !s || !last) return;
    let at = 0;
    for (const e of all) if (below(e, s) < 130) at = Number(e.dataset.ex);
    if (below(last, s) < s.clientHeight * 0.5 || s.scrollTop + s.clientHeight > s.scrollHeight - 4)
      at = Number(last.dataset.ex);
    mark(at);
  }
  function jump(i: number): void {
    const s = scroll(),
      to = root.querySelector<HTMLElement>(`[data-ex="${i}"]`);
    if (!s || !to) return;
    // 日の見出しがあれば、そこから見せる
    const from = to.previousElementSibling?.matches(".pst-sep") ? to.previousElementSibling : to;
    clearTimeout(jumping);
    jumping = window.setTimeout(land, 1500);
    mark(i);
    s.scrollTo({
      top: s.scrollTop + below(from, s) - 66,
      behavior: isStill() ? "auto" : "smooth"
    });
    const bubble = to.querySelector<HTMLElement>(".pst-bub");
    bubble?.classList.remove("is-flash");
    void bubble?.offsetWidth;
    bubble?.classList.add("is-flash");
  }
  function land(): void {
    clearTimeout(jumping);
    jumping = 0;
  }
  // どちらの画面も枠を作り直すことがあるので、外側で受ける
  root.addEventListener(
    "scroll",
    (e) => {
      if (e.target === scroll()) sync();
      else if (e.target instanceof Element && e.target.matches(".pst-list")) more();
    },
    { capture: true, passive: true }
  );
  root.addEventListener("scrollend", (e) => e.target === scroll() && setTimeout(land, 60), true);

  function toggle(): void {
    open = !open;
    shutOpen = true;
    land();
    redraw();
    const s = scroll(),
      last = exchanges().at(-1);
    if (!s) return;
    // いちばん新しいやり取りが見えたまま、上に過去がつながる
    if (open && last) s.scrollTop += below(last, s) - s.clientHeight * 0.36;
    else s.scrollTop = 0;
    sync();
  }
  const latest = (): void => jump(Number(exchanges().at(-1)?.dataset.ex ?? 0));

  return {
    get open() {
      return open;
    },
    reset() {
      open = false;
      land();
      root.classList.remove("is-away");
    },
    button: (marks) =>
      marks
        ? `<button type="button" class="pst-btn${open ? " is-on" : ""}" data-pst-open aria-expanded="${open}">${marks.size ? `<span class="pst-who">${[...marks.values()].slice(0, MARKS).join("")}</span>` : ""}<span>${open ? "Hide earlier messages" : "Earlier messages"}</span>${CHEV}</button>`
        : "",
    side(d, said) {
      const index = open && said.length >= LONG;
      folded = index ? shutOpen : shut;
      const html = todoHtml(d, folded) + (index ? indexHtml(said) : "");
      return html ? `<aside class="pst-side">${html}</aside>` : "";
    },
    click(t) {
      if (t.closest("[data-pst-open]")) toggle();
      else if (t.closest("[data-pst-latest]")) latest();
      else if (t.closest("[data-pst-todo]")) {
        folded = !folded;
        if (root.querySelector(".pst-index")) shutOpen = folded;
        else shut = folded;
        const box = t.closest(".pst-todo");
        box?.classList.toggle("is-shut", folded);
        box?.querySelector("[data-pst-todo]")?.setAttribute("aria-expanded", String(!folded));
        // 目次が縮んでも、いま読んでいる行は見せたままにする
        setTimeout(() => {
          const on = root.querySelector<HTMLElement>(".pst-to.is-on");
          if (on) mark(Number(on.dataset.pstTo), true);
        }, 280);
      } else {
        const to = t.closest<HTMLElement>("[data-pst-to]");
        if (!to) return false;
        jump(Number(to.dataset.pstTo));
      }
      return true;
    },
    sync
  };
}
