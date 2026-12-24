import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { calendar } from "../../app/main/connectors/calendar";
import type { Entry } from "../../app/main/connectors/calendar/api";
import { fakeOutside } from "../../app/main/connectors/testing/fake";
import { createBackend } from "../../app/main/ops/entry";

// つなぐところから、Google に返事が届くまでを、まねの Google と通しで
it("つなぐ → 招待が並ぶ → 選ぶ → Google に返事が届く → 時間の変更で戻る", async () => {
  const me = "me@example.test",
    H = 3600000;
  let now = new Date(2026, 6, 6, 9).getTime();
  const at = (h: number) => ({ dateTime: new Date(2026, 6, 9, h).toISOString() });
  const event: Entry = {
    id: "ev1",
    summary: "新メニューの打ち合わせ",
    description: "<p>議題 &amp; 資料</p><ul><li>写真</li></ul>",
    hangoutLink: "https://meet.google.com/x",
    htmlLink: "https://www.google.com/calendar/event?eid=1",
    sequence: 0,
    organizer: { email: "host@example.test", displayName: "佐藤 美咲" },
    attendees: [
      { email: "host@example.test", organizer: true, responseStatus: "accepted" },
      { email: me, self: true, responseStatus: "needsAction" },
      { email: "x@example.test", responseStatus: "needsAction" }
    ],
    start: at(14),
    end: at(15)
  };
  const other: Entry = { id: "ev2", summary: "歯医者", start: at(16), end: at(17) };
  const patches: unknown[] = [];
  const google = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += String(d)));
    req.on("end", () => {
      const path = new URL(req.url!, "http://x").pathname;
      const send = (data: unknown) => res.end(JSON.stringify(data));
      if (path === "/token")
        return send({
          access_token: "a",
          refresh_token: "r",
          expires_in: 3600,
          scope: "calendar.events calendar.calendarlist.readonly"
            .split(" ")
            .map((s) => "https://www.googleapis.com/auth/" + s)
            .join(" ")
        });
      if (path.endsWith("/calendarList"))
        return send({ items: [{ id: me, primary: true, summary: "個人", accessRole: "owner" }] });
      if (path.endsWith("/events")) return send({ items: [event, other] });
      if (req.method === "PATCH") {
        const data = JSON.parse(body) as { attendees: [Entry["attendees"] & object] };
        patches.push(data);
        Object.assign(event.attendees![1]!, data.attendees[0]);
      }
      return send(event);
    });
  }).listen(0, "127.0.0.1");
  await once(google, "listening");
  const address = google.address();
  if (!address || typeof address === "string") throw Error();
  const outside = fakeOutside();
  outside.connectors.google_calendar = calendar(
    {
      language: () => "ja",
      open: (raw) => {
        const p = new URL(raw).searchParams;
        void fetch(p.get("redirect_uri") + "?code=c&state=" + p.get("state"));
      }
    },
    "http://127.0.0.1:" + address.port,
    () => now
  );
  const dir = mkdtempSync(join(tmpdir(), "octree-calendar-")),
    secrets = new Map<string, string>(),
    done = () => Promise.resolve();
  const b = createBackend({
    mode: "live",
    path: join(dir, "db"),
    clock: () => now,
    live: {
      outside,
      secrets: {
        put: (k, v) => secrets.set(k, v),
        get: (k) => secrets.get(k)!,
        remove: (k) => secrets.delete(k)
      },
      host: {
        listen: () => () => {},
        open: () => Promise.reject(Error()),
        prompt: done,
        answer: done,
        close: done,
        cancel: done,
        dispose: done,
        probe: () => Promise.reject(Error())
      },
      gateway: { url: "", issue: () => "key", revoke: () => {}, close: done },
      workspaces: {
        resolve: (p) => Promise.resolve(p),
        createCopy: () => Promise.resolve(null),
        removeCopy: () => Promise.resolve(false)
      }
    }
  });
  onTestFinished(async () => {
    await b.close();
    google.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function call<N extends OpName>(name: N, input: OpInput<N>) {
    const reply = await b.call(name, input);
    if (!reply.ok) throw Error(name + " " + reply.error.code);
    return reply.value as OpOutput<N>;
  }
  const { connector } = await call("connect", {
    service: "google_calendar",
    method: "browser_login",
    fields: { client_id: "client", client_secret: "secret_458937" }
  });
  expect(connector).toMatchObject({ account: me, feed: "invites", state: "connected" });
  const check = async (ms: number) => {
    now += ms;
    await call("check_connector", { connector_id: connector.id });
    const item = (await call("get_overview", {})).items.find((x) => x.source === "google_calendar");
    return call("get_item", { item_id: item!.id });
  };
  const d = await check(0);
  expect(d).toMatchObject({
    item: { state: "needs_decision", sender: "佐藤 美咲", title: "新メニューの打ち合わせ" },
    event: { guests: 1, place: "Google Meet", day: [{ title: "歯医者", overlaps: false }] }
  });
  expect(d.messages.at(-1)!.body).toBe("Google Meet\n議題 & 資料\n・写真");
  expect(d.proposal!.options.map((o) => o.label)).toEqual(["Attend", "Decline", "Maybe"]);
  await call("decide", { item_id: d.item.id, option_id: d.proposal!.options[0]!.id, draft_body: null });
  expect(patches).toEqual([]);
  now += 11000;
  b.tick();
  await expect
    .poll(() => patches)
    .toEqual([
      { attendeesOmitted: true, attendees: [{ email: me, responseStatus: "accepted", comment: "" }] }
    ]);
  expect((await check(6 * 60000)).item.state).toBe("done");
  Object.assign(event, { start: at(16), end: at(17), sequence: 1 });
  const moved = await check(6 * 60000);
  expect(moved).toMatchObject({
    item: { id: d.item.id, state: "needs_decision", ai_line: "The time changed" },
    event: {
      before: { start: Date.parse(at(14).dateTime), end: Date.parse(at(14).dateTime) + H },
      day: [{ title: "歯医者", overlaps: true }]
    }
  });
  expect(JSON.stringify(b.db.prepare("SELECT * FROM sync_state").all())).not.toMatch(
    /secret_458937|歯医者|@/
  );
});
