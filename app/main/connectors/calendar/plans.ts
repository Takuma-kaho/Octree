import { randomBytes } from "node:crypto";
import { fail } from "../../ops/context";
import type { EventPlan, EventRequest, Outgoing, Person } from "../types";
import { eventsPath, path, type Api, type Entry } from "./api";
import {
  available,
  day,
  find,
  free,
  hash,
  local,
  midnight,
  place,
  schedule,
  title,
  type Slot,
  type Span
} from "./schedule";

type When = Span & { all_day: boolean };
// 終日なら、今日の予定はまだ過ぎていない
const past = (t: When, now: number) => t.start < (t.all_day ? midnight(now) : now);
const localDate = (at: number) => local(at).slice(0, 10);
const invalid = (hint: string): never => fail("invalid_request", hint);
function when({ start, end }: { start: string; end: string }, now: number): When {
  const all_day = start.length === 10;
  function parse(text: string) {
    const at = Date.parse(all_day ? text + "T00:00" : text);
    if (!Number.isFinite(at) || (all_day ? localDate(at) : local(at).replace(" ", "T")) !== text)
      invalid("Use valid local times YYYY-MM-DDTHH:MM or two dates YYYY-MM-DD.");
    return at;
  }
  const from = parse(start),
    last = parse(end);
  const until = all_day ? midnight(last, 1) : last;
  const limit = new Date(from);
  if (until <= from || until > limit.setDate(limit.getDate() + 31))
    invalid("Choose a positive duration of at most 31 days.");
  const time = { start: from, end: until, all_day };
  if (past(time, now))
    invalid(
      "Choose a future start. Local time: " +
        local(now) +
        " " +
        new Date(now).toLocaleDateString("en-US", { weekday: "long" }) +
        "."
    );
  return time;
}
const same = (a: When, b: When) => a.start === b.start && a.end === b.end && a.all_day === b.all_day;
const unsafe = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;
function people(account: string, r: Extract<EventRequest, { action: "create" }>) {
  if (unsafe.test(r.title) || unsafe.test(r.place ?? ""))
    invalid("Remove control characters from title and place.");
  const guests: Person[] = [],
    seen = new Set([account.toLowerCase()]);
  for (const g of r.guests) {
    const address = g.address.toLowerCase();
    if (unsafe.test(address) || /[\s<>",;]/.test(address) || !/^[^@]+@[^@.]+(?:\.[^@.]+)+$/.test(address))
      invalid("Use a valid email address for each guest.");
    if (unsafe.test(g.name)) invalid("Remove control characters from guest names.");
    if (!seen.has(address)) guests.push({ name: g.name, address });
    seen.add(address);
  }
  return guests;
}
export const organizes = (e: Entry) => !e.organizer || !!e.organizer.self;
const editable = (e: Entry) => organizes(e) && !e.locked && (!e.eventType || e.eventType === "default");
// 出欠の返事だけでも etag が変わるため、案を作り直す必要のある項目だけ比べる。
const version = (e: Entry) =>
  hash([
    e.start?.dateTime ?? e.start?.date,
    e.end?.dateTime ?? e.end?.date,
    e.summary,
    place(e),
    e.status,
    (e.attendees ?? []).map((g) => g.email?.toLowerCase()).sort()
  ]);
function original(e: Entry) {
  const t = e.originalStartTime;
  return t?.date ?? t?.dateTime ?? fail("not_connected");
}
export async function plan(
  api: Api,
  account: string,
  request: EventRequest,
  scopes: string[] | null,
  now: number
): Promise<EventPlan[]> {
  const times = request.action === "delete" ? [] : request.times.map((t) => when(t, now));
  if (times.some((t, i) => times.slice(0, i).some((x) => same(x, t)))) invalid("Choose distinct times.");
  const calendars = (await api.calendars()).scopes;
  const owned = calendars.filter((c) => c.selected);
  const visible = calendars.filter((c) => !scopes || scopes.includes(c.id));
  let source: Slot | undefined;
  let guests: Person[];
  if (request.action === "create") {
    guests = people(account, request);
  } else {
    source = await find(api, owned, request.id);
    const e = source.raw;
    if (e.status === "cancelled") fail("not_found");
    if (!organizes(e))
      fail(
        "not_allowed",
        "Only the organizer can change this event. Suggest replying to the invitation or contacting the organizer."
      );
    if (!editable(e) || source.end <= now)
      fail("not_allowed", "Choose an unlocked, regular event that has not ended.");
    if (e.recurrence) invalid("Use the ID of a single occurrence.");
    guests = (e.attendees ?? []).flatMap((g) =>
      !g.email ||
      g.self ||
      g.organizer ||
      g.resource ||
      g.email.toLowerCase() === account.toLowerCase() ||
      g.email.toLowerCase() === e.organizer?.email?.toLowerCase()
        ? []
        : [{ name: g.displayName || g.email, address: g.email }]
    );
    if (request.action === "delete")
      times.push({ start: source.start, end: source.end, all_day: source.all_day });
    else if (times.some((t) => same(t, source!))) invalid("Choose a different time.");
  }
  const calendar = source?.calendar ?? owned.find((c) => c.id === account) ?? fail("not_allowed");
  const create = request.action === "create" ? request : null;
  const plans: EventPlan[] = [];
  const days = new Map<number, Slot[]>();
  for (const time of times) {
    const raw = source?.raw ?? { id: randomBytes(16).toString("hex") };
    const target: Record<string, string> = { calendar: calendar.id, event: raw.id };
    if (source) target.version = version(raw);
    if (create?.meet) target.meet = "1";
    const start = midnight(time.start);
    const rows =
      days.get(start) ?? (await schedule(api, visible, start, midnight(start, times.length > 1 ? 8 : 1)));
    days.set(start, rows);
    const others = day({ ...time, raw, calendar }, rows);
    if (times.length > 1 && others.some((x) => x.overlaps)) {
      const busy = rows.filter((x) => x.raw.id !== raw.id);
      invalid(available(free(start, time.end - time.start, busy, now)));
    }
    const change: EventPlan = {
      action: request.action,
      title: create?.title ?? title(source!),
      notes: create?.notes ?? "",
      guests,
      target,
      info: {
        ...time,
        place: create ? create.place || (create.meet ? "Google Meet" : null) : place(raw),
        guests: guests.length,
        repeats: !!raw.recurringEventId,
        before: source && request.action === "move" ? { start: source.start, end: source.end } : null,
        cancelled: false,
        day: others
      }
    };
    plans.push(change);
    if (request.action === "delete" && raw.recurringEventId)
      plans.push({
        ...change,
        action: "delete_following",
        target: { ...target, parent: raw.recurringEventId, original: original(raw) }
      });
  }
  return plans;
}

function checked(account: string, out: Outgoing) {
  const change = out.change ?? fail("invalid_request");
  const { calendar, event, version, parent, original } = change.target ?? fail("invalid_request");
  if (
    !["create", "move", "delete", "delete_following"].includes(change.action) ||
    out.kind !== "comment" ||
    out.rsvp ||
    out.files.length ||
    !calendar ||
    !event ||
    (change.action === "create" ? calendar !== account : !version) ||
    (change.action === "delete_following" && (!parent || !original || !Number.isFinite(Date.parse(original))))
  )
    fail("invalid_request");
  return change;
}
function dates(info: When, previous?: Entry) {
  const zone = previous?.start?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  function value(at: number, timeZone = zone) {
    if (info.all_day) return { date: localDate(at), ...(previous ? { dateTime: null, timeZone: null } : {}) };
    return { dateTime: new Date(at).toISOString(), timeZone, ...(previous ? { date: null } : {}) };
  }
  return { start: value(info.start), end: value(info.end, previous?.end?.timeZone) };
}
function compact(at: number, zone: string) {
  if (zone === "UTC") return new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, "");
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    dateStyle: "short",
    timeStyle: "medium",
    hourCycle: "h23"
  });
  return parts.format(at).replace(" ", "T").replace(/[-:]/g, "");
}
// 移動済みの回でも、元の開始時刻で区切る。終日の境界は日付だけで計算する。
function trimmed(parent: Entry, original: string) {
  const at = Date.parse(original);
  const first = parent.start?.date ?? parent.start?.dateTime ?? fail("not_connected");
  if (Date.parse(first) === at) return null;
  if (!(Date.parse(first) < at) || !parent.recurrence?.length) fail("duplicate");
  const allDay = original.length === 10;
  const until = allDay
    ? new Date(at - 86400000).toISOString().slice(0, 10).replaceAll("-", "")
    : compact(at - 1000, "UTC") + "Z";
  return parent.recurrence.flatMap((line) => {
    if (/^RRULE:/i.test(line)) {
      const fields = line
        .slice(6)
        .split(";")
        .filter((x) => !/^(UNTIL|COUNT)=/i.test(x));
      return ["RRULE:" + fields.join(";") + ";UNTIL=" + until];
    }
    if (!/^RDATE[;:]/i.test(line)) return [line];
    const split = line.indexOf(":");
    const prefix = line.slice(0, split + 1);
    const zone = /;TZID=([^;:]+)/i.exec(prefix)?.[1] || parent.start?.timeZone || "UTC";
    const values = line
      .slice(split + 1)
      .split(",")
      .filter((value) => {
        const cutoff = allDay
          ? original.replaceAll("-", "")
          : compact(at, value.endsWith("Z") ? "UTC" : zone);
        return value < cutoff;
      });
    return values.length ? [prefix + values.join(",")] : [];
  });
}
// Google は、決まりの項目の順を入れ替えて返すことがある
const rules = (lines: string[] = []) => JSON.stringify(lines.map((x) => x.split(/[:;]/).sort()).sort());
const updates = "?sendUpdates=all";
async function write(api: Api, calendar: string, e: Entry, body?: object) {
  await api.call(path(calendar, e.id) + updates, {
    method: body ? "PATCH" : "DELETE",
    body,
    match: e.etag || fail("not_connected")
  });
}
export async function send(api: Api, account: string, out: Outgoing, now: number) {
  const { action, info, target, title, notes, guests } = checked(account, out);
  const calendar = target.calendar!,
    event = target.event!;
  if ((action === "create" || action === "move") && past(info, now)) fail("duplicate");
  if (action === "create") {
    const meet = target.meet === "1";
    await api.call(eventsPath(calendar) + updates + "&conferenceDataVersion=1", {
      method: "POST",
      body: {
        id: event,
        summary: title,
        location: meet && info.place === "Google Meet" ? undefined : (info.place ?? undefined),
        description: notes,
        ...dates(info),
        attendees: guests.map((g) => ({ email: g.address, displayName: g.name })),
        conferenceData: meet
          ? { createRequest: { requestId: event, conferenceSolutionKey: { type: "hangoutsMeet" } } }
          : undefined
      }
    });
    return event;
  }
  if (!(await api.calendars()).scopes.some((c) => c.selected && c.id === calendar)) fail("not_allowed");
  const e = await api.optional(calendar, event);
  if (!e || e.status === "cancelled") {
    if (action === "delete" || (action === "delete_following" && (await lookup(api, account, out))))
      return event;
    fail("duplicate");
  }
  if (!editable(e) || e.recurrence || version(e) !== target.version) fail("duplicate");
  if (action === "delete_following") {
    if (target.parent !== e.recurringEventId || target.original !== original(e)) fail("duplicate");
    const parent = await api.optional(calendar, target.parent!);
    if (!parent || parent.status === "cancelled") return event;
    if (!editable(parent)) fail("duplicate");
    const recurrence = trimmed(parent, target.original);
    await write(api, calendar, parent, recurrence ? { recurrence } : undefined);
  } else {
    await write(api, calendar, e, action === "move" ? dates(info, e) : undefined);
  }
  return event;
}
export async function lookup(api: Api, account: string, out: Outgoing) {
  const { action, info, target } = checked(account, out);
  const event = target.event!;
  const e = await api.optional(target.calendar!, action === "delete_following" ? target.parent! : event);
  if (action === "create") return e ? event : null;
  if (!e || e.status === "cancelled") return action === "move" ? null : event;
  if (action === "delete") return null;
  if (action === "delete_following") {
    const recurrence = trimmed(e, target.original!);
    return recurrence && rules(recurrence) === rules(e.recurrence) ? event : null;
  }
  const start = info.all_day ? e.start?.date : e.start?.dateTime;
  const end = info.all_day ? e.end?.date : e.end?.dateTime;
  if (!start || !end) return null;
  return (
    info.all_day
      ? start === localDate(info.start) && end === localDate(info.end)
      : Date.parse(start) === info.start && Date.parse(end) === info.end
  )
    ? event
    : null;
}
