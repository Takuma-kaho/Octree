// キー一覧（? で開く）。どの画面も同じシートを使い、いまの画面のキーと、どこでも効くキーを並べる
// - サイドバー下の ⌨ ボタンでも開く
// - はじめて使うときだけ、右上の知らせで「? で見られる」と1回だけ教える
import { near, targetOf } from "./dom";
import { prefs } from "./prefs";

export type ScreenKey = "inbox" | "item" | "thread";
type KeyRow = [name: string, keys: string[]];

const TIP_KEY = "octree.keysTip.v1";

const SETS: Record<ScreenKey, [name: string, rows: KeyRow[] | (() => KeyRow[])]> = {
  inbox: [
    "Inbox",
    [
      ["Move", ["J", "K"]],
      ["Open", ["↵"]],
      ["Done", ["E"]],
      ["Hide", ["X"]],
      ["Undo", ["Z"]]
    ]
  ],
  item: [
    "Item",
    [
      ["Decide", ["↵"]],
      ["Choose", ["1", "2", "3"]],
      ["Move choice", ["↑", "↓"]],
      ["Reply", ["R"]],
      ["Ask", ["A"]],
      ["Talk (hold)", ["Space"]],
      ["Done", ["E"]],
      ["Hide", ["X"]],
      ["Next / Back", ["J", "K"]],
      ["Undo", ["Z"]]
    ]
  ],
  thread: [
    "New thread",
    () => [
      ["Send", prefs().send_key === "cmd_enter" ? ["⌘", "↵"] : ["↵"]],
      ["New line", prefs().send_key === "cmd_enter" ? ["↵"] : ["⇧", "↵"]],
      ["Reply", ["R"]],
      ["Back", ["esc"]]
    ]
  ]
};
const ANYWHERE: KeyRow[] = [
  ["New thread", ["N"]],
  ["Search", ["⌘", "K"]],
  ["Settings", ["⌘", ","]],
  ["Shortcuts", ["?"]]
];

const X = '<svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
const grid = (rows: KeyRow[]): string =>
  `<div class="kg">${rows.map(([n, ks]) => `<div><span>${n}</span><span>${ks.map((k) => `<kbd>${k}</kbd>`).join("")}</span></div>`).join("")}</div>`;
const typing = (e: Event): boolean =>
  !!near(e, "input, textarea, [contenteditable='true'], [contenteditable='']");

// root：シートを置く入れ物（画面の中身の上）。screen()：いまの画面（inbox / item / thread）
// blocked()：設定や検索が開いているときは true（そちらがキーを受ける）
export interface KeysOptions {
  root: HTMLElement;
  screen: () => ScreenKey;
  blocked: () => boolean;
  trigger: HTMLElement;
  toastLayer: HTMLElement;
}
export interface Keys {
  open: () => void;
  close: () => void;
  toggle: () => void;
  isOpen: () => boolean;
  showTip: (o?: { force?: boolean }) => void;
}
export function initKeys({ root, screen, blocked, trigger, toastLayer }: KeysOptions): Keys {
  root.classList.add("keys");
  root.hidden = true;

  function open(): void {
    const [name, list] = SETS[screen()];
    const rows = typeof list === "function" ? list() : list;
    root.innerHTML = `<div class="box" role="dialog" aria-label="Keyboard shortcuts"><div class="kh"><b>Keyboard shortcuts</b><span>esc</span></div><h6>${name}</h6>${grid(rows)}<h6>Anywhere</h6>${grid(ANYWHERE)}</div>`;
    root.hidden = false;
    dropTip();
  }
  function close(): void {
    root.hidden = true;
    root.innerHTML = "";
  }
  const isOpen = (): boolean => !root.hidden;
  const toggle = (): void => (isOpen() ? close() : open());

  // シートの外（サイドバーや上の帯も）を押すと閉じる
  document.addEventListener("pointerdown", (e) => {
    if (isOpen() && !near(e, ".keys .box") && !trigger.contains(targetOf(e))) close();
  });
  trigger.addEventListener("click", toggle);

  // 先に受けて、ほかの画面の Esc や ? と重ならないようにする
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      // 開いているあいだは、後ろの画面にキーを渡さない（Esc か ? で閉じる）
      if (isOpen()) {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "?") {
          e.preventDefault();
          close();
        }
        return;
      }
      if (e.key !== "?" || typing(e) || blocked()) return;
      e.preventDefault();
      e.stopPropagation();
      open();
    },
    true
  );

  // ---------- はじめてだけの知らせ ----------
  let tipEl: HTMLElement | null = null;
  function dropTip(): void {
    if (!tipEl) return;
    tipEl.remove();
    tipEl = null;
  }
  function showTip({ force = false }: { force?: boolean } = {}): void {
    if (!force) {
      try {
        if (localStorage.getItem(TIP_KEY)) return;
        localStorage.setItem(TIP_KEY, "1");
      } catch {
        return;
      }
    }
    if (toastLayer.firstElementChild) return; // 取り消しの知らせが出ているときは出さない
    tipEl = document.createElement("div");
    tipEl.className = "itm-toast keys-tip";
    tipEl.innerHTML = `<b>Keyboard shortcuts</b><div class="tr"><span>Press <kbd>?</kbd> to see them</span><span class="grow"></span><button type="button" data-tip-open>Show</button><button type="button" class="x" data-tip-x aria-label="Dismiss">${X}</button></div>`;
    tipEl.addEventListener("click", (e) => {
      if (near(e, "[data-tip-open]")) open();
      else if (near(e, "[data-tip-x]")) dropTip();
    });
    toastLayer.append(tipEl);
  }

  return { open, close, toggle, isOpen, showTip };
}
