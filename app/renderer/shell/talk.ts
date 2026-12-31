// 下の帯で話して返す（案件とスレッドの画面で同じもの）
// - マイクを押すか、Space を押しているあいだ録る。離すか、赤いところを押すと終わる
// - 終わり方は3つ：そのまま送る、返信の欄に入れる（Edit、途中で切れた、送らない相手）、やめる
import type { VoicePlace } from "@shared/voice";
import { esc } from "./dom";
import { listen, voiceNotice, type Recording } from "./voice";

const wave = (): string =>
  `<span class="itm-wave">${Array.from({ length: 10 }, (_, i) => `<i style="animation-delay:${i * 70}ms"></i>`).join("")}</span>`;
const side = (attr: string, name: string, key: string, d: string): string =>
  `<button type="button" class="voice-side" ${attr} aria-label="${name}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg><span>${name}</span> <kbd>${key}</kbd></button>`;

export interface TalkOptions {
  at: VoicePlace;
  // マイクを押して始めた（Space を押しているあいだではない）
  click: boolean;
  // 話したことを、そのまま送る。false なら返信の欄に入れる
  sends: boolean;
  dock: () => HTMLElement | null;
  end: (how: "send" | "write" | "cancel", body: string) => void;
}
export interface Talk {
  readonly click: boolean;
  // 帯の中身（聞き取った文と、赤いバー）。描き直しても、続きから出る
  readonly html: string;
  // いままでに聞き取った文
  readonly heard: string;
  stop: () => void;
  edit: () => void;
  cancel: () => void;
}
export function startTalk({ at, click, sends, dock, end }: TalkOptions): Talk {
  const from = Date.now();
  let heard = { fixed: "", draft: "" };
  let writes = !sends,
    stopping = false;
  let stopped = 0;
  const clock = (): string => {
    const s = Math.floor(((stopped || Date.now()) - from) / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  // まだ何も聞き取っていなくても、場所だけは置く。あとから足すと、できごとで描き直すたびに帯が丸ごと入れ替わり、
  // 押しかけたボタンが消える
  const heardHtml = (): string =>
    `<div class="voice-heard" translate="no"${heard.fixed || heard.draft ? "" : " hidden"}>${esc(heard.fixed)}<i>${esc(heard.draft)}</i></div>`;
  const timer = window.setInterval(() => {
    const time = dock()?.querySelector("[data-vtime]");
    if (time) time.textContent = clock();
  }, 250);
  const session: Recording = listen(at, {
    button: () => dock()?.querySelector<HTMLElement>("[data-vsend]") ?? null,
    text(v) {
      heard = v;
      const box = dock()?.querySelector<HTMLElement>(".voice-heard");
      if (!box) return;
      box.hidden = !v.fixed && !v.draft;
      box.innerHTML = `${esc(v.fixed)}<i>${esc(v.draft)}</i>`;
      box.scrollTop = box.scrollHeight;
    },
    cancel() {
      clearInterval(timer);
      end("cancel", "");
    },
    error(problem) {
      const target = dock();
      if (target) voiceNotice(target, problem);
    },
    done(body, interrupted) {
      clearInterval(timer);
      end(writes || interrupted ? "write" : "send", body);
    }
  });
  function stop(): void {
    if (stopping) return;
    stopping = true;
    stopped = Date.now();
    clearInterval(timer);
    session.stop();
  }
  const label = sends
    ? click
      ? "Click to send"
      : "Release to send"
    : click
      ? "Click to insert"
      : "Release to insert";
  return {
    click,
    get html() {
      return `${heardHtml()}<div class="voice-bar">${side("data-vcancel", "Cancel", "esc", "M4 4l8 8M12 4l-8 8")}<button type="button" class="voice-rec" data-vsend>${wave()}<span class="lb">${label}</span><span class="voice-time" data-vtime>${clock()}</span></button>${side("data-vedit", "Edit", "R", "M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-2.7.7.7-2.7Z")}</div>`;
    },
    get heard() {
      return heard.fixed + heard.draft;
    },
    stop,
    edit() {
      if (stopping) return;
      writes = true;
      stop();
    },
    cancel: () => session.cancel()
  };
}
// 訳したあとの幅で見て、入らなければ両脇をアイコンだけにする
export function fitTalk(dock: HTMLElement): void {
  requestAnimationFrame(() => {
    const bar = dock.querySelector<HTMLElement>(".voice-bar");
    bar?.classList.toggle("is-tight", bar.scrollWidth > (dock.parentElement?.clientWidth ?? 0) - 24);
  });
}

// 押したまま別の欄や検索へ移っても、離すまで文字にしない
const eaten = new Set<string>();
export const eatKey = (key: string): void => void eaten.add(key);
document.addEventListener(
  "keydown",
  (e) => {
    if (!e.repeat) eaten.delete(e.key);
    else if (eaten.has(e.key)) e.preventDefault();
  },
  true
);
document.addEventListener("keyup", (e) => eaten.delete(e.key));
