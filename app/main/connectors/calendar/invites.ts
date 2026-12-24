import { z } from "zod";
import type { Fetched, FetchRequest, Scope } from "../types";
import { day, hash, incoming, invited, pending, place, self, type Slot } from "./schedule";

const digest = z.string().regex(/^[\w-]{43}$/);
const span = z.object({ start: z.number(), end: z.number() });
const snapshot = span.extend({
  id: z.string().regex(/^[\w-]+$/),
  calendar: digest,
  location: digest,
  day: digest,
  response: digest,
  before: span.nullable(),
  all_day: z.boolean(),
  occurrence: z
    .string()
    .regex(/^[\w-]+$/)
    .nullable()
});
type Snapshot = z.infer<typeof snapshot>;
function previous(cursor: string | null) {
  try {
    return z.array(snapshot).parse(JSON.parse(cursor ?? "[]"));
  } catch {
    return [];
  }
}
function localTime(s: Slot) {
  if (s.all_day) return "day";
  const zone = s.raw.start?.timeZone;
  return new Date(s.start).toLocaleTimeString("en-GB", { timeZone: zone });
}
function invitations(rows: Slot[], now: number) {
  const groups = new Map<string, Slot[]>(),
    result = new Map<string, Slot>();
  for (const s of rows) {
    if (s.start <= now || !invited(s.raw)) continue;
    const parent = s.raw.recurringEventId;
    if (!parent) {
      result.set(s.raw.id, s);
      continue;
    }
    const group = groups.get(parent) ?? [];
    group.push(s);
    groups.set(parent, group);
  }
  for (const [parent, group] of groups) {
    const counts = new Map<string, number>();
    const regular = group.filter((s) => {
      const original = s.raw.originalStartTime;
      return (
        !(original?.dateTime && Date.parse(original.dateTime) !== s.start) &&
        !(original?.date && original.date !== s.raw.start?.date)
      );
    });
    for (const s of regular) {
      const time = localTime(s);
      counts.set(time, (counts.get(time) ?? 0) + 1);
    }
    const usual = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    const normal = new Set(regular);
    for (const s of group) {
      if (!normal.has(s) || localTime(s) !== usual) result.set(s.raw.id, s);
      else if (!result.has(parent) || (!pending(result.get(parent)!.raw) && pending(s.raw)))
        result.set(parent, s);
    }
  }
  return result;
}
const needsAction = hash("needsAction");
export function changes(request: FetchRequest, calendars: Scope[], rows: Slot[], now: number): Fetched {
  const old = new Map(previous(request.cursor).map((x) => [x.id, x]));
  const open = new Set(request.open);
  const next: Snapshot[] = [];
  const items: Fetched["items"] = [],
    closed: string[] = [],
    gone: string[] = [],
    events: NonNullable<Fetched["events"]> = [];
  let more = false;
  for (const [id, s] of invitations(rows, now)) {
    const prev = old.get(id);
    old.delete(id);
    const { start, end, raw, all_day } = s;
    const response = hash(self(raw)?.responseStatus ?? "needsAction");
    const location = hash(place(raw)),
      schedule = hash(day(s, rows));
    // 次の回に表示が移っただけなら、日時変更として知らせない。
    const advanced = !!prev?.occurrence && prev.occurrence !== raw.id && prev.start <= now;
    const moved =
      !!prev && !advanced && (prev.start !== start || prev.end !== end || prev.all_day !== all_day);
    const changed = !!prev && !advanced && (moved || location !== prev.location);
    const waiting = response === needsAction;
    const deliver = changed || (waiting && prev?.response !== needsAction);
    if (deliver && items.length >= 50) {
      more = true;
      if (prev) next.push(prev);
      continue;
    }
    const before = moved
      ? { start: prev.start, end: prev.end }
      : changed || advanced
        ? null
        : (prev?.before ?? null);
    next.push({
      id,
      start,
      end,
      all_day,
      response,
      location,
      day: schedule,
      calendar: hash(s.calendar.id),
      before,
      occurrence: id === raw.recurringEventId ? raw.id : null
    });
    if (deliver) items.push(incoming(s, id, rows, now, before));
    else if (open.has(id)) {
      if (!waiting && prev?.response !== response) closed.push(id);
      else if (advanced || prev?.day !== schedule) {
        const { free, ...event } = incoming(s, id, rows, now, before).event!;
        void free;
        events.push({ id, event });
      }
    }
  }
  const selected = new Map(calendars.map((c) => [hash(c.id), c]));
  for (const prev of old.values()) {
    const { id, start, end, all_day } = prev;
    const calendar = selected.get(prev.calendar);
    // 設定で外したカレンダーの予定を、中止として知らせない。
    if (!calendar) continue;
    const actual = rows.find((s) => s.raw.id === id && s.calendar.id === calendar.id);
    if (start <= now || (actual && actual.start <= now) || prev.response === needsAction) {
      if (open.has(id)) gone.push(id);
      continue;
    }
    if (items.length >= 50) {
      more = true;
      next.push(prev);
      continue;
    }
    // 消えた予定の題や主催者は保存していないため、カレンダー名で知らせる。
    const s = actual ?? {
      calendar,
      start,
      end,
      all_day,
      raw: { id, recurringEventId: prev.occurrence ? id : undefined }
    };
    items.push(incoming(s, id, rows, now, null, true));
  }
  for (const s of rows) {
    if (s.start <= now && open.has(s.raw.id) && !gone.includes(s.raw.id)) gone.push(s.raw.id);
  }
  return { items, closed, gone, events, more, cursor: JSON.stringify(next), wait: 300000 };
}
