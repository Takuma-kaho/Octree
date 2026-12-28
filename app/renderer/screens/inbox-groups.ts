// 似た案件のまとめ（To decide）。束ねた行と、中身を並べた画面の部品
// - 束ねるのは3つだけ：取り込み待ち・返信の下書き・報告だけ。どれに当たるかは裏が決める（ItemSummary の batch）
// - 束ねた行の左（矢印と重なった印）は開閉、ほかは中身を並べた画面を開く
import type { BatchKind } from "@shared/codes";
import type { ItemDetail, ItemSummary } from "@shared/model/item";
import { esc } from "../shell/dom";
import { itemSource } from "../shell/item-source";
import { timeLabel } from "../shell/prefs";
import { ago, answerHtml } from "./item-view";

interface Words {
  name: string;
  count: (n: number) => string;
  all: (n: number) => string;
  // 決めたあとの知らせ
  said: string;
}
export const KINDS: Record<BatchKind, Words> = {
  merge: {
    name: "Ready to merge",
    count: (n) => (n === 1 ? "1 thread" : `${n} threads`),
    all: (n) => (n === 1 ? "Merge it" : `Merge all ${n}`),
    said: "Merging"
  },
  draft: {
    name: "Draft replies",
    count: (n) => (n === 1 ? "1 reply" : `${n} replies`),
    all: (n) => (n === 1 ? "Send 1 reply" : `Send ${n} replies`),
    said: "Sending"
  },
  report: {
    name: "Reports",
    count: (n) => (n === 1 ? "1 report" : `${n} reports`),
    all: (n) => (n === 1 ? "Mark done" : `Mark ${n} done`),
    said: "Marked done"
  }
};

export type Block = { x: ItemSummary } | { kind: BatchKind; list: ItemSummary[] };
// 2件以上あるときだけ束ねる。場所は、いちばん上に来る1件のところ（last なら、報告だけはいちばん下）
export function blocksOf(items: ItemSummary[], last: boolean): Block[] {
  const by = new Map<BatchKind, ItemSummary[]>();
  for (const x of items) if (x.batch) by.set(x.batch.kind, [...(by.get(x.batch.kind) ?? []), x]);
  const out: Block[] = [];
  for (const x of items) {
    const kind = x.batch?.kind,
      list = kind && by.get(kind);
    if (!kind || !list || list.length < 2) out.push({ x });
    else if (list[0] === x) out.push({ kind, list });
  }
  const reports = last ? out.findIndex((b) => "kind" in b && b.kind === "report") : -1;
  if (reports >= 0) out.push(...out.splice(reports, 1));
  return out;
}

const ICON = {
  arrow: '<svg class="cv" viewBox="0 0 16 16"><path d="M6 4l4 4-4 4"/></svg>',
  reply:
    '<svg viewBox="0 0 16 16"><path d="M13.5 7.8c0 2.8-2.5 5-5.5 5-.9 0-1.8-.2-2.5-.5l-3 1.2 1-2.6c-.6-.9-1-2-1-3.1 0-2.8 2.5-5 5.5-5s5.5 2.2 5.5 5Z"/></svg>',
  done: '<svg viewBox="0 0 16 16"><path d="M3 8.5 6.5 12 13 4.5"/></svg>',
  hide: '<svg viewBox="0 0 16 16"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z"/><circle cx="8" cy="8" r="1.8"/><path d="M3 13 13 3"/></svg>',
  open: '<svg viewBox="0 0 16 16"><path d="M5.5 3.5h7v7M12.5 3.5 4 12"/></svg>'
};

// 人への返信に、同じ文を何人にも送らないように、まとめて返せるのはエージェントの案件だけのとき
const canAsk = (list: ItemSummary[]): boolean => list.every((x) => !!itemSource(x).engine);

const askHtml = (kind: BatchKind): string =>
  `<div class="ibx-askall" data-kind="${kind}"><input type="text" data-askall placeholder="Tell all of them…" aria-label="Tell all of them…"><div><button type="button" data-askcancel>Cancel</button><button type="button" data-asksend>Send <kbd>↵</kbd></button></div></div>`;
