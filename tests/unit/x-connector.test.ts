import { afterEach, beforeEach, expect, it } from "vitest";
import { X_CALLBACK_URL } from "@shared/model/connect";
import { fakeX } from "../../app/main/connectors/testing/x";
import type { Account, Credential, FetchRequest, Outgoing } from "../../app/main/connectors/types";
import { x } from "../../app/main/connectors/x";
import type { Post } from "../../app/main/connectors/x/api";

const start = Date.UTC(2026, 11, 25);
const fields = { client_id: "client" };
const author = { id: "2", name: "Other", username: "other" };
const token = "/2/oauth2/token",
  mentions = "/2/users/1/mentions",
  mine = "/2/users/1/tweets";
let server: Awaited<ReturnType<typeof fakeX>>, api: ReturnType<typeof x>, account: Account, now: number;
let opened: URL[], saved: Credential[];
const screen = {
  language: () => "ja" as const,
  open(url: string) {
    const page = new URL(url);
    opened.push(page);
    const callback = new URL(X_CALLBACK_URL);
    callback.searchParams.set("state", page.searchParams.get("state")!);
    callback.searchParams.set("code", "test");
    void fetch(callback).then((r) => r.text());
  }
};
beforeEach(async () => {
  opened = [];
  saved = [];
  now = start;
  server = await fakeX(() => now);
  server.users.set(author.id, author);
  api = x(screen, server.url, () => now);
  const connected = await api.connect(fields);
  account = {
    ...connected,
    save(next, previous) {
      if (previous !== (saved.at(-1) ?? connected.credential)) throw new Error("generation");
      saved.push(next);
    }
  };
});
afterEach(() => {
  server.close();
});
const calls = (path: string) => server.requests.filter((r) => r.path === path);
function sync(options: Partial<FetchRequest> = {}) {
  return api.fetch(account, {
    feed: "assigned",
    open: [],
    cursor: null,
    since: start,
    scopes: null,
    ...options
  });
}
function out(options: Partial<Outgoing> = {}): Outgoing {
  return {
    kind: "send_reply",
    thread: "7:2",
    meta: { post: "10" },
    to: [],
    cc: [],
    body: "返事",
    subject: null,
    key: "test",
    files: [],
    action: null,
    rsvp: null,
    ...options
  };
}
function post(id: string, options: Partial<Post> = {}): Post {
  return {
    id,
    conversation_id: "7",
    author_id: "2",
    created_at: new Date(start).toISOString(),
    text: "@me 本文",
    ...options
  };
}
const reply = (id: string) => ({ referenced_tweets: [{ type: "replied_to", id }] });

