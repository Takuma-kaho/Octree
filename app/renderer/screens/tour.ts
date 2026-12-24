// はじめて開いたときの練習（サンプルの Inbox）。終わるか飛ばすと、準備の画面（welcome.ts）へ
// - 1ページに1つの操作。左に見出しと1〜2文、右の景色の真ん中に、本物と同じ部品のカード。言われた操作をすると、次へ進む
// - 上に進み具合と「Skip practice」、左下に「Back」。どこにも送らず、設定も変えない
// - 文は locales/tour.ts。[↵] のような印は、キーの形にして出す
import type { Source } from "@shared/codes";
import { blurActive, near, need, targetOf } from "../shell/dom";
import { onKeys } from "../shell/front";
import { sourceMark } from "../shell/sidebar-nav";
import { appMark, APP_NAME } from "../shell/app-mark";
import { esc, ic, IC, av, haltBtn } from "../shell/agent-ui";
import { priBars, priMenu, PRI_NAME, type PriChoice } from "../shell/pri-menu";
import { mountScenery } from "../shell/scenery";
import { autumn } from "../shell/scenes/autumn";
import { coast } from "../shell/scenes/coast";
import { dunes } from "../shell/scenes/dunes";
import { falls } from "../shell/scenes/falls";
import { forest } from "../shell/scenes/forest";
import { lake } from "../shell/scenes/lake";
import { meadow } from "../shell/scenes/meadow";
import { summit } from "../shell/scenes/summit";
import { tree } from "../shell/scenes/tree";
import type { Scene } from "../shell/scenes/paint";
import { prefs } from "../shell/prefs";
import { t as tr } from "../shell/i18n";
import { triedLines } from "./tour-tried";

const OK = ic('<path d="M3.5 8.5l3 3 6-7"/>');
const ICON = {
  reply:
    '<svg viewBox="0 0 16 16"><path d="M8 2.8c3.2 0 5.7 2 5.7 4.7S11.2 12.2 8 12.2c-.7 0-1.4-.1-2-.3l-2.9 1.3.7-2.5C2.8 9.9 2.3 8.8 2.3 7.5 2.3 4.8 4.8 2.8 8 2.8Z"/></svg>',
  ask: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.8"/><path d="M6.4 6.4a1.7 1.7 0 1 1 2.4 1.6c-.5.2-.8.6-.8 1.1v.3"/><circle cx="8" cy="11.3" r=".5" fill="currentColor"/></svg>',
  done: '<svg viewBox="0 0 16 16"><path d="M1.8 8.6 4.5 11.2 9.6 5"/><path d="M7.6 10.6l.6.6 5.1-6.2"/></svg>',
  hide: '<svg viewBox="0 0 16 16"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z"/><circle cx="8" cy="8" r="1.8"/><path d="M3 13 13 3"/></svg>'
};

// ページごとの景色（shell/scenes/）。続きのページは、同じ景色のまま
type PageKey = "open" | "decide" | "stop" | "hide" | "why" | "send" | "talk" | "pri" | "top" | "ask" | "end";
const SCENE: Record<PageKey, Scene> = {
  open: lake,
  decide: tree,
  stop: coast,
  hide: forest,
  why: forest,
  send: meadow,
  talk: falls,
  pri: summit,
  top: summit,
  ask: dunes,
  end: autumn
};
// n：進み具合の何本目か（同じ番号は、同じ操作の続き）
type Page = [key: PageKey, line: number, title: string, text: string];
const PAGES: [Page, ...Page[]] = [
  [
    "open",
    0,
    "Try a sample inbox",
    "Messages and agent work land in one place. Open the first one. Nothing here gets sent."
  ],
  [
    "decide",
    1,
    "You make the call",
    "Claude Code finished and asks what’s next. Pick with [1] [2], then press [↵]."
  ],
  [
    "stop",
    2,
    "Stop it anytime",
    "Work in progress always has a stop button. Press [■], then [▶] to pick it up again."
  ],
  [
    "hide",
    3,
    "Hide what you don’t need",
    "You’re working from home today. Press [X], or hover the bar and choose Hide."
  ],
  [
    "why",
    3,
    "Say why, once",
    "It hides the same kind of thing next time. Use the example, type your own, or leave it blank."
  ],
  ["send", 4, "Send the reply", "A draft is already there. Click it to edit, then press [⌘↵]."],
  ["talk", 5, "Or just say it", "Hold [Space], talk, and let go to send. You can also click the mic."],
  ["pri", 6, "Put urgent work first", "Click Medium and choose Urgent."],
  ["top", 6, "It moved to the top", "Change it twice for the same person, and it learns the rule."],
  ["ask", 7, "Ask before you decide", "Not sure? Press [A] and ask on the side. Nothing goes to the agent."],
  ["end", 8, "You’re all set", "That was a sample, and nothing was sent. Now set up yours."]
];
const STEPS = 9;

