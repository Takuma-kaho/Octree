// 検索のポップアップ：虫眼鏡ボタンか ⌘K（Windows は Ctrl+K）で開く
// - 何も打っていないときは、最近開いた案件
// - 打つと、案件（状態ごと）→ プロジェクト → 設定の順に出す。1件は1行で、見え方は Inbox の行と同じ
// - 題に当たれば題を、本文に当たれば、その前後の文を出す。当たったところは濃くする
// - ↑↓ で選び、↵ で開く。乗せても選べる
// 探すのは裏（search）。画面は、当たったところを濃くして並べるだけ。設定の検索だけは、画面の中で済ませる
import type { ItemState } from "@shared/codes";
import type { ItemSummary } from "@shared/model/item";
import type { OpOutput } from "@shared/ops";
import { store } from "../store";
import type { PlaceType } from "./sidebar-nav";
import { itemSource } from "./item-source";
import { projMark } from "./project-mark";
import { priBars } from "./pri-menu";
import { timeLabel } from "./prefs";
import { t as tr } from "./i18n";
import { esc, near } from "./dom";
import { failText } from "./failure";
import { onKeys } from "./front";

const GEAR =
  '<svg viewBox="0 0 16 16"><path d="M2.5 5H9M12 5h1.5M2.5 11H4M7 11h6.5"/><circle cx="10.5" cy="5" r="1.5"/><circle cx="5.5" cy="11" r="1.5"/></svg>';

type Found = OpOutput<"search">;
type Hit = Found["items"][number];
type Ranges = [number, number][];
// 当たったところを <mark> でくるむ。場所は裏が、元の文の位置で返す
function markup(s: string, ranges: Ranges): string {
  let html = "",
    at = 0;
  for (const [from, to] of ranges) {
    html += `${esc(s.slice(at, from))}<mark>${esc(s.slice(from, to))}</mark>`;
    at = to;
  }
  return html + esc(s.slice(at));
}
// 設定の名前を探すとき、大文字・全角・カタカナの違いを見ない
export const fold = (s: string): string =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const WORK_NAME = { working: "Working", queued: "Queued", stopped: "Stopped" } as const;
// PR のチェックを待っているところ。エンジンは動いていない
export const awaitsChecks = (x: ItemSummary): boolean =>
  x.work_state === "queued" && x.pull?.state === "checking";
export const checksText = ({ pull }: ItemSummary): string =>
  pull?.total ? `Checks ${pull.passed} / ${pull.total}` : "Waiting for checks";
export const workName = (x: ItemSummary): string =>
  x.work_state ? (awaitsChecks(x) ? checksText(x) : WORK_NAME[x.work_state]) : "";