// まとめて決める帯。big：中身を並べた画面の下に出す形（印だけ）
export function barHtml(kind: BatchKind, list: ItemSummary[], asking: boolean, big = false): string {
  if (asking) return askHtml(kind);
  const side = (act: string, name: string, icon: string): string =>
    big
      ? `<button type="button" class="itm-ib" data-group="${act}" aria-label="${name}" data-tip="${name}">${icon}</button>`
      : `<button type="button" class="ibx-gb" data-group="${act}">${icon}<span>${name}</span></button>`;
  return `<div class="itm-pill ibx-pill" data-kind="${kind}"><button type="button" class="itm-go${big ? "" : " is-plain"}" data-group="go">${KINDS[kind].all(list.length)}${big ? " <kbd>⌘↵</kbd>" : ""}</button>${canAsk(list) ? side("ask", "Reply", ICON.reply) : ""}${kind === "report" ? "" : side("done", "Done", ICON.done)}${side("hide", "Hide", ICON.hide)}</div>`;
}

export interface GroupRow {
  kind: BatchKind;
  list: ItemSummary[];
  open: boolean;
  index: number;
  selected: boolean;
  bars: string;
  asking: boolean;
  // 中の行。last なら、つなぐ線はここで終わる
  row: (x: ItemSummary, last: boolean) => string;
}
export function groupHtml({ kind, list, open, index, selected, bars, asking, row }: GroupRow): string {
  const [first] = list;
  if (!first) return "";
  const name = KINDS[kind].name,
    unread = list.some((x) => x.unread);
  return `<li class="ibx-row is-group${open ? " is-open" : ""}${selected ? " is-sel" : ""}${unread ? " is-unread" : ""}" data-key="g-${kind}" data-i="${index}" data-kind="${kind}" style="--i:${index}"><button type="button" class="ibx-zone" data-fold="${kind}" aria-expanded="${open}" aria-label="${name}">${ICON.arrow}<span class="ibx-stack"><s></s><s></s><span class="ibx-mark">${itemSource(first).mark}</span><em>${list.length}</em></span></button><span class="ibx-name">${name}</span><span class="ibx-line"><span class="ibx-ai" translate="no">${list.map((x) => esc(x.title)).join("<i>·</i>")}</span></span><span class="ibx-end">${bars}<span class="ibx-time">${timeLabel(first.arrived_at)}</span></span></li><li class="ibx-kids${open ? " is-open" : ""}" data-key="k-${kind}"${open ? "" : " inert"}><div><ul role="list">${list.map((x, i) => row(x, i === list.length - 1)).join("")}</ul><div class="ibx-kidbar">${barHtml(kind, list, asking)}</div></div></li>`;
}

// 中身を並べた画面。d がまだなら、題と一言だけを先に出す
export function pageHtml(
  kind: BatchKind,
  list: ItemSummary[],
  detail: (id: string) => ItemDetail | undefined,
  draftOf: (d: ItemDetail) => string
): string {
  return `<div class="ibx-cards"><h1 class="itm-title">${KINDS[kind].name}</h1><p class="ibx-count">${KINDS[kind].count(list.length)}</p>${list
    .map((x) => {
      const d = detail(x.id),
        src = itemSource(x),
        option = d?.proposal?.options.find((o) => o.id === x.batch?.option_id);
      const head = `<div class="itm-th"><span class="itm-av app">${src.mark}</span><b translate="no" data-full>${esc(kind === "draft" ? src.who : x.title)}</b><span class="t">${ago(x.arrived_at)}</span><button type="button" class="icon-btn" data-card="open" aria-label="Open">${ICON.open}</button></div>`;
      const body = !d
        ? `<p class="itm-p" translate="no">${esc(x.ai_line ?? x.title)}</p>`
        : `${kind === "draft" ? `<p class="itm-q" translate="no">${esc(x.title)}</p>` : ""}${answerHtml(d)}${kind === "draft" && d.draft ? `<div class="itm-draft"><div class="to">To ${esc(d.draft.to)}</div><div class="tx" translate="no">${esc(draftOf(d))}</div></div>` : ""}`;
      const go =
        kind === "draft"
          ? d?.draft?.to
            ? `Send to ${esc(d.draft.to)}`
            : "Send"
          : kind === "report"
            ? "Mark done"
            : esc(option?.label ?? "Merge it");
      return `<article class="ibx-card" data-key="${esc(x.id)}" data-id="${esc(x.id)}">${head}${body}<div class="itm-pill ibx-pill"><button type="button" class="itm-go is-plain" data-card="go"${d ? "" : " disabled"}>${go}</button><button type="button" class="itm-ib" data-card="open" aria-label="Reply" data-tip="Reply">${ICON.reply}</button>${kind === "report" ? "" : `<button type="button" class="itm-ib" data-card="done" aria-label="Mark done" data-tip="Done">${ICON.done}</button>`}<button type="button" class="itm-ib" data-card="hide" aria-label="Hide" data-tip="Hide">${ICON.hide}</button></div></article>`;
    })
    .join("")}</div>`;
}
