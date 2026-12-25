import { once } from "node:events";
import { createServer } from "node:http";
import type { Screen } from "..";
import type { Entry } from "../calendar/api";

type Stored = Entry & { etag?: string; recurrence?: string[] };
// テストで使う、Google カレンダーのまね。予定は events に、書き込みは writes に残る。くり返しは、回ごとに並べておく
export async function fakeGoogle(me: string, rows: Entry[]) {
  const events = new Map<string, Stored>(rows.map((e) => [e.id, { etag: '"1"', ...e }])),
    writes: { method: string; id: string; updates: string | null; body: Stored }[] = [];
  const time = (t: Entry["start"]) => Date.parse(t?.dateTime ?? t?.date + "T00:00:00");
  const server = createServer((req, res) => {
    let text = "";
    req.on("data", (d) => (text += String(d)));
    req.on("end", () => {
      const url = new URL(req.url!, "http://x"),
        p = url.searchParams;
      const send = (data: unknown, status = 200) => {
        res.statusCode = status;
        res.end(status === 204 ? undefined : JSON.stringify(data));
      };
      if (url.pathname === "/token")
        return send({
          access_token: "a",
          refresh_token: "r",
          expires_in: 3600,
          scope: ["calendar.events", "calendar.calendarlist.readonly"]
            .map((s) => "https://www.googleapis.com/auth/" + s)
            .join(" ")
        });
      if (url.pathname.endsWith("/calendarList"))
        return send({ items: [{ id: me, primary: true, summary: "個人", accessRole: "owner" }] });
      const body = (text ? JSON.parse(text) : {}) as Stored;
      const method = req.method ?? "GET";
      if (url.pathname.endsWith("/events") && method === "GET") {
        const from = Date.parse(p.get("timeMin") ?? "") || 0,
          to = Date.parse(p.get("timeMax") ?? "") || Infinity,
          q = p.get("q")?.toLowerCase();
        return send({
          items: [...events.values()]
            .filter(
              (e) => !e.recurrence && e.status !== "cancelled" && time(e.start) < to && time(e.end) > from
            )
            .filter(
              (e) => !q || JSON.stringify([e.summary, e.location, e.attendees]).toLowerCase().includes(q)
            )
            .sort((a, b) => time(a.start) - time(b.start))
        });
      }
      const id = method === "POST" ? body.id : decodeURIComponent(url.pathname.split("/").at(-1)!);
      const old = events.get(id);
      if (method !== "GET") {
        if (method === "POST" ? old : !old || old.status === "cancelled")
          return send({}, method === "POST" ? 409 : 410);
        const tag = req.headers["if-match"];
        if (tag && tag !== old?.etag) return send({}, 412);
        writes.push({ method, id, updates: p.get("sendUpdates"), body });
        if (method === "POST")
          events.set(id, {
            ...body,
            etag: '"1"',
            organizer: { email: me, self: true },
            hangoutLink: "conferenceData" in body ? "https://meet.google.com/x" : undefined
          });
        else events.set(id, { ...old!, ...body, etag: `"${writes.length + 1}"` });
        if (method === "DELETE") {
          events.get(id)!.status = "cancelled";
          return send(null, 204);
        }
      }
      const found = events.get(id);
      return found ? send(found) : send({}, 404);
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  // 許可のページは、開いたらすぐ許す
  const screen: Screen = {
    language: () => "ja",
    open: (raw) => {
      const p = new URL(raw).searchParams;
      void fetch(p.get("redirect_uri") + "?code=c&state=" + p.get("state")).catch(() => {});
    }
  };
  return { url: "http://127.0.0.1:" + address.port, screen, events, writes, close: () => server.close() };
}
