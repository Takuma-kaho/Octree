import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it, onTestFinished } from "vitest";
import { calendar } from "../../app/main/connectors/calendar";
import type { Entry, Guest } from "../../app/main/connectors/calendar/api";
import {
  RateLimited,
  type EventPlan,
  type EventRequest,
  type Outgoing
} from "../../app/main/connectors/types";

const account = "me@example.test",
  keys = { client_id: "client", client_secret: "confidential" };
const scopes = ["calendar.events", "calendar.calendarlist.readonly"]
  .map((x) => "https://www.googleapis.com/auth/" + x)
  .join(" ");
const at = (hour: number, day = 5) => new Date(2026, 0, day, hour).getTime();
const time = (hour: number, day = 5) => ({ dateTime: new Date(at(hour, day)).toISOString() });
function invite(id: string, hour = 10, day = 5, responseStatus = "needsAction"): Entry {
  return {
    id,
    summary: "Secret title",
    location: "Secret place",
    organizer: { email: "host@example.test" },
    attendees: [{ self: true, email: account, responseStatus }],
    start: time(hour, day),
    end: time(hour + 1, day)
  };
}
async function fixture() {
  const state = {
    now: at(8),
    rows: [] as Entry[],
    opened: [] as URL[],
    tokens: [] as URLSearchParams[],
    lists: [] as URL[],
    writes: [] as unknown[],
    writeStatus: 0,
    status: 0,
    reason: "",
    refreshError: "",
    scope: scopes,
    refresh: true,
    hits: 0,
    shared: false,
    unauthorized: 0
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    const send = (data: unknown, status = 200) => {
      res.statusCode = status;
      res.end(JSON.stringify(data));
    };
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (s: string) => {
      body += s;
    });
    req.on("end", () => {
      if (url.pathname === "/token") {
        const fields = new URLSearchParams(body);
        state.tokens.push(fields);
        const refresh = fields.has("refresh_token");
        if (refresh && state.refreshError)
          return send({ error: state.refreshError }, state.refreshError === "offline" ? 503 : 400);
        return send({
          scope: state.scope,
          expires_in: 3600,
          access_token: "access" + state.tokens.length,
          refresh_token: !refresh && state.refresh ? "refresh-key" : undefined
        });
      }
      if (state.unauthorized > 0) {
        state.unauthorized--;
        return send({}, 401);
      }
      if (state.status) return send({ error: { details: [{ reason: state.reason }] } }, state.status);
      if (req.headers.authorization !== "Bearer access" + state.tokens.length) return send({}, 401);
      if (url.pathname.endsWith("/calendarList"))
        return send({
          items: [
            {
              id: account,
              primary: true,
              summary: "Personal",
              summaryOverride: "My calendar",
              accessRole: "owner"
            },
            { id: "other", summary: "Other", accessRole: "reader" }
          ]
        });
      if (req.method !== "GET" && (req.method !== "PATCH" || req.headers["if-match"])) {
        const data = body ? (JSON.parse(body) as Entry) : undefined;
        const id = data?.id ?? url.pathname.split("/").at(-1);
        const current = state.rows.find((e) => e.id === id);
        state.writes.push({
          method: req.method,
          id,
          data,
          match: req.headers["if-match"],
          params: Object.fromEntries(url.searchParams)
        });
        if (state.writeStatus) return send({}, state.writeStatus);
        if (req.method === "POST" && data) {
          if (current) return send({}, 409);
          state.rows.push(data);
          return send(data);
        }
        if (!current) return send({}, 404);
        if (req.method === "DELETE") {
          state.rows.splice(state.rows.indexOf(current), 1);
          return send(null, 204);
        }
        return send(Object.assign(current, data));
      }
      if (url.pathname.endsWith("/events")) {
        state.lists.push(url);
        const tag =
          '"' +
          JSON.stringify(state.rows)
            .split("")
            .reduce((n, c) => (n * 31 + c.charCodeAt(0)) | 0, 0) +
          '"';
        if (req.headers["if-none-match"] === tag) {
          state.hits++;
          return send({}, 304);
        }
        res.setHeader("etag", tag);
        return send({ items: url.pathname.includes("/other/") && !state.shared ? [] : state.rows });
      }
      const e = state.rows.find((x) => url.pathname.endsWith("/events/" + x.id));
      if (!e) return send({}, 404);
      if (req.method === "PATCH") {
        const data = JSON.parse(body) as { attendees: Guest[] };
        state.writes.push({ data, updates: url.searchParams.get("sendUpdates") });
        Object.assign(e.attendees![0]!, data.attendees[0]);
      }
      send(e);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  const connector = calendar(
    {
      language: () => "en",
      open(raw) {
        const url = new URL(raw),
          p = url.searchParams;
        state.opened.push(url);
        void fetch(p.get("redirect_uri") + "?state=" + p.get("state") + "&code=code")
          .then((r) => r.text())
          .catch(() => {});
      }
    },
    "http://127.0.0.1:" + address.port,
    () => state.now
  );
  onTestFinished(() => {
    connector.cancel?.();
    server.close();
  });
  const a = await connector.connect(keys);
  let cursor: string | null = null;
  async function sync(open: string[] = [], from = cursor) {
    const result = await connector.fetch(a, {
      feed: "invites",
      scopes: [account],
      cursor: from,
      open,
      since: 0
    });
    cursor = result.cursor;
    return result;
  }
  const plan = (r: EventRequest, scopes: string[] | null = [account]) => connector.plan!(a, r, scopes);
  return { state, connector, a, sync, plan };
}

it("許可から返事、別の場所での返事、変更、中止までを重複なく取り込む", async () => {
  const { state: s, connector: c, a, sync } = await fixture();
  expect(a).toEqual({
    account,
    credential: { ...keys, refresh_token: "refresh-key" },
    scopes: [
      { id: account, name: "My calendar", selected: true },
      { id: "other", name: "Other", selected: false }
    ]
  });
  expect(Object.fromEntries(s.opened[0]!.searchParams)).toMatchObject({
    access_type: "offline",
    prompt: "consent",
    scope: scopes
  });
  s.rows = [invite("a"), invite("b"), invite("c", 14, 5, "accepted"), invite("d")];
  const first = await sync();
  expect(first.items.map((x) => x.id)).toEqual(["a", "b", "d"]);
  expect(first.cursor).not.toMatch(/Secret|@|refresh-key|access1|confidential/);
  expect(first).toMatchObject({ wait: null, pace: 300000 });
  expect((await sync()).items).toEqual([]);
  expect(s.hits).toBe(1);
  const out: Outgoing = {
    key: "k",
    kind: "comment",
    action: null,
    rsvp: "accepted",
    thread: "a",
    body: "Yes",
    subject: null,
    to: [],
    cc: [],
    files: [],
    meta: first.items[0]!.reply!.meta
  };
  expect(await c.lookup(a, out)).toBeNull();
  expect(await c.send(a, out)).toBe("a");
  expect(await c.lookup(a, out)).toBe("a");
  expect(s.writes).toEqual([
    {
      updates: "all",
      data: {
        attendeesOmitted: true,
        attendees: [{ email: account, responseStatus: "accepted", comment: "Yes" }]
      }
    }
  ]);
  await c.send(a, { ...out, kind: "send_reply", rsvp: null, body: "Thanks" });
  expect(await c.lookup(a, { ...out, body: "Thanks" })).toBe("a");
  await expect(c.send(a, { ...out, kind: "merge" })).rejects.toMatchObject({ code: "invalid_request" });
  s.rows[1] = invite("b", 10, 5, "tentative");
  s.rows.pop();
  expect(await sync(["b", "d"])).toMatchObject({ closed: ["b"], gone: ["d"], items: [] });
  s.rows[0] = invite("a", 11, 5, "accepted");
  s.rows[2]!.location = "Room";
  expect((await sync()).items).toMatchObject([
    { id: "a", event: { before: { start: at(10), end: at(11) } } },
    { id: "c", event: { before: null } }
  ]);
  s.rows = [
    { id: "a", status: "cancelled" },
    { ...invite("b"), attendees: [] }
  ];
  expect((await sync()).items.map((x) => x.event?.cancelled)).toEqual([true, true, true]);
  expect((await sync()).items).toEqual([]);
});
it("繰り返しをまとめ、違う回、重なり、空き時間、日程だけの更新を区別する", async () => {
  const { state: s, sync, connector: c, a } = await fixture();
  s.rows = [
    ...[5, 6, 7].map((d) => ({ ...invite("i" + d, d === 7 ? 13 : 10, d), recurringEventId: "parent" })),
    { id: "all", start: { date: "2026-01-05" }, end: { date: "2026-01-06" } },
    { id: "busy", summary: "Work", start: time(9), end: time(11) },
    { id: "skip", transparency: "transparent", start: time(10), end: time(12) },
    invite("no", 11, 5, "declined")
  ];
  const result = await sync([], "broken");
  expect(result.items).toMatchObject([
    {
      id: "parent",
      reply: { meta: { event: "parent" } },
      event: {
        start: at(10),
        repeats: true,
        day: [
          { title: "My calendar", overlaps: false },
          { title: "Work", overlaps: true }
        ]
      }
    },
    { id: "i7", event: { repeats: false } }
  ]);
  expect(result.items[0]!.event!.free).toHaveLength(4);
  expect(result.items[0]!.event!.free[0]).toEqual({ start: at(11), end: at(12) });
  s.rows.push({ id: "extra", start: time(13), end: time(14) });
  expect(await sync(["parent"])).toMatchObject({ items: [], events: [{ id: "parent" }] });
  expect((await c.read(a, "i5")).messages[0]!.body).toMatch(
    /10:00.*\nSecret place[\s\S]*Work[\s\S]*Available times: 2026-01-05 11:00/
  );
  // 1日を読むと、決まった数の枠ではなく、その日の空きが全部分かる
  expect((await c.read(a, "day:2026-01-05")).messages[0]!.body).toMatch(
    /^2026-01-05 Monday \(now 2026-01-05 08:00 Monday\)[\s\S]*Work[\s\S]*Free between 9:00 and 18:00: 2026-01-05 11:00 – 2026-01-05 13:00, 2026-01-05 14:00 – 2026-01-05 18:00$/
  );
  await c.search(a, "Work", 1);
  expect(s.lists.at(-1)!.searchParams.get("q")).toBe("Work");
});
it("50件の続きを取り込み、始まった招待は閉じる", async () => {
  const { state: s, sync } = await fixture();
  s.rows = Array.from({ length: 51 }, (_, i) => invite("e" + i));
  expect(await sync()).toMatchObject({ more: true });
  expect((await sync()).items.map((x) => x.id)).toEqual(["e50"]);
  s.now = at(10);
  expect(await sync(["e0"])).toMatchObject({ gone: ["e0"], items: [], cursor: "[]" });
});
it("401と期限前に更新し、許可のやり直しはinvalid_grantだけに限る", async () => {
  const { connector: c, a, state: s } = await fixture();
  s.unauthorized = 1;
  await c.scopes(a);
  expect(s.tokens[1]!.get("refresh_token")).toBe("refresh-key");
  s.now += 59 * 60000;
  await c.scopes(a);
  expect(s.tokens).toHaveLength(3);
  s.unauthorized = 2;
  await expect(c.scopes(a)).rejects.toMatchObject({ code: "auth_expired" });
  expect(s.tokens).toHaveLength(4);
  s.refreshError = "offline";
  await expect(c.connect(a.credential)).rejects.toMatchObject({ code: "not_connected" });
  expect(s.opened).toHaveLength(1);
  s.refreshError = "invalid_grant";
  await c.connect(a.credential);
  expect(s.opened).toHaveLength(2);
  s.refresh = false;
  await expect(c.connect(keys)).rejects.toMatchObject({ code: "auth_expired" });
  s.refresh = true;
  s.scope = "missing";
  await expect(c.connect(keys)).rejects.toMatchObject({ code: "auth_expired" });
  s.status = 403;
  for (const reason of ["accessNotConfigured", "SERVICE_DISABLED"]) {
    s.reason = reason;
    await expect(c.scopes(a)).rejects.toMatchObject({
      code: "not_allowed",
      message: "Turn on the Google Calendar API, then try again."
    });
  }
  for (const status of [403, 429])
    for (const reason of ["rateLimitExceeded", "userRateLimitExceeded"]) {
      s.status = status;
      s.reason = reason;
      await expect(c.scopes(a)).rejects.toBeInstanceOf(RateLimited);
    }
});
it("夏時間が始まる日の検索は現地の0時から翌日の0時まで", async () => {
  const old = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const { state: s, connector: c, a } = await fixture();
    await c.search(a, "2026-03-08", 10);
    expect(Object.fromEntries(s.lists[0]!.searchParams)).toMatchObject({
      timeMin: "2026-03-08T05:00:00.000Z",
      timeMax: "2026-03-09T04:00:00.000Z"
    });
  } finally {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  }
});
it("次の回に進んでも日時変更を知らせず、開始済みや本人が主催する予定は届けない", async () => {
  const { state: s, sync } = await fixture();
  s.rows = [
    ...[5, 6].map((d) => ({ ...invite("i" + d, 10, d, "accepted"), recurringEventId: "parent" })),
    invite("past", 7),
    { ...invite("own"), organizer: { self: true } },
    { ...invite("birthday"), eventType: "birthday" }
  ];
  expect(await sync(["past"])).toMatchObject({ items: [], gone: ["past"] });
  s.now = at(11);
  expect(await sync()).toMatchObject({ items: [] });
});

const later = (hour: number, days: number) => ({
  dateTime: new Date(2026, 0, 5 + days, hour).toISOString()
});
it("読む期間より先へ移ったら、中止ではなく変更として届ける", async () => {
  const f = await fixture();
  f.state.rows = [invite("far", 10, 6, "accepted")];
  const first = await f.sync([], null);
  Object.assign(f.state.rows[0]!, { start: later(10, 120), end: later(11, 120), sequence: 1 });
  const moved = await f.sync([], first.cursor);
  expect(moved.items).toMatchObject([
    { title: "Secret title", event: { cancelled: false, before: { start: at(10, 6), end: at(11, 6) } } }
  ]);
  expect((await f.sync([], moved.cursor)).items).toEqual([]);
});
it("中止は、Google に残っている題で知らせる", async () => {
  const f = await fixture();
  f.state.rows = [invite("off", 10, 6, "accepted")];
  const first = await f.sync([], null);
  f.state.rows[0]!.status = "cancelled";
  expect((await f.sync([], first.cursor)).items).toMatchObject([
    { title: "Secret title", reply: null, event: { cancelled: true, start: at(10, 6) } }
  ]);
});
it("元の時間に戻っても、新しい1通として届ける", async () => {
  const f = await fixture();
  f.state.rows = [invite("back", 10, 6)];
  const first = await f.sync([], null);
  Object.assign(f.state.rows[0]!, { start: time(14, 6), end: time(15, 6), sequence: 1 });
  const second = await f.sync([], first.cursor);
  Object.assign(f.state.rows[0]!, { start: time(10, 6), end: time(11, 6), sequence: 2 });
  const third = await f.sync([], second.cursor);
  const ids = [first, second, third].map((x) => x.items[0]!.messages[0]!.id);
  expect(new Set(ids).size).toBe(3);
});
it("本人が断ったものは、変わっても消えても知らせない", async () => {
  const f = await fixture();
  f.state.rows = [invite("no", 10, 6, "declined"), invite("left", 12, 6, "accepted")];
  const first = await f.sync([], null);
  f.state.rows[0]!.location = "New place";
  f.state.rows[1]!.status = "cancelled";
  f.state.rows[1]!.attendees![0]!.responseStatus = "declined";
  const second = await f.sync([], first.cursor);
  expect(second.items).toEqual([]);
  f.state.rows = [];
  expect((await f.sync([], second.cursor)).items).toEqual([]);
});
it("同じ予定がほかのカレンダーにあっても、自分とは重ならない。読めない予定は飛ばす", async () => {
  const f = await fixture();
  f.state.shared = true;
  f.state.rows = [invite("same", 10, 6), { ...invite("bad id!", 12, 6) }];
  const { items } = await f.connector.fetch(f.a, {
    feed: "invites",
    scopes: null,
    cursor: null,
    open: [],
    since: 0
  });
  expect(items.map((x) => x.id)).toEqual(["same"]);
  expect(items[0]!.event!.day).toEqual([]);
});

function outgoing(change: EventPlan): Outgoing {
  return {
    key: "k",
    kind: "comment",
    action: null,
    rsvp: null,
    thread: null,
    body: "",
    subject: null,
    to: [],
    cc: [],
    files: [],
    meta: {},
    change
  };
}
const times = [10, 12, 14].map((h) => ({
  start: "2026-01-05T" + h + ":00",
  end: "2026-01-05T" + (h + 1) + ":00"
}));
const create: Extract<EventRequest, { action: "create" }> = {
  action: "create",
  title: "Meeting",
  notes: "Notes",
  guests: [],
  place: null,
  meet: false,
  times
};
const own = (): Entry => ({ ...invite("own"), organizer: { self: true }, etag: '"v1"' });
it("3案から選んだ予定だけを作る。再送時も同じIDとMeetを使う", async () => {
  const { state: s, plan, connector: c, a } = await fixture();
  const guests = [account, "A@example.test", "a@example.test"].map((address) => ({ name: "A", address }));
  const plans = await plan({ ...create, guests, meet: true });
  expect(plans.map((p) => p.info.start)).toEqual([at(10), at(12), at(14)]);
  expect(s.writes).toEqual([]);
  const out = outgoing(plans[1]!),
    id = plans[1]!.target.event!;
  expect(id).toMatch(/^[a-f0-9]{32}$/);
  expect(out.change?.info).toMatchObject({ guests: 1, place: "Google Meet" });
  expect(await c.lookup(a, out)).toBeNull();
  await expect(c.send(a, { ...out, rsvp: "accepted" })).rejects.toMatchObject({ code: "invalid_request" });
  s.writeStatus = 503;
  await expect(c.send(a, out)).rejects.toMatchObject({ code: "not_connected" });
  s.writeStatus = 0;
  expect(await c.send(a, out)).toBe(id);
  expect(await c.send(a, out)).toBe(id);
  expect(s.rows).toHaveLength(1);
  expect(s.rows[0]).not.toHaveProperty("location");
  expect(s.writes[1]).toMatchObject({
    method: "POST",
    params: { sendUpdates: "all", conferenceDataVersion: "1" },
    data: {
      id,
      summary: create.title,
      description: create.notes,
      start: { ...time(12), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      attendees: [{ email: "a@example.test", displayName: "A" }],
      conferenceData: { createRequest: { requestId: id, conferenceSolutionKey: { type: "hangoutsMeet" } } }
    }
  });
  s.rows[0]!.status = "cancelled";
  expect(await c.lookup(a, out)).toBe(id);
  s.now = at(13);
  await expect(c.send(a, out)).rejects.toMatchObject({ code: "duplicate" });
});
it("招待なしの終日は最後の日の翌日まで。今日の終日も作れる", async () => {
  const { state: s, plan, connector: c, a } = await fixture();
  expect(await plan({ ...create, times: [{ start: "2026-01-05", end: "2026-01-05" }] })).toHaveLength(1);
  const [p] = await plan({ ...create, times: [{ start: "2026-01-06", end: "2026-01-07" }] });
  await c.send(a, outgoing(p!));
  expect(s.rows[0]).toMatchObject({
    attendees: [],
    start: { date: "2026-01-06" },
    end: { date: "2026-01-08" }
  });
});
it("重なる時間は本人指定だけ許し、別案のヒントには空き時間だけを出す", async () => {
  const { state: s, plan } = await fixture();
  s.rows = [invite("busy")];
  await expect(plan(create)).rejects.toThrow(/^Available times: 2026-01-05 09:00(?!.*Secret)/);
  expect((await plan({ ...create, times: times.slice(0, 1) }))[0]!.info.day[0]?.overlaps).toBe(true);
  expect(await plan(create, [])).toHaveLength(3);
});
it("本人以外が主催、過去、不正な日付や招待先、同じ案は断る", async () => {
  const { state: s, plan } = await fixture();
  s.rows = [invite("other")];
  await expect(plan({ action: "delete", id: "other" })).rejects.toMatchObject({ code: "not_allowed" });
  await expect(plan({ ...create, times: [{ start: "2026-01-04", end: "2026-01-05" }] })).rejects.toThrow(
    /2026-01-05 08:00 Monday/
  );
  for (const r of [
    { times: [times[0]!, times[0]!] },
    ...["2026-02-30", "2026-01-06T24:00", "2026-01-06T09:00"].map((start) => ({
      times: [{ start, end: "2026-01-08" }]
    })),
    { times: [{ start: "2026-01-06", end: "2026-02-06" }] },
    { title: "x\n" },
    { place: "\u2069" },
    ...["bad", "a@b", "a,b@c.d", "a@b.c\u202e", "a b@c.d"].map((address) => ({
      guests: [{ name: "A", address }]
    }))
  ])
    await expect(plan({ ...create, ...r })).rejects.toMatchObject({ code: "invalid_request" });
});
it("移動は直前の版を使い、出欠だけの変更は許し、予定の変更や競合は断る", async () => {
  const { state: s, plan, connector: c, a } = await fixture();
  const e = own();
  e.attendees!.push(
    { email: "guest@example.test", displayName: "Guest" },
    { resource: true, email: "room@example.test" }
  );
  s.rows = [e];
  expect((await c.read(a, e.id)).messages[0]!.body).toContain("Guest <guest@example.test>");
  const [p] = await plan({ action: "move", id: e.id, times: times.slice(1) });
  expect(p).toMatchObject({
    guests: [{ name: "Guest", address: "guest@example.test" }],
    info: { start: at(12), before: { start: at(10), end: at(11) }, day: [] }
  });
  const out = outgoing(p!);
  expect(await c.lookup(a, out)).toBeNull();
  e.location = "Changed";
  await expect(c.send(a, out)).rejects.toMatchObject({ code: "duplicate" });
  expect(s.writes).toHaveLength(0);
  e.location = "Secret place";
  e.attendees![1]!.responseStatus = "accepted";
  e.etag = '"v2"';
  s.writeStatus = 412;
  await expect(c.send(a, out)).rejects.toMatchObject({ code: "duplicate" });
  s.writeStatus = 0;
  s.now = at(13);
  await expect(c.send(a, out)).rejects.toMatchObject({ code: "duplicate" });
  s.now = at(8);
  await c.send(a, out);
  expect(s.writes[1]).toMatchObject({
    method: "PATCH",
    match: e.etag,
    params: { sendUpdates: "all" },
    data: { start: { ...time(12), date: null }, end: { ...time(13), date: null } }
  });
  expect(await c.lookup(a, out)).toBe(e.id);
});
it.each(["この回", "最初から", "途中から", "終日"])(
  "繰り返しを消し、結果を確かめ直す（%s）",
  async (mode) => {
    const { state: s, plan, connector: c, a } = await fixture();
    const parent: Entry = {
      ...own(),
      id: "series",
      etag: '"parent"',
      recurrence: [
        "RRULE:FREQ=DAILY;COUNT=8",
        "RDATE;VALUE=DATE:20260101,20260109",
        "EXDATE;VALUE=DATE:20260103"
      ]
    };
    const e: Entry = {
      ...own(),
      recurringEventId: parent.id,
      originalStartTime: mode === "最初から" ? parent.start : time(10, 7)
    };
    if (mode === "終日") {
      parent.start = { date: "2026-01-05" };
      e.start = e.originalStartTime = { date: "2026-01-07" };
      e.end = { date: "2026-01-08" };
    }
    s.rows = [parent, e];
    const choices = await plan({ action: "delete", id: e.id });
    expect(choices.map((p) => p.action)).toEqual(["delete", "delete_following"]);
    const out = outgoing(choices[mode === "この回" ? 0 : 1]!);
    expect(await c.lookup(a, out)).toBeNull();
    await c.send(a, out);
    if (mode === "この回" || mode === "最初から") {
      const removed = mode === "この回" ? e : parent;
      expect(s.writes[0]).toMatchObject({
        method: "DELETE",
        id: removed.id,
        match: removed.etag,
        params: { sendUpdates: "all" }
      });
    } else {
      const until =
        mode === "終日"
          ? "20260106"
          : new Date(at(10, 7) - 1000).toISOString().replace(/[-:]/g, "").replace(".000", "");
      expect(s.writes[0]).toMatchObject({
        method: "PATCH",
        id: parent.id,
        match: parent.etag,
        data: {
          recurrence: [
            "RRULE:FREQ=DAILY;UNTIL=" + until,
            "RDATE;VALUE=DATE:20260101",
            "EXDATE;VALUE=DATE:20260103"
          ]
        }
      });
    }
    // Google は、決まりの項目の順を入れ替えて返すことがある
    parent.recurrence = parent.recurrence!.map((r) =>
      r.replace(/^RRULE:(FREQ=\w+);(UNTIL=\w+)$/, "RRULE:$2;$1")
    );
    expect(await c.lookup(a, out)).toBe(e.id);
  }
);
it("移動で終日と時刻を切り替え、消えた予定には書かない", async () => {
  const { state: s, plan, connector: c, a } = await fixture();
  const e = own();
  s.rows = [e];
  const move = (times: { start: string; end: string }[]) =>
    plan({ action: "move", id: e.id, times }).then((p) => outgoing(p[0]!));
  await expect(move(times.slice(0, 1))).rejects.toMatchObject({ code: "invalid_request" });
  const all = await move([{ start: "2026-01-06", end: "2026-01-06" }]);
  await c.send(a, all);
  expect(e.start).toMatchObject({ date: "2026-01-06", dateTime: null });
  expect(await c.lookup(a, all)).toBe(e.id);
  const timed = await move(times.slice(1, 2));
  await c.send(a, timed);
  expect(e.start).toMatchObject({ ...time(12), date: null });
  s.rows = [];
  await expect(c.send(a, timed)).rejects.toMatchObject({ code: "duplicate" });
  expect(s.writes).toHaveLength(2);
});
