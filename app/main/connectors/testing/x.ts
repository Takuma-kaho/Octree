import { once } from "node:events";
import { createServer } from "node:http";
import type { Post, User } from "../x/api";

interface Fault {
  status: number;
  reset?: number;
  drop?: boolean;
  type?: string;
}
export async function fakeX(clock = Date.now) {
  const viewer = { id: "1", username: "me", name: "Me" };
  const users = new Map<string, User>([[viewer.id, viewer]]);
  const mentions: Post[] = [],
    own: Post[] = [],
    posts = new Map<string, Post>();
  const requests: { method: string; path: string; query: URLSearchParams }[] = [];
  const writes: { text: string; reply: { in_reply_to_tweet_id: string } }[] = [];
  const faults = new Map<string, Fault[]>();
  const refresh = new Set<string>(),
    access = new Set<string>();
  const options = { pageSize: 100, offline: true, errors: false };
  let serial = 0;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += String(chunk)));
    req.on("end", () => {
      const { pathname: path, searchParams: query } = new URL(req.url!, "http://127.0.0.1");
      const method = req.method!;
      requests.push({ method, path, query });
      const send = (data: unknown, status = 200) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
      };
      const fault = faults.get(method + " " + path)?.shift();
      if (fault && !fault.drop) {
        if (fault.reset) res.setHeader("x-rate-limit-reset", fault.reset);
        return send({ type: fault.type }, fault.status);
      }
      if (path === "/2/oauth2/token" && method === "POST") {
        const form = new URLSearchParams(raw);
        const valid =
          form.get("grant_type") === "refresh_token"
            ? refresh.delete(form.get("refresh_token") ?? "")
            : form.get("grant_type") === "authorization_code" &&
              form.has("code_verifier") &&
              form.has("code") &&
              form.has("redirect_uri");
        if (!valid || !form.get("client_id") || form.has("client_secret"))
          return send({ error: "invalid_grant" }, 400);
        const access_token = "access" + ++serial,
          refresh_token = "refresh" + serial;
        access.add(access_token);
        refresh.add(refresh_token);
        return send({
          access_token,
          refresh_token: options.offline ? refresh_token : undefined,
          expires_in: 7200
        });
      }
      if (!access.has(req.headers.authorization?.replace(/^Bearer /, "") ?? "")) return send({}, 401);
      if (path === "/2/users/me") return send({ data: viewer });
      const ids = query.get("ids")?.split(",") ?? [];
      if (path === "/2/users") return send({ data: ids.map((id) => users.get(id)).filter(Boolean) });
      const find = (id: string) =>
        posts.get(id) ?? mentions.find((p) => p.id === id) ?? own.find((p) => p.id === id);
      if (path === "/2/tweets" && method === "GET") return send({ data: ids.map(find).filter(Boolean) });
      if (path === "/2/tweets" && method === "POST") {
        const write = JSON.parse(raw) as (typeof writes)[number];
        const target = write.reply?.in_reply_to_tweet_id;
        if (!target || !write.text) return send({}, 400);
        writes.push(write);
        const original = find(target);
        const id = String(8000000000000000000n + BigInt(writes.length));
        own.push({
          id,
          author_id: viewer.id,
          text: write.text,
          conversation_id: original?.conversation_id ?? target,
          created_at: new Date(clock()).toISOString(),
          in_reply_to_user_id: original?.author_id,
          referenced_tweets: [{ type: "replied_to", id: target }]
        });
        if (fault?.drop) return res.destroy();
        return send({ data: { id, text: write.text } }, 201);
      }
      if (path !== "/2/users/1/mentions" && path !== "/2/users/1/tweets") return send({}, 404);
      const since = query.get("since_id"),
        start = query.get("start_time");
      const rows = (path.endsWith("/mentions") ? mentions : own)
        .filter(
          (p) =>
            (!since || BigInt(p.id) > BigInt(since)) &&
            (!start || Date.parse(p.created_at) >= Date.parse(start)) &&
            !(query.get("exclude") === "retweets" && p.referenced_tweets?.some((r) => r.type === "retweeted"))
        )
        .sort((a, b) => (BigInt(a.id) > BigInt(b.id) ? -1 : 1));
      const offset = Number(query.get("pagination_token")),
        end = offset + Math.min(options.pageSize, Number(query.get("max_results")));
      const data = rows.slice(offset, end);
      return send({
        data: data.length ? data : undefined,
        // 読めたものと一緒に、読めなかったものの知らせが付くことがある
        errors: options.errors
          ? [{ type: "https://api.x.com/2/problems/operational-disconnect" }]
          : undefined,
        meta: { result_count: data.length, next_token: end < rows.length ? String(end) : undefined }
      });
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("listen");
  return {
    url: "http://127.0.0.1:" + address.port,
    viewer,
    users,
    mentions,
    own,
    posts,
    requests,
    writes,
    faults,
    refresh,
    access,
    options,
    close() {
      server.close();
      server.closeAllConnections();
    }
  };
}
