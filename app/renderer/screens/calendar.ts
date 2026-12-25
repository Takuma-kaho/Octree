import type { EventChange, EventInfo, Option } from "@shared/model/item";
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
function columns(blocks: Block[], from: number, to: number, minHeight: number) {
  const ends: number[] = [];
  let group = { size: 0 };
  return blocks.map((block) => {
    const top = Math.max(0, ((block.start - from) / hour) * px);
    const bottom = Math.max(top + minHeight, ((Math.min(block.end, to) - from) / hour) * px);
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
  about = (text: string) => `<p class="itm-p" translate="no">${esc(text)}</p>`,
  plan?: EventChange
): string {
  const remove = plan?.action === "delete" || plan?.action === "delete_following";
  const lang = currentLang();
  const date = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric", weekday: "short" });
  const clock = new Intl.DateTimeFormat(lang, { hour: "numeric", minute: "2-digit" });
  const day = (at: number) => date.format(at).replace(/\((.)\)/, "（$1）");
  const range = ({ start, end }: Span) =>
    clock.format(start) + "–" + (midnight(start) !== midnight(end) ? day(end) + " " : "") + clock.format(end);
  const old = remove ? null : e.before;
  const change = old
    ? `<s>${esc((midnight(old.start) !== midnight(e.start) ? day(old.start) + " " : "") + range(old))}</s> → `
    : "";
  const cancelled = !plan && e.cancelled;
  const status = cancelled ? "Event cancelled" : e.all_day ? "All day" : range(e);
  const labels = [status];
  // 消す予定が重なっていても、もう困らない
  const clash = (b: { overlaps: boolean }) => !cancelled && !remove && b.overlaps;
  if (e.day.some(clash)) labels.push("Overlapping");
  if (e.repeats) labels.push("Repeats");
  const notes = labels.map(t);
  const start = midnight(e.start),
    end = midnight(e.start, 1);
  const full = (b: Span) => b.start <= start && b.end >= end;
  const blocks: Block[] = e.day.map((b) => ({
    ...b,
    style: clash(b) || (cancelled && b.overlaps) ? "hit" : ""
  }));
  if (!cancelled) blocks.push({ start: e.start, end: e.end, title, style: remove ? "old" : "invite" });
  if (old && !cancelled && !full(old) && old.start >= start && old.start < end)
    blocks.push({ ...old, title: t("Previous time"), style: "old" });
  blocks.sort((a, b) => a.start - b.start);
  const focus = e.all_day
    ? (blocks.find((b) => !full(b) && b.start >= start && b.start < end)?.start ?? start + 10 * hour)
    : e.start;
  const span =
    plan && !e.all_day
      ? Math.max(plan.action === "move" ? 4 : 5, Math.min(10, Math.ceil((e.end - focus) / hour) + 2))
      : e.all_day
        ? 8
        : Math.min(
            10,
            Math.max(4, Math.ceil((e.end - start) / hour) - Math.floor((focus - start) / hour) + 4)
          );
  // 案は、同じ日に並ぶ予定をなるべく一緒に見せる。
  const first = blocks.find((b) => !full(b))?.start ?? focus;
  const focusHour = Math.floor((focus - start) / hour);
  const lead =
    plan && !e.all_day
      ? Math.min(
          Math.max(0, span - Math.ceil((e.end - start) / hour) + focusHour),
          Math.max(1, focusHour - Math.floor((first - start) / hour))
        )
      : 2;
  const from = Math.max(start, Math.min(end - span * hour, start + (focusHour - lead) * hour));
  const to = from + span * hour;
  const visible = blocks.filter((b) => b.start < to && b.end > from);
  const label = visible.map((b) => b.title + " " + (full(b) ? t("All day") : range(b))).join(". ");
  const tile = (b: Block, style = "") =>
    `<div class="itm-slot ${b.style}${plan && b.end - b.start <= hour / 2 ? " short" : ""}" style="${style}" data-full>${esc(b.title)}</div>`;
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
    to,
    plan ? 17 : 23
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
  const description = plan
    ? body.trim()
    : body
        .trim()
        .split("\n")
        .filter((line) => line.trim() !== e.place)
        .join("\n")
        .trim();
  const guests = plan ? people(plan) : esc(t(e.guests === 1 ? "1 other" : e.guests + " others"));
  return `<p class="itm-p" translate="no">${e.place ? esc(e.place) + " · " : ""}${guests}</p>
 <div class="itm-art itm-calendar" translate="no"><div class="itm-art-h"><b>${esc(day(e.start))}</b><span class="r">${cancelled ? "" : change}${notes.map((note, i) => (remove && !i ? `<s>${esc(note)}</s>` : `<span>${esc(note)}</span>`)).join(" · ")}</span></div>
 <div role="img" aria-label="${esc(label || title + " " + notes.join(" · "))}">${all ? `<div class="itm-allday">${all}</div>` : ""}<div class="itm-hours" style="height:${height}px">${ticks}${slots}</div></div></div>${description ? about(description) : ""}`;
}

function people({ action, guests }: EventChange): string {
  const [first, ...rest] = guests;
  if (!first) return esc(t("Just me"));
  if (action === "create")
    return guests
      .map(
        ({ name, address }) =>
          `${name && name !== address ? esc(name) + " " : ""}<span class="dim">${esc(address)}</span>`
      )
      .join(", ");
  const more = rest.length ? " " + t(rest.length === 1 ? "1 other" : rest.length + " others") : "";
  const all = guests.map((g) => g.name || g.address).join(", ");
  return `<span tabindex="0" data-full="${esc(all)}">${esc((first.name || first.address) + more)}</span>`;
}

export function eventPlanHtml(plan: EventChange, about?: (text: string) => string): string {
  return `<div class="itm-plan">${calendarHtml(plan.info, plan.title, plan.action === "create" ? plan.notes : "", about, plan)}</div>`;
}

export const skipEvent = ["Don’t create", "Don’t change", "Keep it", "Check the event again", "Leave it"];

export function eventLabel({ action, info, guests }: EventChange, options: Option[] = []): string {
  const n = guests.length;
  if (action === "delete_following")
    return t(n ? "Delete this and all future events and notify guests" : "Delete this and all future events");
  const notify = n === 0 ? "" : n === 1 ? " and notify 1 person" : ` and notify ${n} people`;
  if (action === "delete") return t((info.repeats ? "Delete only this occurrence" : "Delete event") + notify);
  const when = eventTime(info, options);
  if (action === "create") return t((n ? "Send invitation" : "Create event") + (when ? " for " + when : ""));
  return t(
    (info.repeats ? "Move only this occurrence" : "Move event") + (when ? " to " + when : "") + notify
  );
}

function eventTime(info: EventInfo, options: Option[]): string {
  const others = options.flatMap((o) =>
    o.event && o.event.info.start !== info.start ? [new Date(o.event.info.start)] : []
  );
  if (!others.length) return "";
  const date = new Date(info.start);
  const showDay = others.some((d) => d.getDay() === date.getDay() && midnight(+d) !== midnight(+date));
  const lang = currentLang();
  const day = date
    .toLocaleDateString(lang, {
      weekday: lang === "ja" ? "long" : "short",
      ...(showDay ? { month: "short", day: "numeric" } : {})
    })
    .replace(/曜日/, "曜");
  return (
    day + (info.all_day ? "" : " " + date.toLocaleTimeString(lang, { hour: "numeric", minute: "2-digit" }))
  );
}

export function eventNotice({ action, guests }: EventChange): string {
  const [first, ...rest] = guests;
  if (action === "create") {
    if (!first) return "Creating event";
    return (
      "Inviting " +
      (first.name || first.address) +
      (rest.length === 0 ? "" : rest.length === 1 ? " and 1 other" : ` and ${rest.length} others`)
    );
  }
  if (!first) return action === "move" ? "Moving event" : "Deleting event";
  return `Notifying ${rest.length ? guests.length + " people" : "1 person"} of the ${action === "move" ? "change" : "cancellation"}`;
}
