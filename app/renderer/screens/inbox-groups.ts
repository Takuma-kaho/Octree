// 似た案件のまとめ。束ねた行と、中身を並べた画面の部品
// - 何を束ねるか（取り込み待ち・返信の下書き・報告だけ・失敗した CI）は裏が決める（ItemSummary の batch）
// - 束ねた行の左（矢印と重なった印）は開閉、ほかは中身を並べた画面を開く
// - Done で束ねるのは、自動で閉じたものだけ。決めるものがないので、行のどこを押しても開閉する
import type { BatchKind } from "@shared/codes";
import type { ItemDetail, ItemSummary } from "@shared/model/item";
import { esc } from "../shell/dom";
import { actBtn } from "../shell/item-acts";
import { itemSource } from "../shell/item-source";
import { dayKey } from "../shell/prefs";
import { ago, answerHtml } from "./item-view";

interface Words {
  name: string;
  count: (n: number) => string;
  all: (n: number) => string;
  // 決めたあとの知らせ
  said: string;
}
// まとめて決められるもの
export type Kind = Exclude<BatchKind, "closed">;
export const KINDS: Record<Kind, Words> = {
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
    said: "Sending replies"
  },
  report: {
    name: "Reports",
    count: (n) => (n === 1 ? "1 report" : `${n} reports`),
    all: (n) => (n === 1 ? "Mark done" : `Mark ${n} done`),
    said: "Marked done"
  },
  ci: {
    name: "Failed checks",
    count: (n) => (n === 1 ? "1 check" : `${n} checks`),
    all: (n) => (n === 1 ? "Mark done" : `Mark ${n} done`),
    said: "Marked done"
  }
};
// 読んで片づけるだけのまとめ。決めるボタンが、そのまま「完了」になる
const readOnly = (kind: Kind): boolean => kind === "report" || kind === "ci";
// まとめの中の、短い題。見出しで失敗した CI と分かるので、枝だけを出す（作業の名前が CI でなければ添える）
export function shortTitle(x: ItemSummary): string {
  const [, workflow, branch] = (x.batch?.kind === "ci" && /^(.+?) failed on (.+)$/.exec(x.title)) || [];
  return !workflow || !branch ? x.title : workflow === "CI" ? branch : `${workflow} · ${branch}`;
}

// key：開閉を覚える名前。自動で閉じたものは、片づいた日ごとに分ける
export type Block = { x: ItemSummary } | { kind: BatchKind; key: string; list: ItemSummary[] };
const keyOf = (x: ItemSummary): string =>
  x.batch?.kind === "closed" ? `closed-${dayKey(x.state_changed_at)}` : (x.batch?.kind ?? "");
// 2件以上あるときだけ束ねる。場所は、いちばん上に来る1件のところ（last なら、報告だけはいちばん下）
export function blocksOf(items: ItemSummary[], last: boolean): Block[] {
  const by = new Map<string, ItemSummary[]>();
  for (const x of items) if (x.batch) by.set(keyOf(x), [...(by.get(keyOf(x)) ?? []), x]);
  const out: Block[] = [];
  for (const x of items) {
    const key = keyOf(x),
      list = by.get(key);
    if (!x.batch || !list || list.length < 2) out.push({ x });
    else if (list[0] === x) out.push({ kind: x.batch.kind, key, list });
  }
  const reports = last ? out.findIndex((b) => "kind" in b && b.kind === "report") : -1;
  if (reports >= 0) out.push(...out.splice(reports, 1));
  return out;
}

const ICON = {
  arrow: '<svg class="cv" viewBox="0 0 16 16"><path d="M6 4l4 4-4 4"/></svg>',
  open: '<svg viewBox="0 0 16 16"><path d="M5.5 3.5h7v7M12.5 3.5 4 12"/></svg>'
};

// 人への返信に、同じ文を何人にも送らないように、まとめて返せるのはエージェントの案件だけのとき
const canAsk = (list: ItemSummary[]): boolean => list.every((x) => !!itemSource(x).engine);

// まとめて決める帯。案件の下の帯と同じ部品。マイクと相談は1件ずつの操作なので、ここにはない
// keys：中身を並べた画面だけ、⌘↵ で決められる
export function barHtml(kind: Kind, list: ItemSummary[], keys = false): string {
  return `<div class="itm-pill" data-kind="${kind}"><button type="button" class="itm-go${keys ? "" : " is-plain"}" data-group="go">${KINDS[kind].all(list.length)}${keys ? " <kbd>⌘↵</kbd>" : ""}</button>${canAsk(list) ? actBtn("reply", 'data-group="ask"') : ""}${readOnly(kind) ? "" : actBtn("done", 'data-group="done"')}${actBtn("hide", 'data-group="hide"')}</div>`;
}

export interface GroupRow {
  kind: BatchKind;
  key: string;
  list: ItemSummary[];
  open: boolean;
  index: number;
  selected: boolean;
  bars: string;
  time: string;
  // 開いたときの、いちばん下。まとめて決める帯か、全員に伝える欄。決めるものがなければ空
  foot: string;
  // 中の行。last なら、つなぐ線はここで終わる
  row: (x: ItemSummary, last: boolean) => string;
}
export function groupHtml({
  kind,
  key,
  list,
  open,
  index,
  selected,
  bars,
  time,
  foot,
  row
}: GroupRow): string {
  const [first] = list;
  if (!first) return "";
  const name = kind === "closed" ? "Auto-closed" : KINDS[kind].name,
    unread = list.some((x) => x.unread);
  return `<li class="ibx-row is-group${open ? " is-open" : ""}${selected ? " is-sel" : ""}${unread ? " is-unread" : ""}" data-key="g-${key}" data-i="${index}" data-kind="${kind}" style="--i:${index}"><button type="button" class="ibx-zone" data-fold="${key}" aria-expanded="${open}" aria-label="${name}">${ICON.arrow}<span class="ibx-stack"><s></s><s></s><span class="ibx-mark">${itemSource(first).mark}</span><em>${list.length}</em></span></button><span class="ibx-name">${name}</span><span class="ibx-line"><span class="ibx-ai" translate="no">${list.map((x) => esc(shortTitle(x))).join("<i>·</i>")}</span></span><span class="ibx-end">${bars}<span class="ibx-time">${time}</span></span></li><li class="ibx-kids${open ? " is-open" : ""}" data-key="k-${key}"${open ? "" : " inert"}><div><ul role="list">${list.map((x, i) => row(x, i === list.length - 1)).join("")}</ul><div class="ibx-kidbar"${foot ? "" : " hidden"}>${foot}</div></div></li>`;
}

// 中身を並べた画面。d がまだなら、題と一言だけを先に出す
export function pageHtml(
  kind: Kind,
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
          : readOnly(kind)
            ? "Mark done"
            : option && option.label === option.result_text
              ? `<span translate="no">${esc(option.label)}</span>`
              : esc(option?.label ?? "Merge it");
      return `<article class="ibx-card" data-key="${esc(x.id)}" data-id="${esc(x.id)}">${head}${body}<div class="itm-pill"><button type="button" class="itm-go is-plain" data-card="go"${d ? "" : " disabled"}>${go}</button>${actBtn("reply", 'data-card="open"')}${readOnly(kind) ? "" : actBtn("done", 'data-card="done"')}${actBtn("hide", 'data-card="hide"')}</div></article>`;
    })
    .join("")}</div>`;
}