type SampleRow = [src: Source, who: string, title: string, pri: PriChoice];
const rows: SampleRow[] = [
  ["claude_code", "Claude Code", "Fixed the sync issue", "high"],
  ["slack", "Naoto Takahashi", "Souvenirs in the kitchenette", "medium"],
  ["gmail", "Misaki Sato", "Swap the homepage photo", "medium"]
];
// 見本の人とメッセージも、表の言語で出す（人の名前の1文字目が印になる）
const person = (name: string, color: string, src: Source, sub: string): string =>
  `<div class="itm-th"><span class="itm-av" style="background:${color}" translate="no">${[...tr(name)][0] ?? ""}</span><b>${name}</b><span class="sub">${sub}</span><span class="t">${sourceMark(src)} now</span></div>`;
const agent = (sub = ""): string =>
  `<div class="itm-th"><span class="itm-av app">${sourceMark("claude_code")}</span><b>Claude Code</b>${sub ? `<span class="sub">${sub}</span>` : ""}<span class="t">now</span></div>`;
const btn = (act: string, label: string, key: string): string =>
  `<button type="button" class="tr-go" data-tr="${act}">${label} <kbd>${key}</kbd></button>`;
// 下のバー。hit：押してほしいもの（薄く光らせる）
const bar = (
  main: string,
  hit: "talk" | "hide" | "ask",
  open = false
): string => `<div class="itm-pill tr-pill${open ? " is-open" : ""}"><button type="button" class="itm-go">${main} <kbd>↵</kbd></button>
  <button type="button" class="itm-ib${hit === "talk" ? " is-hit" : ""}" data-tr="mic" aria-label="Talk" title="Talk  Space">${IC.mic}</button><button type="button" class="itm-ib" aria-label="Reply" title="Reply  R">${ICON.reply}</button>
  <span class="itm-more"><span class="vr"></span><button type="button" class="itm-ib${hit === "ask" ? " is-hit" : ""}" data-tr="ask" aria-label="Ask" title="Ask  A">${ICON.ask}</button><button type="button" class="itm-ib" aria-label="Mark done" title="Mark done  E">${ICON.done}</button><button type="button" class="itm-ib${hit === "hide" ? " is-hit" : ""}" data-tr="hide" aria-label="Hide" title="Hide  X">${ICON.hide}</button></span></div>`;
const wave = (): string =>
  `<span class="itm-wave">${Array.from({ length: 10 }, (_, i) => `<i style="animation-delay:${i * 70}ms"></i>`).join("")}</span>`;

