import { createHash } from "node:crypto";
import { fail } from "../../ops/context";
import type { Incoming, Scope } from "../types";
import type { Api, Entry } from "./api";

export interface Span {
  start: number;
  end: number;
}
export interface Slot extends Span {
  calendar: Scope;
  raw: Entry;
  all_day: boolean;
}
export const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("base64url");
export const self = (e: Entry) => e.attendees?.find((a) => a.self);
export const title = (s: Slot) => s.raw.summary?.trim() || s.calendar.name;
export const place = (e: Entry) => e.location || (e.hangoutLink ? "Google Meet" : null);
export const link = (e: Entry) => (e.htmlLink?.startsWith("https://") ? e.htmlLink : null);
export const invited = (e: Entry) =>
  !!self(e) && !e.organizer?.self && (!e.eventType || e.eventType === "default") && e.status !== "cancelled";
export const pending = (e: Entry) => self(e)?.responseStatus === "needsAction";
export function midnight(at: number, offset = 0) {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
}
export function date(query: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(query)) return null;
  const day = Date.parse(query + "T00:00:00");
  if (!Number.isFinite(day) || new Date(day).getDate() !== Number(query.slice(-2))) fail("invalid_request");
  return day;
}
export function slot(raw: Entry, calendar: Scope): Slot | null {
  const start = Date.parse(raw.start?.dateTime ?? raw.start?.date + "T00:00:00");
  const end = Date.parse(raw.end?.dateTime ?? raw.end?.date + "T00:00:00");
  if (
    !raw.id ||
    !/^[\w-]+$/.test(raw.id) ||
    (raw.recurringEventId && !/^[\w-]+$/.test(raw.recurringEventId)) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end < start
  )
    return null;
  return { calendar, raw, start, end, all_day: !!raw.start?.date };
}
export async function schedule(
  api: Api,
  calendars: Scope[],
  start: number,
  end: number,
  query = "",
  cache = false
) {
  const rows: Slot[] = [];
  for (const calendar of calendars) {
    const entries = await api.events(
      calendar.id,
      {
        timeMin: new Date(start).toISOString(),
        timeMax: new Date(end).toISOString(),
        ...(query ? { q: query } : {})
      },
      cache
    );
    for (const e of entries) {
      if (e.status === "cancelled") continue;
      // 読めない予定が1つあっても、ほかは出す
      const s = slot(e, calendar);
      if (s && s.start < end && s.end > start) rows.push(s);
    }
  }
  return rows.sort((a, b) => a.start - b.start);
}
// 説明は、HTML で書かれていることがある
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };
export function plain(text = "") {
  return text
    .replace(/<br\s*\/?>|<\/(?:p|div|li|ul|ol|h\d)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "・")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (all, name: string) => ENTITIES[name] ?? all)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
const intersects = (a: Span, b: Span) => a.start < b.end && a.end > b.start;
const busy = (s: Slot) => self(s.raw)?.responseStatus !== "declined" && s.raw.transparency !== "transparent";
export function day(s: Slot, rows: Slot[]) {
  const range = { start: midnight(s.start), end: midnight(s.start, 1) };
  // 同じ予定は、いくつものカレンダーに入っていることがある
  const seen = new Set([s.raw.id]);
  return rows
    .filter((x) => {
      if (!busy(x) || !intersects(range, x) || seen.has(x.raw.id)) return false;
      seen.add(x.raw.id);
      return true;
    })
    .slice(0, 20)
    .map((x) => ({
      title: title(x),
      start: x.start,
      end: x.end,
      overlaps: !x.all_day && !s.all_day && intersects(s, x)
    }));
}
export function free(at: number, duration: number, rows: Slot[], now: number) {
  const result: Span[] = [];
  if (duration <= 0 || duration > 9 * 3600000) return result;
  const occupied = rows.filter((s) => busy(s) && !s.all_day);
  for (let offset = 0, days = 0; days < 5; offset++) {
    const d = new Date(midnight(at, offset));
    if (!d.getDay() || d.getDay() === 6) continue;
    days++;
    const until = d.setHours(18);
    for (let start = d.setHours(9); start + duration <= until; start += 1800000) {
      const candidate = { start, end: start + duration };
      if (start > now && !occupied.some((s) => intersects(candidate, s))) result.push(candidate);
      if (result.length === 4) return result;
    }
  }
  return result;
}
// その日の 9:00〜18:00 の空きを、つなげて全部
export function openings(at: number, rows: Slot[], now: number) {
  const result: Span[] = [];
  const until = new Date(at).setHours(18);
  let start = Math.max(new Date(at).setHours(9), Math.ceil(now / 1800000) * 1800000);
  for (const s of rows.filter((s) => busy(s) && !s.all_day && s.end > start)) {
    if (s.start >= until) break;
    if (s.start > start) result.push({ start, end: s.start });
    start = Math.max(start, s.end);
  }
  if (start < until) result.push({ start, end: until });
  return result;
}
export function incoming(
  s: Slot,
  id: string,
  rows: Slot[],
  now: number,
  before: Span | null = null,
  cancelled = false
): Incoming {
  const { raw: e, calendar, start, end, all_day } = s;
  const address = e.organizer?.email ?? "";
  const from = { address, name: e.organizer?.displayName || address || calendar.name };
  const location = place(e);
  const body = [location, plain(e.description)].filter(Boolean).join("\n");
  return {
    id,
    scope: calendar.id,
    title: title(s),
    url: link(e),
    kind: "invite",
    automatic: false,
    change: null,
    reply:
      cancelled || !invited(e) ? null : { to: [from], cc: [], meta: { calendar: calendar.id, event: id } },
    messages: [
      {
        // 元の時間に戻ったときも、新しい知らせとして届ける
        id: id + ":" + hash([start, end, location, cancelled, e.sequence ?? 0]),
        from,
        mine: false,
        body,
        at: Date.parse(e.updated ?? "") || now,
        files: []
      }
    ],
    event: {
      start,
      end,
      all_day,
      place: location,
      guests:
        e.attendees?.filter((a) => !a.self && !a.organizer && (!address || a.email !== address)).length ?? 0,
      repeats: id === e.recurringEventId,
      before,
      cancelled,
      day: day(s, rows),
      free: cancelled || all_day ? [] : free(start, end - start, rows, now)
    }
  };
}

export async function find(api: Api, calendars: Scope[], id: string) {
  for (const c of calendars) {
    const entry = await api.optional(c.id, id);
    const found = entry && slot(entry, c);
    if (found) return found;
  }
  fail("not_found");
}
const pad = (n: number) => String(n).padStart(2, "0");
export function local(at: number) {
  const d = new Date(at);
  return (
    d.getFullYear() +
    "-" +
    pad(d.getMonth() + 1) +
    "-" +
    pad(d.getDate()) +
    " " +
    pad(d.getHours()) +
    ":" +
    pad(d.getMinutes())
  );
}
export const range = (s: Span) => local(s.start) + " – " + local(s.end);
export const available = (slots: Span[], label = "Available times") =>
  label + ": " + (slots.map(range).join(", ") || "none");
