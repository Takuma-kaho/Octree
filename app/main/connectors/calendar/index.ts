import type { Screen } from "..";
import { fail, Failure } from "../../ops/context";
import type { Account, Connector, Incoming, Outgoing, Scope } from "../types";
import { google, path, type Api, type Entry } from "./api";
import { changes, missing } from "./invites";
import {
  date,
  free,
  incoming,
  invited,
  link,
  midnight,
  plain,
  schedule,
  self,
  slot,
  title,
  type Span
} from "./schedule";

async function target(api: Api, out: Outgoing) {
  const { calendar, event } = out.meta;
  if (
    !calendar ||
    !event ||
    !["comment", "send_reply"].includes(out.kind) ||
    out.files.length ||
    (!out.rsvp && !out.body.trim())
  )
    fail("invalid_request");
  const e = await api.get(calendar, event);
  const me = self(e);
  if (!invited(e) || !me?.email) fail("send_failed");
  return { calendar, event, me };
}
async function find(api: Api, calendars: Scope[], id: string) {
  for (const c of calendars) {
    try {
      const found = slot(await api.get(c.id, id), c);
      if (found) return found;
    } catch (e) {
      if (!(e instanceof Failure && e.code === "not_found")) throw e;
    }
  }
  fail("not_found");
}
const pad = (n: number) => String(n).padStart(2, "0");
function local(at: number) {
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
const range = (s: Span) => local(s.start) + " – " + local(s.end);
const available = (slots: Span[]) => "Available times: " + (slots.map(range).join(", ") || "none");
export function calendar(screen: Screen, base?: string, clock = Date.now): Connector {
  const client = google(screen, clock, base);
  const apiFor = (a: Account) => client.session(a.credential);
  return {
    connect: client.connect,
    cancel: client.cancel,
    close(a) {
      client.clear(a?.credential.refresh_token);
      return Promise.resolve();
    },
    async scopes(a) {
      return (await apiFor(a).calendars()).scopes;
    },
    async fetch(a, r) {
      if (r.feed !== "invites")
        return { items: [], closed: [], more: false, cursor: r.cursor ?? "[]", wait: 300000 };
      const api = apiFor(a),
        now = clock();
      const calendars = (await api.calendars()).scopes.filter((c) => !r.scopes || r.scopes.includes(c.id));
      const rows = await schedule(api, calendars, midnight(now, -1), midnight(now, 91), "", true);
      // 一覧から消えたものは、1つずつ見て確かめる。先の日に移っただけのこともある
      const found = new Map<string, Entry | null>();
      for (const { id, calendar } of missing(r.cursor, calendars, rows, now))
        found.set(
          id,
          await api.get(calendar, id).catch((e: unknown) => {
            if (e instanceof Failure && e.code === "not_found") return null;
            throw e;
          })
        );
      return changes(r, calendars, rows, now, found);
    },
    async send(a, out) {
      const api = apiFor(a);
      const { calendar, event, me } = await target(api, out);
      await api.call(path(calendar, event) + "?sendUpdates=all", {
        attendeesOmitted: true,
        attendees: [{ email: me.email, responseStatus: out.rsvp ?? me.responseStatus, comment: out.body }]
      });
      return event;
    },
    async lookup(a, out) {
      const { event, me } = await target(apiFor(a), out);
      return (!out.rsvp || me.responseStatus === out.rsvp) && (me.comment ?? "") === out.body ? event : null;
    },
    async search(a, query, limit) {
      const api = apiFor(a),
        day = date(query),
        now = clock();
      const rows = await schedule(
        api,
        (await api.calendars()).scopes,
        day ?? midnight(now, -1),
        day === null ? midnight(now, 91) : midnight(day, 1),
        day === null ? query : ""
      );
      return rows.slice(0, limit).map((s) => ({
        id: s.raw.id,
        title: title(s),
        from: s.raw.organizer?.displayName || s.raw.organizer?.email || s.calendar.name,
        excerpt: [range(s), s.raw.location, plain(s.raw.description)].filter(Boolean).join("\n"),
        at: s.start,
        url: link(s.raw)
      }));
    },
    async read(a, id): Promise<Incoming> {
      const api = apiFor(a),
        now = clock();
      const calendars = (await api.calendars()).scopes;
      if (id.startsWith("day:")) {
        const start = date(id.slice(4)) ?? fail("invalid_request");
        const rows = await schedule(api, calendars, start, midnight(start, 1));
        const body = [
          local(start),
          ...rows.map((s) => [range(s), title(s), s.raw.location].filter(Boolean).join(" ")),
          available(free(start, 1800000, rows, now).filter((x) => x.start < midnight(start, 1)))
        ].join("\n");
        return {
          id,
          title: id.slice(4),
          scope: null,
          url: null,
          kind: "notice",
          automatic: true,
          reply: null,
          change: null,
          messages: [
            { id, from: { name: "Google Calendar", address: "" }, mine: false, at: start, body, files: [] }
          ]
        };
      }
      const s = await find(api, calendars, id);
      const rows = await schedule(api, calendars, midnight(s.start), midnight(s.start, 8));
      const item = incoming(s, id, rows, now);
      const event = item.event!,
        message = item.messages[0]!;
      message.body = [
        range(s),
        message.body,
        "Other events that day:",
        ...event.day.map((x) => range(x) + " " + x.title),
        available(event.free)
      ].join("\n");
      return item;
    }
  };
}