const GROUPS: [state: ItemState, name: string][] = [
  ["needs_decision", "To decide"],
  ["in_progress", "In progress"],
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

  function itemRow(x: ItemSummary, hit?: Hit): Row {
    const who = itemSource(x).who;
    const end =
      x.state === "needs_decision"
        ? priBars(x.priority)
        : x.state === "in_progress" && x.work_state
          ? `<span class="sr-work">${workName(x)}</span>`
          : "";
    return {
      type: "item",
      id: x.id,
      html: `<span class="sr-mark">${itemSource(x).mark}</span><span class="sr-line"><span class="sr-t" translate="no">${markup(x.title, hit?.title_ranges ?? [])}</span><span class="sr-d"${hit?.excerpt || x.sender ? ' translate="no"' : ""}>${hit?.excerpt ? markup(hit.excerpt.text, hit.excerpt.ranges) : markup(who, hit?.sender_ranges ?? [])}</span></span><span class="sr-end">${end}<span class="sr-time">${timeLabel(x.arrived_at)}</span></span>`
    };
  }

  // found：裏が返したもの。何も打っていなければ null（最近開いた案件を出す）
  function groupsOf(query: string, found: Found | null): [name: string, rows: Row[]][] {
    if (!found)
      return [
        [
          "Recent",
          store.data.recent
            .flatMap((id) => store.item(id) ?? [])
            .filter((x) => x.state !== "hidden")
            .map((x) => itemRow(x))
        ]
      ];
    const out: [string, Row[]][] = GROUPS.map(([k, name]) => [
      name,
      found.items
        .filter((h) => h.item.state === k && !store.data.waiting_sends.some((s) => s.item_id === h.item.id))
        .map((h) => itemRow(h.item, h))
    ]);
    out.push([
      "Projects",
      found.projects.flatMap(({ project_id: id, name_ranges }): Row[] => {
        const p = store.project(id);
        if (!p) return [];
        const n = store.listed().filter((x) => x.state === "needs_decision" && x.project_id === id).length;
        return [
          {
            type: "project",
            id,
            html: `<span class="sr-mark">${projMark(p)}</span><span class="sr-line"><span class="sr-t" translate="no">${markup(p.name, name_ranges)}</span></span><span class="sr-end"><span class="sr-time">${n || ""}</span></span>`
          }
        ];
      })
    ]);
    const words = fold(query).split(/\s+/).filter(Boolean);
    const seen = new Set<string>();
    out.push([
      "Settings",
      settings
        .filter(
          ([page, name, keys, title]) =>
            words.every((w) => [name, tr(name), keys, title, tr(title)].some((s) => fold(s).includes(w))) &&
            !seen.has(page + name) &&
            seen.add(page + name)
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

  // いちばん新しい言葉の答えだけを出す
  let asked = 0,
    shown = 0;
  // 答えが届く前に選んだ。届いたら1件目を開く
  let eager = false;
  function search(query: string): void {
    const mine = ++asked;
    eager = false;
    if (!query) return render("", null);
    // NUL は探せない（裏が断る）ので、先に落とす
    store.call("search", { query: query.replaceAll("\0", "").slice(0, 200) }).then(
      (found) => {
        if (mine === asked && isOpen()) render(query, found);
      },
      (error: unknown) => {
        if (mine !== asked || !isOpen()) return;
        hits = [];
        body.innerHTML = `<p class="search-empty">${esc(failText(error))}</p>`;
      }
    );
  }
  function render(query: string, found: Found | null): void {
    shown = asked;
    const groups = groupsOf(query, found);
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
    if (eager) go(0);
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
  // ↵ でもクリックでも同じ。並んでいるのが前の言葉の結果なら、いまの言葉の答えを待つ
  function pick(n: number): void {
    if (shown === asked) go(n);
    else eager = true;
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
    search("");
    requestAnimationFrame(() => input.focus());
  }

  function close(): void {
    if (!isOpen()) return;
    asked++; // 閉じたあとに届いた答えは使わない
    scrim.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    const back =
      returnFocus && returnFocus.isConnected && !returnFocus.closest("[inert]") ? returnFocus : null;
    // 隠しただけだと、次に描かれるまで検索の欄に残り、すぐに押したキーを飲み込む
    input.blur();
    back?.focus();
  }

  trigger.addEventListener("click", () => (isOpen() ? close() : open()));
  input.addEventListener("input", () => search(input.value.trim()));
  // 乗せて選べるのは、マウスを動かしたときだけ（キーで送って一覧が動いたときに、選んだものが飛ばないように）
  body.addEventListener("mousemove", (e) => {
    const r = near(e, "[data-sr]");
    if (r && Number(r.dataset.sr) !== sel) mark(Number(r.dataset.sr));
  });
  body.addEventListener("click", (e) => {
    const r = near(e, "[data-sr]");
    if (r) pick(Number(r.dataset.sr));
  });

  // 外側を押したら閉じる
  scrim.addEventListener("mousedown", (e) => {
    if (e.target === scrim) close();
  });

  const isK = (e: KeyboardEvent): boolean =>
    (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k";
  onKeys("search", (e) => {
    if (e.key === "Escape" || isK(e)) close();
    // 開いているあいだは、ポップアップの外へフォーカスを出さない
    else if (e.key === "Tab") input.focus();
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") mark(sel + (e.key === "ArrowDown" ? 1 : -1), true);
    else if (e.key === "Enter") pick(sel);
    else return;
    e.preventDefault();
  });
  onKeys("screen", (e) => {
    if (!isK(e)) return;
    e.preventDefault();
    open();
  });

  return { open, close };
}
