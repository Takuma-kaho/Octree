// 検索のポップアップ：虫眼鏡ボタンか ⌘K（Windows は Ctrl+K）で開く
// - 何も打っていないときは、最近開いた案件
// - 打つと、案件（状態ごと）→ プロジェクト → 設定の順に出す。1件は1行で、見え方は Inbox の行と同じ
// - 題に当たれば題を、本文に当たれば、その前後の文を出す。当たったところは濃くする
// - ↑↓ で選び、↵ で開く。乗せても選べる
import { ITEMS, priOf, PROJECTS, RECENT, SOURCES, type Item, type ItemState } from "../data/demo";
import { DETAILS } from "../data/demo-detail";
import { HISTORY } from "../data/demo-thread";
import { sourceMark, type PlaceType } from "./sidebar-nav";
import { projMark } from "./project-mark";
import { priBars } from "./pri-menu";
import { timeLabel } from "./prefs";
import { t as tr } from "./i18n";
import { esc, near } from "./dom";

const GEAR =
  '<svg viewBox="0 0 16 16"><path d="M2.5 5H9M12 5h1.5M2.5 11H4M7 11h6.5"/><circle cx="10.5" cy="5" r="1.5"/><circle cx="5.5" cy="11" r="1.5"/></svg>';

// 大文字・全角・カタカナの違いをなくす。元の文のどこに当たったか分かるように、1文字ずつの対応も持つ
function fold(s: string): { out: string; at: number[] } {
  let out = "";
  const at: number[] = [];
  [...s].reduce((pos, ch) => {
    const n = ch
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
    for (let i = 0; i < n.length; i++) at.push(pos);
    out += n;
    return pos + ch.length;
  }, 0);
  at.push(s.length);
  return { out, at };
}
// 当たったところを <mark> でくるむ
function markup(s: string, words: string[]): string {
  const { out, at } = fold(s);
  const hit = new Array<boolean>(s.length).fill(false);
  words.forEach((w) => {
    for (let i = out.indexOf(w); i !== -1; i = out.indexOf(w, i + 1))
      for (let k = at[i] ?? 0; k < (at[i + w.length] ?? 0); k++) hit[k] = true;
  });
  let html = "";
  for (let i = 0; i < s.length;) {
    let j = i;
    while (j < s.length && hit[j] === hit[i]) j++;
    html += hit[i] ? `<mark>${esc(s.slice(i, j))}</mark>` : esc(s.slice(i, j));
    i = j;
  }
  return html;
}
const has = (s: string, w: string): boolean => fold(s).out.includes(w);

// 案件の本文（届いた文、エンジンの報告、下書き、やり取り）
function bodyOf(x: Item): string[] {
  const d = DETAILS[x.id];
  return [
    ...(d?.turns || []).flatMap((t) => [t.text, t.q, ...(t.p || [])]),
    d?.draft?.text,
    ...(HISTORY[x.id] || []).map((e) =>
      e.k === "you" || e.k === "p" || e.k === "from" || e.k === "sent" ? e.text : ""
    ),
    x.reply
  ].flatMap((s) => (s ? [s.replace(/<[^>]+>/g, "")] : []));
}
// 当たった言葉の前後だけを切り出す
function around(s: string, w: string): string {
  const { out, at } = fold(s),
    i = at[out.indexOf(w)] ?? 0;
  const from = Math.max(0, i - 12);
  return (from ? "…" : "") + s.slice(from, i + 60);
}

const GROUPS: [state: ItemState, name: string][] = [
  ["decide", "To decide"],
  ["progress", "In progress"],
  ["done", "Done"]
];