// onDone()：終わった・飛ばした（準備の画面へ）
// いまのページの、操作の途中
interface PageState {
  // 優先度のページのあと：急ぎにした案件を、いちばん上に見せる
  urgent?: boolean;
  // 選んでいる選択肢と、決めて光らせているもの（0 から）
  sel?: number;
  hit?: number;
  // 1：止めた。2：続けた
  halt?: number;
  rec?: "hold" | "click" | null;
  said?: boolean;
  menu?: boolean;
  asked?: boolean;
}
export interface Tour {
  open: () => void;
  close: () => void;
  goto: (i: number) => void;
  refresh: () => void;
  isOpen: () => boolean;
}
export function initTour({ root, onDone }: { root: HTMLElement; onDone: () => void }): Tour {
  let at = 0,
    st: PageState = {},
    did = new Set<PageKey>(),
    picked = 0, // 決めるページで、最後に選んだほう（戻って選び直したら、あとのほう）
    timer = 0,
    busy = false;
  const host = document.createElement("div");
  host.className = "tr-scene";
  const scenery = mountScenery(host, SCENE.open);
  const page = (): Page => PAGES[at] ?? PAGES[0];
  const key = (): PageKey => page()[0];
  const list = (order: number[], open: number): string =>
    `<div class="tr-list">${order
      .map((i) => {
        const row = rows[i];
        if (!row) return "";
        const [s, who, title, p] = row,
          pr = i === 2 && st.urgent ? "urgent" : p;
        return `<div class="tr-row${open === i ? " is-on" : ""}"${open === i ? ' data-tr="next"' : ""}><span class="ibx-mark">${sourceMark(s)}</span><span class="tx"><b>${who}</b><span>${title}</span></span><span class="r">${priBars(pr)}</span></div>`;
      })
      .join("")}</div>`;

  // ---------- カード ----------
  const CARD: Record<PageKey, () => string> = {
    open: () => `<h3>To decide</h3>${list([0, 1, 2], 0)}<div class="tr-f">${btn("next", "Open", "↵")}</div>`,
    decide:
      () => `${agent()}<p class="itm-q">I fixed the sync issue between iPhone and Mac. Merge it?</p><p class="itm-p">Changes could be saved out of order, so I made sure the order is always kept.</p>
      <div class="itm-art"><div class="itm-art-h">${sourceMark("github")}<b>Code changes</b><span class="r">3 files · +42 −8</span></div><div class="itm-file"><span>src/sync/queue.ts</span><span class="add">+31</span><span class="del">−6</span></div></div>
      <div class="itm-stack tr-stack"><div class="itm-stack-opts">${["Merge it", "Add tests first"].map((n, i) => `<button type="button" class="itm-op${(st.sel || 0) === i ? " is-on" : ""}${st.hit === i ? " is-flash" : ""}" data-tr="opt" data-i="${i}"><span class="n">${i + 1}</span><span class="nm">${n}</span><span class="end">${i ? "" : '<span class="rd"></span>'}<kbd>↵</kbd></span></button>`).join("")}</div></div>`,
    stop: () => `<div class="tr-st"><span class="${st.halt === 1 ? "is-stop" : "is-run"}"></span>${st.halt === 1 ? "Stopped" : "Working"}</div>${agent("Fix dark mode colors")}<p class="itm-p">Settings and the note list are done. Now fixing the search screen.</p>
      <div class="tr-dock"><span class="nt-replypill">Reply…</span>${haltBtn(st.halt === 1, `nt-halt${st.halt === 2 ? "" : " is-hit"}`, 'data-tr="halt"')}</div>${st.halt === 2 ? `<div class="tr-f">${btn("next", "Next", "↵")}</div>` : ""}`,
    hide: () =>
      `${person("Naoto Takahashi", "#7A8691", "slack", "#office")}<p class="itm-p">I left souvenirs from my trip in the kitchenette. Grab one before they’re gone!</p><div class="tr-dock">${bar("Mark done", "hide")}</div>`,
    why: () =>
      `<div class="itm-why tr-why"><b>Why didn’t this need you?</b><input data-tr-why value="${esc(tr("I work from home, so I don’t need office notices"))}" autocomplete="off"><div class="wr"><button type="button" data-tr="next" class="pri">Hide <kbd>↵</kbd></button></div></div>`,
    send: () => `${person("Misaki Sato", "#C98A5B", "gmail", "")}<p class="itm-p">Could you swap the photo on the homepage?</p>
      <div class="itm-draft"><div class="to">To Misaki Sato</div><div class="tx" contenteditable="true" spellcheck="false" data-tr-draft>${esc(tr("Hi Misaki, thanks for the photo. I’ll swap it today and send you a link to check."))}</div><div class="df">${sourceMark("claude_code")}<span>Drafted by Claude Code</span><span class="grow"></span><button type="button" class="itm-sendb is-hit" data-tr="next">Send to Misaki <kbd>⌘↵</kbd></button></div></div>`,
    talk: () =>
      `${person("Ken Tanaka", "#5B8AC9", "slack", "#release")}<p class="itm-p">Is Friday’s release still on track?</p>${st.said ? `<div class="tr-said"><div class="ak-bub">Looks good. Two things left, and both should be done today.</div></div><div class="tr-f">${btn("next", "Next", "↵")}</div>` : `<div class="tr-dock">${st.rec ? `<div class="voice-bar"><button type="button" class="voice-rec" data-tr="mic">${wave()}<span class="lb">${st.rec === "hold" ? "Release to send" : "Click to send"}</span></button></div>` : bar("Reply in #release", "talk")}</div><div class="tr-f"><button type="button" class="tr-skip" data-tr="skip1">Skip for now</button></div>`}`,
    pri: () =>
      `${person("Misaki Sato", "#C98A5B", "gmail", "")}<div class="tr-prih"><span class="itm-prihost"><button type="button" class="itm-pri is-hit" data-tr="pri" aria-haspopup="menu">${priBars("medium")}${PRI_NAME.medium}</button>${st.menu ? priMenu("medium", "is-new") : ""}</span></div><p class="itm-q">Can you swap it before today’s meeting?</p>`,
    top: () => `<h3>To decide</h3>${list([2, 0, 1], -1)}<div class="tr-f">${btn("next", "Next", "↵")}</div>`,
    ask: () =>
      `${agent("wants to run a command")}<p class="itm-q">Run npm install sharp?</p>${st.asked ? `<div class="tr-ask"><div class="ak-me"><div class="ak-bub">Is this package safe?</div></div><div class="ak-ai"><div class="ak-who">${av("claude_code")}<b>Opus 5.5</b></div><div class="ak-md">It’s a widely used package for shrinking images. Installing it adds about 30 MB to the project.</div></div></div><div class="tr-f">${btn("next", "Next", "↵")}</div>` : `<div class="tr-dock">${bar("Allow once", "ask", true)}</div>`}`,
    end: () =>
      `<h3>What you tried</h3><ul class="tr-did">${triedLines(did, picked)
        .map((line) => `<li>${OK}${line}</li>`)
        .join(
          ""
        )}</ul><div class="tr-f is-l">${btn("finish", "Set up my inbox", "↵")}<button type="button" class="tr-skip" data-tr="again">Try again</button></div>`
  };

  const words = (s: string): string => esc(tr(s)).replace(/\[([^\]]+)\]/g, "<kbd>$1</kbd>");
  function render(enter = false): void {
    const [k, n, title, text] = page();
    need(root, ".tr-prog").innerHTML = Array.from(
      { length: STEPS },
      (_, i) => `<i class="${i <= n ? "is-on" : ""}"></i>`
    ).join("");
    need(root, ".tr-prog").setAttribute("aria-label", `${n + 1} / ${STEPS}`);
    need(root, ".tr-back").style.visibility = at ? "visible" : "hidden";
    need(root, ".tr-skipall").style.visibility = k === "end" ? "hidden" : "visible";
    scenery.set(SCENE[k]);
    const after = PAGES[at + 1];
    if (after) scenery.prepare(SCENE[after[0]]);
    const tx = need(root, ".tr-tx"),
      card = need(root, ".tr-card");
    if (enter) tx.innerHTML = `<h1>${words(title)}</h1><p>${words(text)}</p>`;
    const from = [card.offsetWidth, card.offsetHeight];
    card.className = `tr-card is-${k}`;
    card.innerHTML = CARD[k]();
    if (!enter) return;
    // カードは1枚のまま、いまの大きさから次の大きさへ。中身だけが入れ替わる
    const size = [
      ...(from[1] ? from : [card.offsetWidth, card.offsetHeight]),
      card.offsetWidth,
      card.offsetHeight
    ];
    ["--w0", "--h0", "--w1", "--h1"].forEach((name, i) => card.style.setProperty(name, `${size[i]}px`));
    [tx, card].forEach((e) => {
      e.classList.remove("is-entering");
      void e.offsetWidth;
      e.classList.add("is-entering");
    });
    const f = card.querySelector<HTMLInputElement>("[data-tr-why]");
    if (f) {
      f.focus();
      f.select();
    } else blurActive();
  }
  function goto(i: number): void {
    clearTimeout(timer);
    busy = false;
    at = Math.max(0, Math.min(PAGES.length - 1, i));
    st = { urgent: key() === "top" };
    render(true);
  }
  // 操作の手ごたえを見せてから、次へ
  const next = (ms = 0): void => {
    did.add(key());
    if (!ms) return goto(at + 1);
    busy = true;
    timer = window.setTimeout(() => goto(at + 1), ms);
  };
  function act(a: string, el?: HTMLElement): void {
    if (busy && a !== "back") return;
    const k = key();
    if (a === "next") return next();
    if (a === "opt") {
      st.sel = Number(el?.dataset.i);
      return pick();
    }
    if (a === "halt") {
      st.halt = (st.halt || 0) + 1;
      if (st.halt > 2) st.halt = 1;
      return render();
    }
    if (a === "hide" && k === "hide") return next();
    if (a === "mic" && k === "talk") return st.rec ? said() : talk("click");
    if (a === "skip1") return goto(at + 1);
    if (a === "pri") {
      st.menu = !st.menu;
      return render();
    }
    if (a === "ask" && k === "ask") {
      st.asked = true;
      return render();
    }
    if (a === "finish") return close();
    if (a === "again") {
      did = new Set();
      return goto(0);
    }
  }
  function pick(): void {
    st.hit = picked = st.sel || 0;
    render();
    next(420);
  }
  function talk(how: "hold" | "click"): void {
    st.rec = how;
    render();
  }
  function said(): void {
    st.rec = null;
    st.said = true;
    render();
  }

  root.addEventListener("click", (e) => {
    const t = targetOf(e);
    if (!t) return;
    if (t.closest(".tr-back"))
      return goto(PAGES[at - 1]?.[0] === "why" || PAGES[at - 1]?.[0] === "top" ? at - 2 : at - 1);
    if (t.closest(".tr-skipall")) return close();
    const sp = t.closest<HTMLElement>("[data-setpri]");
    if (sp) {
      if (sp.dataset.setpri === "urgent") return next();
      st.menu = false;
      return render();
    }
    const b = t.closest<HTMLElement>("[data-tr]");
    if (b) return act(b.dataset.tr ?? "", b);
    if (st.menu) {
      st.menu = false;
      render();
    }
  });
  // 開いているあいだのキーは、全部ここで受ける（後ろの画面に効かせない）
  const ENTER = new Set<PageKey>(["open", "stop", "top", "why", "talk", "ask"]);
  onKeys("tour", (e) => {
    const k = key(),
      typing = near(e, "input, [contenteditable='true']"),
      K = e.key;
    if ((e.metaKey || e.ctrlKey) && K === "Enter") {
      if (k === "send") {
        e.preventDefault();
        act("next");
      }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || K === "Tab") return;
    if (typing) {
      if (K === "Enter" && k === "why") {
        e.preventDefault();
        act("next");
      } else if (K === "Escape") blurActive();
      return;
    }
    if (near(e, "button") && K === " " && k !== "talk") return;
    if (K === " ") {
      e.preventDefault();
      if (k === "talk" && !e.repeat && !st.rec && !st.said) talk("hold");
      return;
    }
    if (e.repeat) return;
    if (k === "decide") {
      if (K === "1" || K === "2") {
        st.sel = Number(K) - 1;
        return render();
      }
      if (K === "ArrowDown" || K === "ArrowUp") {
        e.preventDefault();
        st.sel = st.sel ? 0 : 1;
        return render();
      }
      if (K === "Enter" && !busy) return pick();
    }
    if (K === "Enter" && k === "end") return close();
    if (K === "Enter" && ENTER.has(k) && root.querySelector<HTMLElement>('.tr-card [data-tr="next"]'))
      return act("next");
    if (K.toLowerCase() === "x" && k === "hide") {
      // 次のページの理由の欄に、この x が入らないように
      e.preventDefault();
      return act("hide");
    }
    if (K.toLowerCase() === "a" && k === "ask" && !st.asked) return act("ask");
    if (K === "Escape" && st.menu) {
      st.menu = false;
      render();
    }
  });
  document.addEventListener(
    "keyup",
    (e) => {
      if (root.hidden || e.key !== " ") return;
      e.stopImmediatePropagation();
      if (st.rec === "hold") said();
    },
    true
  );

  function open(): void {
    root.innerHTML = `<header class="tr-top"><span class="tr-name">${appMark(20)}<b>${APP_NAME}</b><i>/</i><span>Sample inbox</span></span><span class="tr-prog" role="img"></span><button type="button" class="tr-skipall">Skip practice</button></header>
      <div class="tr-body"><div class="tr-left"><div class="tr-tx" translate="no" aria-live="polite"></div><button type="button" class="tr-back">← Back</button></div><div class="tr-right"><div class="tr-card"></div></div></div>`;
    need(root, ".tr-right").prepend(host);
    root.hidden = false;
    need(document, "#app").classList.add("is-tour");
    did = new Set();
    goto(0);
    scenery.show(prefs().scenery);
  }
  function close(): void {
    if (root.hidden) return;
    clearTimeout(timer);
    scenery.show(false);
    root.hidden = true;
    need(document, "#app").classList.remove("is-tour");
    onDone();
  }
  return {
    open,
    close,
    goto,
    refresh: () => {
      if (!root.hidden) render(true);
    },
    isOpen: () => !root.hidden
  };
}