it("固定の戻り先とPKCE、更新を含む許可でつなぎ、更新できなければブラウザに戻る", async () => {
  const page = opened[0]!,
    q = page.searchParams;
  expect(page.origin + page.pathname).toBe("https://x.com/i/oauth2/authorize");
  expect(q.get("redirect_uri")).toBe(X_CALLBACK_URL);
  expect(q.get("scope")).toBe("tweet.read tweet.write users.read offline.access");
  expect(q.get("code_challenge_method")).toBe("S256");
  expect(
    q.has("state") &&
      q.has("code_challenge") &&
      q.get("client_id") === fields.client_id &&
      !q.has("client_secret")
  ).toBe(true);
  expect(account.account === "@me" && account.credential.username === "me").toBe(true);
  expect(Object.keys(account.credential).sort()).toEqual(["client_id", "refresh_token", "user", "username"]);
  await api.connect(account.credential);
  expect(opened.length).toBe(1);
  await api.connect(account.credential);
  expect(opened.length).toBe(2);
  server.options.offline = false;
  await expect(api.connect(fields)).rejects.toMatchObject({ code: "auth_expired" });
  expect(() => x(screen, "http://127.0.0.1:80/other")).toThrow();
});
it("取り込みと送信で一度だけ更新し、以前の世代から呼ばれても最新の鍵をしまう", async () => {
  now += 7200000;
  await Promise.all([sync(), api.send(account, out())]);
  expect(calls(token).length).toBe(2);
  expect(saved.length).toBe(1);
  server.access.clear();
  await Promise.all([sync(), api.send({ ...account, credential: { ...saved[0]! } }, out())]);
  expect(saved.length).toBe(2);
  expect(calls(token).length).toBe(3);
  expect(server.refresh.has(saved[1]!.refresh_token!)).toBe(true);
  await api.close!(account);
  account.credential = saved[1]!;
  await sync();
  expect(saved.length).toBe(3);
});
it("外でつなぎ直した鍵に切り替え、更新に失敗したら認証切れにする", async () => {
  const other = await x(screen, server.url).connect(fields);
  let changed = false;
  account = {
    ...other,
    save: (_, previous) => {
      changed = previous === other.credential;
    }
  };
  await sync();
  expect(changed).toBe(true);
  server.refresh.clear();
  now += 7200000;
  await expect(sync()).rejects.toMatchObject({ code: "auth_expired" });
});
it("効かない鍵の 403 は、更新してやり直す。だめなら認証切れ", async () => {
  const type = "https://api.twitter.com/2/problems/unsupported-authentication";
  server.faults.set("GET " + mentions, [{ status: 403, type }]);
  await sync();
  expect(saved.length).toBe(1);
  server.faults.set("GET " + mentions, [{ status: 403 }, { status: 403 }]);
  await expect(sync()).rejects.toMatchObject({ code: "auth_expired" });
  server.faults.set("POST /2/tweets", [{ status: 403, type }]);
  expect(await api.send(account, out())).toBe(server.own[0]?.id);
});
it("401は一度だけやり直す", async () => {
  server.faults.set("GET " + mentions, [{ status: 401 }, { status: 401 }]);
  await expect(sync()).rejects.toMatchObject({ code: "auth_expired" });
  expect(calls(mentions).length).toBe(2);
  expect(saved.length).toBe(1);
});
it("会話と人でまとめ、本人・リポストを除き、元の投稿と長文を戻す", async () => {
  server.posts.set("7", post("7", { author_id: "1", text: "元 &lt;文&gt;" }));
  server.posts.set("9", post("9", { author_id: "1", in_reply_to_user_id: "2", ...reply("8") }));
  server.users.set("3", { ...author, id: "3" });
  server.mentions.push(
    post("8", {
      ...reply("7"),
      note_tweet: {
        text: "@me @you A &amp; B\nhttps://t.co/abc",
        entities: { urls: [{ url: "https://t.co/abc", expanded_url: "https://example.org" }] }
      }
    }),
    server.posts.get("9")!,
    post("10", reply("9")),
    post("11", { author_id: "3", ...reply("7") }),
    post("12", { referenced_tweets: [{ type: "retweeted", id: "8" }] })
  );
  const result = await sync();
  expect(result.items.map((i) => i.id)).toEqual(["7:3", "7:2"]);
  const item = result.items[1]!;
  expect(item.messages.map((m) => m.id)).toEqual(["8", "10"]);
  expect(item.title === "A & B" && item.messages[0]!.body === "@me @you A & B\nhttps://example.org").toBe(
    true
  );
  expect(item.messages[0]!.quote === "元 <文>" && item.messages[1]!.quote === null).toBe(true);
  expect(item.reply?.meta.post).toBe("10");
  expect(item.reply?.to[0]?.address === "@other" && item.url === "https://x.com/other/status/10").toBe(true);
  expect(item.kind).toBe("mention");
  expect(result.pace).toBe(900000);
  expect(result.wait).toBeNull();
  expect(result.cursor.includes("本文")).toBe(false);
  expect(calls(mentions)[0]?.query.get("start_time")).toBe(new Date(start).toISOString());
  expect(server.requests.some((r) => r.query.has("expansions"))).toBe(false);
  expect(calls("/2/tweets").length).toBe(1);
  expect(calls("/2/users").length).toBe(1);
  const next = await sync({ cursor: result.cursor });
  expect(next.items.length).toBe(0);
  expect(calls(mentions).at(-1)?.query.get("since_id")).toBe("12");
  expect(calls("/2/tweets").length + calls("/2/users").length + calls(mine).length).toBe(2);
  server.mentions.push(post("13"));
  const more = await sync({ cursor: next.cursor });
  expect(more.items[0]?.messages.map((m) => m.id)).toEqual(["13"]);
  expect(calls("/2/users").length).toBe(1);
});
it("100件の境界と再起動をまたいでも続きだけを読み、途中の失敗で進めない", async () => {
  server.options.pageSize = 27;
  const first = 999999999999999940n;
  for (let n = 0; n < 103; n++) {
    const id = String(first + BigInt(n));
    server.mentions.push(post(id, { conversation_id: id }));
  }
  server.faults.set("GET /2/users", [{ status: 502 }]);
  await expect(sync()).rejects.toMatchObject({ code: "not_connected" });
  const a = await sync();
  expect(a.items.length).toBe(50);
  expect(a.more).toBe(true);
  server.mentions.push(post(String(first + 103n)));
  await api.close!();
  server.faults.set("GET /2/tweets", [{ status: 500 }]);
  await expect(sync({ cursor: a.cursor })).rejects.toMatchObject({ code: "not_connected" });
  const b = await sync({ cursor: a.cursor });
  expect(b.more).toBe(false);
  const ids = new Set([...a.items, ...b.items].map((i) => i.messages[0]!.id));
  expect(ids.size).toBe(100);
  expect(ids.has(String(first + 2n))).toBe(false);
  const c = await sync({ cursor: b.cursor });
  expect(c.items.map((i) => i.messages[0]!.id)).toEqual([String(first + 103n)]);
  expect(calls(mentions).at(-1)?.query.get("since_id")).toBe(String(first + 102n));
});
it("同じ起動中は残り50件を再取得せず、名前は最近の300人を残す", async () => {
  let cursor: string | null = null;
  for (let n = 0; n < 4; n++) {
    for (let j = 0; j < 100; j++) {
      const id = String(1000 + n * 100 + j);
      server.users.set(id, { ...author, id });
      server.mentions.push(post(id, { author_id: id }));
    }
    const a = await sync({ cursor });
    const count = server.requests.length;
    const b = await sync({ cursor: a.cursor });
    expect(server.requests.length).toBe(count);
    expect(b.items.length).toBe(50);
    cursor = b.cursor;
  }
  const names = (JSON.parse(cursor!) as { names: { id: string }[] }).names;
  expect(names.length).toBe(300);
  expect(names[0]?.id).toBe("1100");
});
it("本人がXで返した会話を閉じ、後のメンションは閉じない", async () => {
  server.mentions.push(post("10"));
  const a = await sync();
  const open = ["7:2", "7:3"];
  server.own.push(post("11", { author_id: "1", in_reply_to_user_id: "2", ...reply("10") }));
  expect((await sync({ cursor: a.cursor, open })).closed).toEqual(["7:2"]);
  expect(calls(mine)[0]?.query.has("since_id")).toBe(false);
  // どれも、どこまで届いたか分かっていれば、それより新しい自分の投稿だけを読む
  expect((await sync({ cursor: a.cursor, open: ["7:2"] })).closed).toEqual(["7:2"]);
  expect(calls(mine)[1]?.query.get("since_id")).toBe("10");
  expect(calls(mine)[0]?.query.get("exclude")).toBe("retweets");
  server.mentions.push(post("12"));
  const b = await sync({ cursor: a.cursor, open });
  expect(b.closed).toEqual([]);
  expect((await sync({ cursor: b.cursor, open })).closed).toEqual([]);
});
it("受け取り後に接続が切れても直近10件から返信先と文で確かめる", async () => {
  server.faults.set("POST /2/tweets", [{ status: 500, drop: true }]);
  await expect(api.send(account, out())).rejects.toMatchObject({ code: "not_connected" });
  expect(server.writes.length).toBe(1);
  expect(server.writes[0]?.reply.in_reply_to_tweet_id).toBe("10");
  server.own[0]!.text = "@other 返事 https://t.co/abc";
  expect(await api.lookup(account, out({ body: "返事 https://example.org" }))).toBe(server.own[0]?.id);
  expect(await api.lookup(account, out({ meta: { post: "9" } }))).toBeNull();
  expect(await api.lookup(account, out({ body: "別" }))).toBeNull();
  expect(calls(mine)[0]?.query.get("max_results")).toBe("10");
  expect(await api.send(account, out({ kind: "comment" }))).toBe(server.own[1]?.id);
});
it("不正な返信は送らず、拒否・残高・制限・到達不明を区別する", async () => {
  for (const patch of [
    { body: " " },
    { meta: {} },
    { kind: "post" as const },
    { files: [{ data: Buffer.alloc(0), name: "f", mime: "text/plain" }] }
  ])
    await expect(api.send(account, out(patch))).rejects.toMatchObject({ code: "send_failed" });
  expect(calls("/2/tweets").length).toBe(0);
  server.faults.set("POST /2/tweets", [
    { status: 400 },
    { status: 403 },
    { status: 402 },
    { status: 429, reset: 1234 },
    { status: 502 },
    { status: 408 }
  ]);
  for (const error of [
    { code: "send_failed" },
    { code: "send_failed" },
    // クレジット切れも、X の画面から送ってもらう
    { code: "send_failed" },
    { code: "rate_limited", until: 1234000 },
    { code: "not_connected" },
    { code: "timeout" }
  ])
    await expect(api.send(account, out())).rejects.toMatchObject(error);
});
it("クレジットが切れたら、取り込みは「つなぎ直しが必要」、つなぐときは理由を返す", async () => {
  server.faults.set("GET " + mentions, [{ status: 402 }]);
  await expect(sync()).rejects.toMatchObject({ code: "auth_expired" });
  server.faults.set("GET /2/users/me", [{ status: 402 }]);
  await expect(api.connect(account.credential)).rejects.toMatchObject({ code: "usage_exhausted" });
});
it("引用でのメンションは引用した文を付け、題のないものは名前にする。読めないものがあっても止まらない", async () => {
  server.posts.set("7", post("7", { author_id: "1", text: "公開しました" }));
  server.mentions.push(post("8", { text: "@me", referenced_tweets: [{ type: "quoted", id: "7" }] }));
  const [item] = (await sync()).items;
  expect([item?.title, item?.messages[0]?.quote]).toEqual(["Other", "公開しました"]);
  server.options.errors = true;
  server.mentions.push(post("9"));
  expect((await sync()).items[0]?.messages.map((m) => m.id)).toEqual(["8", "9"]);
});
it("検索と読み出しは最近のメンションだけに限る", async () => {
  for (let i = 1; i <= 101; i++)
    server.mentions.push(post(String(i), { conversation_id: String(i), text: "@me Match", ...reply("500") }));
  expect((await api.search(account, "match", 2)).map((i) => i.id)).toEqual(["101:2", "100:2"]);
  expect(calls("/2/tweets").length).toBe(0);
  expect((await api.read(account, "100:2")).id).toBe("100:2");
  await expect(api.read(account, "1:2")).rejects.toMatchObject({ code: "not_found" });
  expect(calls("/2/users").length).toBe(1);
  expect(server.requests.some((r) => r.path.includes("search"))).toBe(false);
});
it("残りの取得に失敗したら同じ続きからやり直す", async () => {
  for (let i = 0; i < 51; i++) server.mentions.push(post(String(100 + i), { conversation_id: String(i) }));
  const first = await sync();
  const request = { cursor: first.cursor, open: ["1:2"] };
  server.faults.set("GET " + mine, [{ status: 502 }]);
  await expect(sync(request)).rejects.toMatchObject({ code: "not_connected" });
  const last = await sync(request);
  expect(last.items.map((i) => i.id)).toEqual(["0:2"]);
  expect(calls(mentions).length).toBe(1);
  expect((await sync({ cursor: last.cursor })).items.length).toBe(0);
});
