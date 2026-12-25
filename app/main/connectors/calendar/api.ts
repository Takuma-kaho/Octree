import { fail, Failure } from "../../ops/context";
import type { Screen } from "..";
import { browserLogin, exchange, request, type Tokens } from "../browser-login";
import { RateLimited, type Credential, type Scope } from "../types";

export interface Guest {
  email?: string;
  displayName?: string;
  organizer?: boolean;
  resource?: boolean;
  self?: boolean;
  responseStatus?: string;
  comment?: string;
}
interface Time {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}
export interface Entry {
  id: string;
  status?: string;
  etag?: string;
  recurrence?: string[];
  locked?: boolean;
  eventType?: string;
  summary?: string;
  description?: string;
  location?: string;
  hangoutLink?: string;
  htmlLink?: string;
  updated?: string;
  sequence?: number;
  organizer?: Guest;
  attendees?: Guest[];
  start?: Time;
  end?: Time;
  recurringEventId?: string;
  originalStartTime?: Time;
  transparency?: string;
}
interface Calendar {
  id: string;
  summary: string;
  summaryOverride?: string;
  primary?: boolean;
  accessRole: string;
}
interface List<T> {
  items: T[];
  nextPageToken?: string;
}
const scopes = ["calendar.events", "calendar.calendarlist.readonly"].map(
  (s) => "https://www.googleapis.com/auth/" + s
);
const segment = (s: string) =>
  s && s !== "." && s !== ".." ? encodeURIComponent(s) : fail("invalid_request");
export const eventsPath = (calendar: string) => "/calendars/" + segment(calendar) + "/events";
export const path = (calendar: string, id: string) => eventsPath(calendar) + "/" + segment(id);
interface Options {
  method?: "POST" | "PATCH" | "DELETE";
  body?: object;
  match?: string;
  tag?: string;
  signal?: AbortSignal;
}

