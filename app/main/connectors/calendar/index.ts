import type { Screen } from "..";
import { fail } from "../../ops/context";
import type { Account, Connector, Incoming, Outgoing } from "../types";
import { google, path, type Api, type Entry } from "./api";
import { plan, send, lookup, organizes } from "./plans";
import { changes, missing } from "./invites";
import {
  date,
  openings,
  incoming,
  invited,
  link,
  midnight,
  plain,
  schedule,
  self,
  title,
  find,
  local,
  range,
  available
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
        return { items: [], closed: [], more: false, cursor: r.cursor ?? "[]", wait: null, pace: 300000 };
      const api = apiFor(a),
        now = clock();
      const calendars = (await api.calendars()).scopes.filter((c) => !r.scopes || r.scopes.includes(c.id));
      const rows = await schedule(api, calendars, midnight(now, -1), midnight(now, 91), "", true);
      // 一覧から消えたものは、1つずつ見て確かめる。先の日に移っただけのこともある
      const found = new Map<string, Entry | null>();
      for (const { id, calendar } of missing(r.cursor, calendars, rows, now))
        found.set(id, await api.optional(calendar, id));
      return changes(r, calendars, rows, now, found);
    },
    async plan(a, request, scopes) {
      return plan(apiFor(a), a.account, request, scopes, clock());
    },
    async send(a, out) {
      if (out.change) return send(apiFor(a), a.account, out, clock());
      const api = apiFor(a);
      const { calendar, event, me } = await target(api, out);
      await api.call(path(calendar, event) + "?sendUpdates=all", {
        method: "PATCH",
        body: {
          attendeesOmitted: true,
          attendees: [{ email: me.email, responseStatus: out.rsvp ?? me.responseStatus, comment: out.body }]
        }
      });
      return event;
    },
    async lookup(a, out) {
      if (out.change) return lookup(apiFor(a), a.account, out);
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
        const weekday = (at: number) => new Date(at).toLocaleDateString("en-US", { weekday: "long" });
        const body = [
          `${id.slice(4)} ${weekday(start)} (now ${local(now)} ${weekday(now)})`,
          ...rows.map((s) => [range(s), title(s), s.raw.location].filter(Boolean).join(" ")),
          available(openings(start, rows, now), "Free between 9:00 and 18:00")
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
        "You organize this event: " + (s.calendar.selected && organizes(s.raw) ? "yes" : "no"),
        "Recurring occurrence: " + (s.raw.recurringEventId ? "yes" : "no"),
        "Attendees: " +
          (s.raw.attendees
            ?.filter((g) => g.email && !g.resource)
            .map((g) => (g.displayName || g.email) + " <" + g.email + ">")
            .join(", ") || "none"),
        "Other events that day:",
        ...event.day.map((x) => range(x) + " " + x.title),
        available(event.free)
      ].join("\n");
      return item;
    }
  };
}
