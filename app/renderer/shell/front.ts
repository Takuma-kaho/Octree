// いちばん手前にあるもの。キーは、いつもこれだけが受ける（画面詳細設計 2-3）
// - キーを受けるところは、全部 onKeys で「どれが手前のときのキーか」を決めて受ける。ここより先に、自分で見分けない
// - 押した1回の相手は、押したときに決める。途中で手前のものが閉じても、同じ1回は後ろへ届かない
import { isSendKey } from "./prefs";
import { near, targetOf } from "./dom";

export type Front =
  | "confirm"
  | "tour"
  | "keys"
  | "project"
  | "search"
  | "settings"
  | "welcome"
  // ここから下は、画面の中で開くもの
  | "why"
  | "menu"
  | "screen";

const OVER: [name: Front, selector: string][] = [
  ["confirm", ".cf"],
  ["tour", "#tour:not([hidden])"],
  ["keys", "#keys:not([hidden])"],
  ["project", ".pe-layer > *"],
  ["search", "#search:not([hidden])"],
  ["settings", "#settings:not([hidden])"],
  ["welcome", "#welcome:not([hidden])"]
];
const MENU = ".ak-menu, .ak-pop, .ak-tray, .pane-pagemenu";
export const FIELD = "input, textarea, [contenteditable='true'], [contenteditable='']";
const BUTTON = "button, a[href], summary, select, [role='button']";
// 引っぱって幅を変えるつまみは、矢印キーを自分で受ける
const SASH = "[role='separator']";

const menuIn = (root: ParentNode): HTMLElement | undefined => {
  const at = [...root.querySelectorAll<HTMLElement>(MENU)].findLast((m) => m.checkVisibility());
  // ＋ のトレイは入力欄の一部。開いたままでも、文は書ける
  return at?.matches(".ak-tray") ? (at.closest<HTMLElement>(".ak-cwrap") ?? at) : at;
};

// el：手前にあるものの部品。いつもの画面なら null
function look(): { name: Front; el: HTMLElement | null } {
  for (const [name, selector] of OVER) {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) continue;
    // 設定や練習の中でも、手前にあるのは メニュー → 小窓 の順
    return {
      name,
      el:
        name === "settings" || name === "tour"
          ? (menuIn(el) ?? el.querySelector<HTMLElement>(".st-dlg") ?? el)
          : el
    };
  }
  const why = document.querySelector<HTMLElement>(".itm-why");
  if (why) return { name: "why", el: why };
  const menu = menuIn(document);
  if (menu) return { name: "menu", el: menu };
  return { name: "screen", el: null };
}
export const front = (): Front => look().name;
// 画面の全部を、何かで覆っているか
export const covered = (): boolean => OVER.some(([name]) => name === front());

// 何かが手前に出たら、その場で1回だけ呼ぶ（話しているあいだだけ使う）。返ったものを呼ぶと、見張るのをやめる。
// 設定内の録音は、その上にメニューや小窓が出たときに止める
export function whenCovered(then: () => void, button: () => HTMLElement | null): () => void {
  const watch = new MutationObserver(() => {
    const { name, el } = look();
    const mic = button();
    if (
      mic?.checkVisibility() &&
      (name === "screen" || (name === "settings" && el?.id === "settings" && el.contains(mic)))
    )
      return;
    watch.disconnect();
    then();
  });
  watch.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden"]
  });
  return () => watch.disconnect();
}

// 覆っているものがなくなったら、1回だけ呼ぶ（閉じて、カーソルが戻ったあと）
export function whenClear(then: () => void): void {
  const watch = new MutationObserver(() => {
    if (covered()) return;
    watch.disconnect();
    then();
  });
  watch.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden"]
  });
}

// 押した1回の相手。button：フォーカスのあるボタンを Enter で押した（ほかには何も起こさない）
const owner = new WeakMap<Event, Front | "button">();
export const frontOf = (e: KeyboardEvent): Front | "button" | undefined => owner.get(e);
export function onKeys(name: Front, handler: (e: KeyboardEvent) => void): void {
  document.addEventListener("keydown", (e) => {
    if (owner.get(e) === name) handler(e);
  });
}

const stop = (e: Event): void => {
  e.preventDefault();
  e.stopImmediatePropagation();
};
// フォーカスを、手前にあるものの中で回す
function turnTab(e: KeyboardEvent, el: HTMLElement): void {
  const list = [
    ...el.querySelectorAll<HTMLElement>(`${BUTTON}, ${FIELD}, [tabindex]:not([tabindex="-1"])`)
  ].filter(
    (x) => x.tabIndex >= 0 && !x.matches(":disabled") && x.checkVisibility({ visibilityProperty: true })
  );
  const at = list.findIndex((x) => x === document.activeElement);
  const to = e.shiftKey ? at - 1 : at + 1;
  if (at >= 0 && to >= 0 && to < list.length) return;
  e.preventDefault();
  (e.shiftKey ? list.at(-1) : list[0])?.focus();
}

function onKeydown(e: KeyboardEvent): void {
  // 日本語の変換中のキーは、変換のもの。どこにも渡さない
  if (e.isComposing || e.keyCode === 229) return;
  const { name, el } = look();
  owner.set(e, name);
  const at = near(e, `${BUTTON}, ${FIELD}`);
  if (el) {
    if (e.key === "Tab") return name === "search" ? undefined : turnTab(e, el);
    // フォーカスが後ろに残っている。Esc（手前を閉じる）のほかは、どのキーもそこへ届かせない
    const opened = name === "menu" && at?.getAttribute("aria-expanded") === "true";
    if (at && !el.contains(at) && !opened && !near(e, "#toastLayer") && e.key !== "Escape") {
      at.blur();
      // ⌘Q などは、OS とアプリのメニューのもの
      if (e.key === "Enter" || !(e.metaKey || e.ctrlKey)) stop(e);
      else e.stopImmediatePropagation();
      return;
    }
    // メニューを開いたままの送るキーは、送りも改行もしない
    if (name === "menu" && at?.matches(FIELD) && isSendKey(e)) e.preventDefault();
  }
  if (e.key === "Enter" && at?.matches(BUTTON)) owner.set(e, "button");
  // 画面のキーを使いはじめたら、前に押したボタンは手放す（次の Enter が、そのボタンをまた押さないように）
  else if (
    name === "screen" &&
    at?.matches(BUTTON) &&
    !at.matches(SASH) &&
    !["Tab", "Escape", " ", "Shift", "Meta", "Control", "Alt"].includes(e.key)
  )
    at.blur();
}

export function initFront(): void {
  window.addEventListener("keydown", onKeydown, true);
  // マウスで押したボタンにフォーカスを残さない。続けて押した Enter は、画面のもの（決める、開く）
  // ボタンが何かを開く前に手放す。開いたあとでは、後ろに残ったり、閉じたときに戻ってきたりする
  window.addEventListener(
    "click",
    (e) => {
      const b = targetOf(e)?.closest<HTMLElement>("button");
      if (!e.detail || !b || b !== document.activeElement || b.matches(`${SASH}, .itm-ask *`)) return;
      if (["screen", "menu", "welcome"].includes(front())) b.blur();
    },
    true
  );
}