// 開くもの。設定なら id はページ
export interface SearchTarget {
  type: Exclude<PlaceType, "inbox">;
  id: string;
}
interface Row extends SearchTarget {
  html: string;
}
export interface SearchOptions {
  trigger: HTMLElement;
  scrim: HTMLElement;
  input: HTMLInputElement;
  body: HTMLElement;
  settings: [page: string, name: string, keys: string, title: string][];
  onOpen: (to: SearchTarget) => void;
}
export function initSearch({ trigger, scrim, input, body, settings, onOpen }: SearchOptions): {
  open: () => void;
  close: () => void;
} {
  let returnFocus: HTMLElement | null = null;
  let hits: Row[] = []; // 並んでいる順の { type, id }
  let sel = 0;
  const isOpen = (): boolean => !scrim.hidden;

  function itemRow(x: Item, words: string[]): Row & { score: number } {
    const who = x.who || SOURCES[x.src].name;
    const inTitle = words.length && words.some((w) => has(x.title, w));
    const miss = words.find((w) => !has(x.title, w) && !has(who, w));
    const line = miss ? bodyOf(x).find((s) => has(s, miss)) : undefined;
    const end =
      x.state === "decide"
        ? priBars(priOf(x))
        : x.state === "progress"
          ? `<span class="sr-work">${x.work}</span>`
          : "";
    return {
      type: "item",
      id: x.id,
      score: inTitle ? 2 : line ? 0 : 1,
      html: `<span class="sr-mark">${sourceMark(x.src)}</span><span class="sr-line"><span class="sr-t">${markup(x.title, words)}</span><span class="sr-d">${line && miss ? markup(around(line, miss), words) : markup(who, words)}</span></span><span class="sr-end">${end}<span class="sr-time">${timeLabel(x.min)}</span></span>`
    };
  }

  function find(q: string): [name: string, rows: Row[]][] {
    const words = fold(q).out.split(/\s+/).filter(Boolean);
    if (!words.length)
      return [
        [
          "Recent",
          RECENT.flatMap((id) => ITEMS.find((x) => x.id === id) ?? [])
            .filter((x) => x.state !== "hidden")
            .map((x) => itemRow(x, []))
        ]
      ];
    const all = (...f: (string | undefined)[]): boolean => words.every((w) => f.some((s) => s && has(s, w)));
    // プロジェクトの名前は、ほかの言葉と一緒に打ったときの絞り込みに使う（それだけだと、中の案件が全部並んでしまう）
    const items = ITEMS.filter((x) => {
      const own = [x.title, x.who, SOURCES[x.src].name, ...bodyOf(x)];
      return (
        x.state !== "hidden" &&
        all(...own, PROJECTS[x.proj]?.name) &&
        words.some((w) => own.some((s) => s && has(s, w)))
      );
    });
    const out: [string, Row[]][] = GROUPS.map(([k, name]) => [
      name,
      items
        .filter((x) => x.state === k)
        .map((x) => ({ ...itemRow(x, words), min: x.min }))
        .sort((a, b) => b.score - a.score || a.min - b.min)
    ]);
    out.push([
      "Projects",
      Object.entries(PROJECTS)
        .filter(([, p]) => !p.archived && all(p.name))
        .map(([id, p]): Row => ({
          type: "project",
          id,
          html: `<span class="sr-mark">${projMark(p)}</span><span class="sr-line"><span class="sr-t">${markup(p.name, words)}</span></span><span class="sr-end"><span class="sr-time">${ITEMS.filter((x) => x.state === "decide" && x.proj === id).length || ""}</span></span>`
        }))
    ]);
    const seen = new Set<string>();
    out.push([
      "Settings",
      settings
        .filter(
          ([page, name, keys, title]) =>
            all(name, tr(name), keys, title, tr(title)) && !seen.has(page + name) && seen.add(page + name)
        )
        .slice(0, 5)
        .map(([page, name, , title]): Row => ({
          type: "settings",
          id: page,
          html: `<span class="sr-mark is-gear">${GEAR}</span><span class="sr-line"><span class="sr-t">${esc(name)}</span>${title === name ? "" : `<span class="sr-d">${esc(title)}</span>`}</span>`
        }))
    ]);
    return out.filter(([, L]) => L.length);
  }

  function render(query: string): void {
    const groups = find(query);
    hits = groups.flatMap(([, L]) => L);
    sel = 0;
    let i = 0;
    body.innerHTML = hits.length
      ? groups
          .map(
            ([name, L]) =>
              `<div class="sr-group" role="group" aria-label="${name}"><h5>${name}</h5>${L.map((r) => `<button type="button" class="sr-row" role="option" tabindex="-1" id="sr-${i}" data-sr="${i++}">${r.html}</button>`).join("")}</div>`
          )
          .join("")
      : `<p class="search-empty">No results for “${esc(query)}”</p>`;
    body.scrollTop = 0;
    mark(0);
  }
  function mark(n: number, scroll = false): void {
    if (!hits.length) return input.removeAttribute("aria-activedescendant");
    sel = (n + hits.length) % hits.length;
    body.querySelectorAll<HTMLElement>(".sr-row").forEach((r, i) => {
      r.classList.toggle("is-on", i === sel);
      r.setAttribute("aria-selected", String(i === sel));
    });
    input.setAttribute("aria-activedescendant", `sr-${sel}`);
    if (!scroll) return;
    const r = body.querySelector<HTMLElement>(".sr-row.is-on");
    if (sel === 0) body.scrollTop = 0;
    else r?.scrollIntoView({ block: "nearest" });
  }
  function go(n: number): void {
    const h = hits[n];
    if (!h) return;
    returnFocus = null;
    close();
    onOpen({ type: h.type, id: h.id });
  }

  function open(): void {
    if (isOpen()) return;
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    scrim.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    input.value = "";
    render("");
    requestAnimationFrame(() => input.focus());
  }

  function close(): void {
    if (!isOpen()) return;
    scrim.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    const back =
      returnFocus && returnFocus.isConnected && !returnFocus.closest("[inert]") ? returnFocus : null;
    back?.focus();
  }

  trigger.addEventListener("click", () => (isOpen() ? close() : open()));
  input.addEventListener("input", () => render(input.value.trim()));
  // 乗せて選べるのは、マウスを動かしたときだけ（キーで送って一覧が動いたときに、選んだものが飛ばないように）
  body.addEventListener("mousemove", (e) => {
    const r = near(e, "[data-sr]");
    if (r && Number(r.dataset.sr) !== sel) mark(Number(r.dataset.sr));
  });
  body.addEventListener("click", (e) => {
    const r = near(e, "[data-sr]");
    if (r) go(Number(r.dataset.sr));
  });

  // 外側を押したら閉じる
  scrim.addEventListener("mousedown", (e) => {
    if (e.target === scrim) close();
  });

  // 開いているあいだは、ポップアップの外へフォーカスを出さない
  scrim.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Tab") {
      e.preventDefault();
      input.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      mark(sel + (e.key === "ArrowDown" ? 1 : -1), true);
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(sel);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (isOpen()) close();
      else open();
      return;
    }
    if (isOpen() && e.key === "Escape") {
      e.preventDefault();
      close();
    }
  });

  return { open, close };
}