function refused(res: Response, data: unknown, send: boolean) {
  const error = (data as { error?: { errors?: { reason: string }[]; details?: { reason: string }[] } } | null)
    ?.error;
  const reasons = [...(error?.errors ?? []), ...(error?.details ?? [])].map((e) => e.reason);
  if (res.status === 403) {
    if (reasons.some((s) => s === "rateLimitExceeded" || s === "userRateLimitExceeded"))
      throw new RateLimited(
        res.headers.has("retry-after") ? Date.now() + Number(res.headers.get("retry-after")) * 1000 : null
      );
    if (reasons.some((s) => s === "accessNotConfigured" || s === "SERVICE_DISABLED"))
      fail("not_allowed", "Turn on the Google Calendar API, then try again.");
    if (reasons.includes("insufficientPermissions")) fail("auth_expired");
  }
  if (res.status === 401) fail("auth_expired");
  if (send) fail("send_failed");
  if (res.status === 404 || res.status === 410) fail("not_found");
  fail(res.status === 403 ? "not_allowed" : "not_connected");
}
export function google(screen: Screen, clock: () => number, base?: string) {
  if (base && !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) fail("invalid_request");
  const token = (base || "https://oauth2.googleapis.com") + "/token";
  const root = (base || "https://www.googleapis.com") + "/calendar/v3";
  const login = browserLogin(screen);
  const sessions = new Map<string, Session>();
  class Session {
    private access = "";
    private expiry = 0;
    private refreshing?: Promise<boolean>;
    private cache = new Map<string, { tag: string; items: Entry[] }>();
    constructor(private fields: Credential) {}
    save(t: Tokens) {
      if (!scopes.every((s) => t.scope?.split(/\s+/).includes(s))) fail("auth_expired");
      this.access = t.access_token;
      this.expiry = clock() + 1000 * (t.expires_in ?? 3600);
    }
    async renew() {
      if (this.refreshing) return this.refreshing;
      const { client_id, client_secret, refresh_token } = this.fields;
      if (!client_id || !client_secret || !refresh_token) fail("auth_expired");
      this.refreshing = exchange(token, {
        client_id,
        client_secret,
        refresh_token,
        grant_type: "refresh_token"
      })
        .then((t) => {
          if (!t) return false;
          this.save(t);
          return true;
        })
        .finally(() => {
          this.refreshing = undefined;
        });
      return this.refreshing;
    }
    async call(url: string, { method, body, match, tag, signal }: Options = {}) {
      if (this.expiry <= clock() + 60000 && !(await this.renew())) fail("auth_expired");
      for (let attempt = 0; ; attempt++) {
        const used = this.access;
        const { res, data } = await request(root + url, {
          signal,
          method: method ?? "GET",
          headers: {
            Authorization: "Bearer " + used,
            ...(match ? { "If-Match": match } : {}),
            ...(tag ? { "If-None-Match": tag } : {}),
            ...(body ? { "Content-Type": "application/json" } : {})
          },
          body: JSON.stringify(body)
        });
        if (res.status === 401 && !attempt) {
          if (used === this.access && !(await this.renew())) fail("auth_expired");
          continue;
        }
        if (match && (res.status === 412 || (method === "PATCH" && [404, 410].includes(res.status))))
          fail("duplicate");
        const done =
          (method === "POST" && res.status === 409) ||
          (method === "DELETE" && [404, 410].includes(res.status));
        if (!res.ok && !done && !(tag && res.status === 304)) refused(res, data, !!method);
        return { data, tag: res.headers.get("etag"), same: res.status === 304 };
      }
    }
    async list<T>(url: string, signal?: AbortSignal, pageToken?: string) {
      const rows: T[] = [];
      const address = (token: string) => url + "&pageToken=" + encodeURIComponent(token);
      let next = pageToken ? address(pageToken) : url;
      const seen = new Set<string>();
      do {
        if (seen.has(next)) fail("not_connected");
        seen.add(next);
        const { data } = await this.call(next, { signal });
        const page = data as List<T>;
        if (!Array.isArray(page?.items)) fail("not_connected");
        rows.push(...page.items);
        next = page.nextPageToken ? address(page.nextPageToken) : "";
      } while (next);
      return rows;
    }
    async calendars(signal?: AbortSignal) {
      const rows = await this.list<Calendar>("/users/me/calendarList?maxResults=250", signal);
      const account = rows.find((c) => c.primary)?.id;
      if (!account) fail("auth_expired");
      const scopes: Scope[] = rows.map((c) => ({
        id: c.id,
        name: c.summaryOverride || c.summary,
        // 共有してもらったカレンダーには、その人への招待が並ぶ
        selected: c.accessRole === "owner"
      }));
      return { account, scopes };
    }
    async events(id: string, params: Record<string, string>, cache = false) {
      const url =
        eventsPath(id) +
        "?" +
        new URLSearchParams({
          singleEvents: "true",
          maxResults: "2500",
          orderBy: "startTime",
          ...params
        }).toString();
      const old = cache ? this.cache.get(url) : undefined;
      const { data, tag, same } = await this.call(url, { tag: old?.tag });
      if (same && old) return old.items;
      const page = data as List<Entry> & { etag?: string };
      if (!Array.isArray(page?.items)) fail("not_connected");
      const items = page.items;
      if (page.nextPageToken) items.push(...(await this.list<Entry>(url, undefined, page.nextPageToken)));
      const etag = tag || page.etag;
      if (cache) {
        for (const key of this.cache.keys())
          if (key.split("?")[0] === url.split("?")[0]) this.cache.delete(key);
        if (etag && !page.nextPageToken) this.cache.set(url, { tag: etag, items });
      }
      return items;
    }
    async optional(calendar: string, id: string) {
      try {
        return await this.get(calendar, id);
      } catch (e) {
        if (e instanceof Failure && e.code === "not_found") return null;
        throw e;
      }
    }
    async get(calendar: string, id: string) {
      const { data, tag } = await this.call(path(calendar, id));
      const entry = data as Entry;
      if (entry?.id !== id) fail("not_connected");
      if (!entry.etag && tag) entry.etag = tag;
      return entry;
    }
  }
  function session(fields: Credential) {
    const key = fields.refresh_token || fail("auth_expired");
    let current = sessions.get(key);
    if (!current) {
      current = new Session(fields);
      sessions.set(key, current);
    }
    return current;
  }
  let generation = 0;
  function cancel() {
    generation++;
    login.cancel();
  }
  async function connect(fields: Credential) {
    cancel();
    const version = generation;
    const { client_id, client_secret, refresh_token } = fields;
    if (!client_id || !client_secret) fail("invalid_request");
    async function finish(refresh_token: string, t?: Tokens, signal?: AbortSignal) {
      const credential = { client_id: client_id!, client_secret: client_secret!, refresh_token };
      const api = new Session(credential);
      if (t) api.save(t);
      else if (!(await api.renew())) return null;
      const result = await api.calendars(signal);
      signal?.throwIfAborted();
      if (version !== generation) fail("timeout");
      sessions.set(refresh_token, api);
      return { ...result, credential };
    }
    if (refresh_token) {
      const saved = await finish(refresh_token);
      if (saved) return saved;
      if (version !== generation) fail("timeout");
    }
    return login.login(
      {
        name: "Google Calendar",
        authorize: (base || "https://accounts.google.com") + "/o/oauth2/v2/auth",
        token,
        client_id,
        client_secret,
        scopes,
        extra: { access_type: "offline", prompt: "consent" }
      },
      async (t, signal) => {
        if (!t.refresh_token) fail("auth_expired");
        return (await finish(t.refresh_token, t, signal)) ?? fail("auth_expired");
      }
    );
  }
  return {
    connect,
    session,
    cancel,
    clear(key?: string) {
      if (key) sessions.delete(key);
      else {
        cancel();
        sessions.clear();
      }
    }
  };
}
export type Api = ReturnType<ReturnType<typeof google>["session"]>;
