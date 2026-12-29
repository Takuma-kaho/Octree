import { createServer } from "node:http";
import { afterEach, expect, it } from "vitest";
import { slack } from "../../app/main/connectors/slack";
import type { Outgoing } from "../../app/main/connectors/types";
const server = createServer();
afterEach(() => {
  server.closeAllConnections();
  server.close();
  server.removeAllListeners("request");
});
async function mock(reply: (method: string, q: URLSearchParams, data: string) => unknown) {
  server.on("request", (req, res) => {
    const u = new URL(req.url ?? "/", "http://localhost");
    let body = "";
    req
      .setEncoding("utf8")
      .on("data", (chunk: string) => {
        body += chunk;
      })
      .on("end", () => {
        if (u.pathname === "/limit/auth.test") {
          res.writeHead(429, { "Retry-After": "5" });
          res.end();
          return;
        }
        const data = reply(u.pathname.slice(1), new URLSearchParams(body), body);
        res.end(JSON.stringify(data));
      });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error();
  return "http://127.0.0.1:" + addr.port;
}
const a = { account: "team.slack.com", credential: { token: "xoxp-test", user: "U1" } };
const out: Outgoing = {
  kind: "send_reply",
  action: null,
  rsvp: null,
  key: "abc",
  thread: "C1:1",
  to: [],
  cc: [],
  meta: { channel: "C1", thread_ts: "1" },
  subject: null,
  body: "<!here> & <@U1> @channel",
  files: []
};
it("reads selected threads and DMs without search and skips foreign files", async () => {
  const dm = {
    ts: "3.1",
    user: "U2",
    text: "hello",
    files: [{ url_private: "https://files.slack.com.example.org/foo", size: 1 }]
  };
  const other = { ts: "4.1", user: "U2", text: "news" };
  const first = { ts: "1.1", user: "U2", text: "<@U1> <#C1|release> &amp; <https://test.org|go>。next" };
  const calls: string[] = [];
  const api = slack(
    await mock((method, q) => {
      calls.push(method + ":" + q.get("channel"));
      switch (method) {
        case "auth.test":
          return { ok: true, user_id: "U1", url: "https://team.slack.com/" };
        case "users.conversations":
          return {
            ok: true,
            channels: [
              { id: "C1", name: "release" },
              { id: "C2", name: "other" },
              { id: "D1", is_im: true, user: "U2" }
            ]
          };
        case "users.info":
          return { ok: true, user: { id: q.get("user"), name: q.get("user") === "U1" ? "me" : "you" } };
        case "search.messages":
          return { ok: false, error: "missing_scope" };
        case "conversations.history":
          return { ok: true, messages: q.get("channel") === "D1" ? [dm] : [first, other] };
        case "conversations.replies":
          if (q.get("ts") === other.ts) return { ok: true, messages: [other] };
          return { ok: true, messages: [first, { ts: "2", user: "U1", text: "ok" }] };
      }
    })
  );
  await expect(api.connect({ token: "xoxb-test" })).rejects.toMatchObject({ code: "auth_expired" });
  const account = await api.connect(a.credential);
  expect(account.scopes.map((s) => s.name)).toEqual(["DMs", "#release", "#other"]);
  const r = await api.fetch(account, {
    feed: "mentions",
    scopes: ["C1", "dm"],
    since: 0,
    cursor: null,
    open: ["C1:1.1"]
  });
  expect(r.closed).toEqual(["C1:1.1"]);
  expect(r.items.map((i) => i.id)).toEqual(["C1:1.1", "D1:dm"]);
  expect(r.items[0]?.title).toBe("@me #release & go (https://test.org)。");
  expect(r.items[1]?.reply?.to).toEqual([{ address: "U2", name: "you" }]);
  const every = await api.fetch(account, {
    feed: "mentions",
    scopes: ["C1"],
    since: 0,
    cursor: null,
    open: [],
    every: true
  });
  expect(every.items.filter((x) => x.aside).map((x) => x.id)).toEqual(["C1:4.1"]);
  expect(calls).not.toContain("conversations.history:C2");
  expect(calls.filter((x) => x.startsWith("users.info"))).toHaveLength(2);
});
it("escapes mentions and checks the sender and metadata before retry", async () => {
  let post = "";
  const api = slack(
    await mock((method, q, data) => {
      if (method === "chat.postMessage") {
        post = data;
        return { ok: true, ts: "2" };
      }
      if (q.get("include_all_metadata") === "true")
        return {
          ok: true,
          messages: [
            { user: "U1", ts: "2", metadata: { event_type: "octree_send", event_payload: { key: "abc" } } }
          ]
        };
      return { ok: false, error: "missing_scope" };
    })
  );
  expect(await api.send(a, out)).toBe("2");
  expect(JSON.parse(post)).toMatchObject({
    thread_ts: "1",
    text: "&lt;!here&gt; &amp; &lt;@U1&gt; @channel",
    link_names: false,
    metadata: { event_payload: { key: "abc" } }
  });
  expect(await api.lookup(a, out)).toBe("2");
  await expect(
    api.send(a, { ...out, files: [{ name: "f", mime: "text/plain", data: Buffer.from("test") }] })
  ).rejects.toMatchObject({ code: "send_failed" });
});

it("finds a delayed reply to an older thread after the previous poll", async () => {
  const c = { id: "C1", name: "general" };
  const api = slack(
    await mock((method, q) => {
      switch (method) {
        case "users.conversations":
          return { ok: true, channels: [c] };
        case "search.messages":
          return {
            ok: true,
            messages: {
              matches: q.get("query")?.includes("is:thread")
                ? [
                    {
                      channel: c,
                      ts: "500",
                      permalink: "https://team.slack.com/archives/C1/p500?thread_ts=1"
                    }
                  ]
                : []
            }
          };
        case "conversations.replies":
          return {
            ok: true,
            messages: [
              { user: "U1", ts: "1", text: "Question?" },
              { user: "U2", ts: "500", text: "yes" }
            ]
          };
        case "users.info":
          return { ok: true, user: { name: "user" } };
      }
    })
  );
  const r = await api.fetch(a, { feed: "mentions", cursor: "600000", since: 0, scopes: ["C1"], open: [] });
  expect(r.items[0]).toMatchObject({
    id: "C1:1",
    title: "Question?",
    reply: { meta: { channel: "C1", thread_ts: "1" } }
  });
});
it("honors Retry-After", async () => {
  const api = slack((await mock(() => ({ ok: false }))) + "/limit");
  const before = Date.now();
  const error: unknown = await api.connect(a.credential).catch((e: unknown) => e);
  expect(error).toMatchObject({ code: "rate_limited" });
  expect((error as { until: number }).until).toBeGreaterThanOrEqual(before + 5000);
});
it("reads only threads the user joined, and refetches no old files", async () => {
  const at = (hours: number) => String(1_700_000_000 - hours * 3600);
  const link = (ts: string) => "https://team.slack.com/archives/C1/p1?thread_ts=" + ts;
  const channel = { id: "C1", name: "release" };
  const read: string[] = [];
  let downloads = 0;
  const base = await mock((method, q) => {
    if (method === "photo") return ++downloads;
    if (method === "users.conversations") return { ok: true, channels: [channel] };
    if (method === "users.info") return { ok: true, user: { id: q.get("user"), name: "you" } };
    if (method === "search.messages") {
      const query = q.get("query") ?? "";
      const matches = query.startsWith("is:thread from:")
        ? [{ ts: at(50), channel, permalink: link(at(60)) }]
        : query.startsWith("is:thread")
          ? [
              { ts: at(1), channel, permalink: link(at(60)) },
              { ts: at(1), channel, permalink: link(at(70)) }
            ]
          : [];
      return { ok: true, messages: { matches } };
    }
    read.push(q.get("ts") ?? "");
    const files = [{ name: "a.png", mimetype: "image/png", size: 1, url_private: base + "/photo" }];
    return {
      ok: true,
      messages: [
        { ts: at(60), user: "U2", text: "first", files },
        { ts: at(50), user: "U1", text: "mine" },
        { ts: at(1), user: "U2", text: "new" }
      ]
    };
  });
  const request = { feed: "mentions", scopes: null, cursor: null, since: Number(at(3)) * 1000 } as const;
  const { items } = await slack(base).fetch(a, { ...request, open: [] });
  expect(items.map((x) => x.id)).toEqual(["C1:" + at(60)]);
  expect(read).toEqual([at(60)]);
  expect(downloads).toBe(1);
  await slack(base).fetch(a, { ...request, open: ["C1:" + at(60)] });
  expect(downloads).toBe(1);
});

it("本文で切れてから送り直しても、添付は2回共有しない", async () => {
  let shares = 0,
    lose = "chat.postMessage";
  const messages: object[] = [];
  const base = await mock((method) => {
    if (method === "files.getUploadURLExternal")
      return { ok: true, upload_url: base + "/put", file_id: "F1" };
    if (method === "files.completeUploadExternal") {
      shares++;
      messages.push({ user: "U1", ts: String(Date.now() / 1000), files: [{ name: "f" }] });
    }
    if (method === lose) return { ok: false, error: "internal_error" };
    if (method === "conversations.replies") return { ok: true, messages };
    return { ok: true, ts: "9" };
  });
  const api = slack(base);
  let state: "sharing" | "shared" | null = null;
  const send = () =>
    api.send(a, {
      ...out,
      since: Date.now(),
      files: [{ name: "f", mime: "text/plain", data: Buffer.from("x") }],
      shared: {
        state,
        claim: () => state === null && ((state = "sharing"), true),
        done: (ok) => (state = ok ? "shared" : null)
      }
    });
  await expect(send()).rejects.toThrow();
  expect([shares, state]).toEqual([1, "shared"]);
  lose = "";
  expect(await send()).toBe("9");
  expect(shares).toBe(1);
  // 共有の返事だけが届かなかったとき。会話に出ていれば、共有ずみとして進む
  state = "sharing";
  expect(await send()).toBe("9");
  expect([shares, state]).toEqual([1, "shared"]);
  // 出ていなければ、共有し直す
  messages.length = 0;
  state = "sharing";
  expect(await send()).toBe("9");
  expect(shares).toBe(2);
});
