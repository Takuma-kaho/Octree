import type { EventInfo } from "@shared/model/item";
import { esc } from "../shell/dom";
import { currentLang, t } from "../shell/i18n";

const hour = 3600000,
  px = 34;
type Span = Pick<EventInfo, "start" | "end">;
type Block = Span & { title: string; style: string };

function midnight(at: number, offset = 0): number {
  const d = new Date(at);
  d.setDate(d.getDate() + offset);
  return d.setHours(0, 0, 0, 0);
}

// 短い予定を読みやすく伸ばした分も、重なりの計算に入れる。
function columns(blocks: Block[], from: number, to: number) {
  const ends: number[] = [];
  let group = { size: 0 };
  return blocks.map((block) => {
    const top = Math.max(0, ((block.start - from) / hour) * px);
    const bottom = Math.max(top + 23, ((Math.min(block.end, to) - from) / hour) * px);
    if (ends.every((end) => end <= top)) {
      ends.length = 0;
      group = { size: 0 };
    }
    const free = ends.findIndex((end) => end <= top);
    const col = free < 0 ? ends.length : free;
    ends[col] = bottom;
    group.size = ends.length;
    return { block, top, bottom, col, group };
  });
}

// about：説明の見せ方（長いものは、たたむ）
export function calendarHtml(
  e: EventInfo,
  title: string,
  body: string,
  about = (text: string) => `<p class="itm-p" translate="no">${esc(text)}</p>`
): string {
  const lang = currentLang();
  const date = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric", weekday: "short" });
  const clock = new Intl.DateTimeFormat(lang, { hour: "numeric", minute: "2-digit" });
  const day = (at: number) => date.format(at).replace(/\((.)\)/, "（$1）");
  const range = ({ start, end }: Span) =>
    clock.format(start) + "–" + (midnight(start) !== midnight(end) ? day(end) + " " : "") + clock.format(end);
  const old = e.before;
  const change = old
    ? `<s>${esc((midnight(old.start) !== midnight(e.start) ? day(old.start) + " " : "") + range(old))}</s> → `
    : "";
  const status = e.cancelled ? "Event cancelled" : e.all_day ? "All day" : range(e);
  const labels = [status];
  if (!e.cancelled && e.day.some((b) => b.overlaps)) labels.push("Overlapping");
  if (e.repeats) labels.push("Repeats");
  const notes = labels.map(t);
  const start = midnight(e.start),
    end = midnight(e.start, 1);
  const full = (b: Span) => b.start <= start && b.end >= end;
  const blocks: Block[] = e.day.map((b) => ({ ...b, style: b.overlaps ? "hit" : "" }));
  if (!e.cancelled) blocks.push({ start: e.start, end: e.end, title, style: "invite" });
  if (old && !e.cancelled && !full(old) && old.start >= start && old.start < end)
    blocks.push({ ...old, title: t("Previous time"), style: "old" });
  blocks.sort((a, b) => a.start - b.start);
  const focus = e.all_day
    ? (blocks.find((b) => !full(b) && b.start >= start && b.start < end)?.start ?? start + 10 * hour)
    : e.start;
  const span = e.all_day
    ? 8
    : Math.min(10, Math.max(4, Math.ceil((e.end - start) / hour) - Math.floor((focus - start) / hour) + 4));
  const from = Math.max(
    start,
    Math.min(end - span * hour, start + (Math.floor((focus - start) / hour) - 2) * hour)
  );
  const to = from + span * hour;
  const visible = blocks.filter((b) => b.start < to && b.end > from);
  const label = visible.map((b) => b.title + " " + (full(b) ? t("All day") : range(b))).join(". ");
  const tile = (b: Block, style = "") =>
    `<div class="itm-slot ${b.style}" style="${style}" data-full>${esc(b.title)}</div>`;
  const all = visible
    .filter(full)
    .map((b) => tile(b))
    .join("");
  const ticks = Array.from(
    { length: span + 1 },
    (_, i) => `<i style="top:${i * px}px"><span>${esc(clock.format(from + i * hour))}</span></i>`
  ).join("");
  const timed = columns(
    visible.filter((b) => !full(b)),
    from,
    to
  );
  const slots = timed
    .map(({ block, top, bottom, col, group }) =>
      tile(
        block,
        `top:${top + 1}px;height:${bottom - top - 2}px;left:calc(${(100 * col) / group.size}% + 8px);width:calc(${100 / group.size}% - 8px)`
      )
    )
    .join("");
  const height = timed.reduce((h, b) => Math.max(h, b.bottom), span * px + 1);
  const description = body
    .trim()
    .split("\n")
    .filter((line) => line.trim() !== e.place)
    .join("\n")
    .trim();
  const guests = t(e.guests === 1 ? "1 other" : e.guests + " others");
  return `<p class="itm-p" translate="no">${e.place ? esc(e.place) + " · " : ""}${esc(guests)}</p>
 <div class="itm-art itm-calendar" translate="no"><div class="itm-art-h"><b>${esc(day(e.start))}</b><span class="r">${e.cancelled ? "" : change}${notes.map((note) => `<span>${esc(note)}</span>`).join(" · ")}</span></div>
 <div role="img" aria-label="${esc(label || title + " " + notes.join(" · "))}">${all ? `<div class="itm-allday">${all}</div>` : ""}<div class="itm-hours" style="height:${height}px">${ticks}${slots}</div></div></div>${description ? about(description) : ""}`;
}
