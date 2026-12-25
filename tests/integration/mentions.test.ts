import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { account } from "../../app/main/connectors/accounts";
import { fakeConnector, fakeOutside, incoming } from "../../app/main/connectors/testing/fake";
import { fakeNotion } from "../../app/main/connectors/testing/notion";
import { fakeX } from "../../app/main/connectors/testing/x";
import { notion } from "../../app/main/connectors/notion";
import { x } from "../../app/main/connectors/x";
import type { Connector, Incoming } from "../../app/main/connectors/types";
import { one } from "../../app/main/db";
import { Failure } from "../../app/main/ops/context";
import { createBackend } from "../../app/main/ops/entry";

// X と Notion のメンションに共通のところ：元の文、見に行く間隔、変わる鍵のしまい直し、X の画面から返す
const T = 1800000000000;
async function fixture(service: "x" | "notion", real?: (clock: () => number) => Connector) {
  const dir = mkdtempSync(join(tmpdir(), "octree-mentions-"));
  const fake = fakeConnector(service === "x" ? "@me" : "Minato"),
    outside = fakeOutside(),
    secrets = new Map<string, string>(),
    opened: string[] = [];
  // 見に行くたびに、はじめに呼ばれる
  const look = vi.spyOn(fake.connector, "scopes");
  // 本物と同じく、次は15分後でよいと答える
  const connector: Connector = {
    ...fake.connector,
    fetch: async (a, r) => ({ ...(await fake.connector.fetch(a, r)), pace: 900000 })
  };
  let now = T;
  outside.connectors[service] = real?.(() => now) ?? connector;
  const done = () => Promise.resolve();
  const b = createBackend({
    mode: "live",
    path: join(dir, "db"),
    clock: () => now,
    dialogs: { openExternal: (url) => void opened.push(url) },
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
    rmSync(dir, { recursive: true, force: true });
  });
  async function call<N extends OpName>(name: N, input: OpInput<N>) {
    const reply = await b.call(name, input);
    if (!reply.ok) throw Error(name + " " + reply.error.code);
    return reply.value as OpOutput<N>;
  }
  const { connector: made } = await call("connect", {
    service,
    ...(service === "x"
      ? { method: "browser_login", fields: { client_id: "client" } }
      : { method: "api_key", fields: { token: "token" } })
  });
  const check = () => call("check_connector", { connector_id: made.id });
  await check();
  return {
    b,
    fake,
    look,
    secrets,
    opened,
    connector: made,
    call,
    check,
    async deliver(x: Incoming) {
      fake.deliver(x);
      await check();
      const row = one(b.db, "SELECT id FROM items WHERE external_id=?", x.id);
      return call("get_item", { item_id: String(row?.id) });
    },
    async pass(ms: number) {
      now += ms;
      b.tick();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
}
const mention = (id: string, quote: string | null): Incoming => {
  const x = incoming(id, "@me Windows でも使えますか？", {
    kind: "mention",
    title: "Windows でも使えますか？",
    reply: {
      to: [{ name: "田中 蓮", address: "@ren_tanaka" }],
      cc: [],
      meta: { post: "1900000000000000001" }
    }
  });
  x.messages[0] = { ...x.messages[0]!, from: { name: "田中 蓮", address: "@ren_tanaka" }, at: T, quote };
  return x;
};

it("何についての文かを一緒に残す", async () => {
  const f = await fixture("notion");
  const d = await f.deliver(mention("discussion:1", "合計は 480,000円（税込）"));
  expect(d.item).toMatchObject({ source: "notion", state: "needs_decision", reason: "reply_needed" });
  expect(d.messages.map((m) => [m.body, m.quote])).toEqual([
    ["@me Windows でも使えますか？", "合計は 480,000円（税込）"]
  ]);
  expect((await f.deliver(mention("discussion:2", null))).messages[0]!.quote).toBeNull();
});

it("裏では15分ごと、Octree を前に出したらすぐに見に行く。1分以内なら行かない", async () => {
  const f = await fixture("x");
  const count = () => f.look.mock.calls.length;
  const start = count();
  await f.pass(14 * 60000);
  expect(count()).toBe(start);
  await f.pass(60000);
  expect(count()).toBe(start + 1);
  await f.pass(30000);
  f.b.wake();
  await f.pass(0);
  expect(count()).toBe(start + 1);
  await f.pass(30000);
  f.b.wake();
  await f.pass(0);
  expect(count()).toBe(start + 2);
  // 失敗したあとの待ち時間は、前に出しても縮めない
  f.fake.fail(new Failure("not_connected", ""));
  await f.pass(900000);
  expect(count()).toBe(start + 3);
  await f.pass(5000);
  f.b.wake();
  await f.pass(0);
  expect(count()).toBe(start + 3);
});

it("使うたびに変わる鍵をしまい直す。つなぎ直したあとに、前の鍵では上書きしない", async () => {
  const f = await fixture("x");
  const saved = () => account(f.b.db, f.connector.id).auth;
  const first = saved(),
    next = { client_id: "client", refresh_token: "second" };
  expect(f.secrets.size).toBe(1);
  first.save!(next, first.credential);
  expect(saved().credential).toEqual(next);
  expect(f.secrets.size).toBe(1);
  // 送信と取り込みが、同じ鍵を別々に持っていることがある
  first.save!({ ...next, refresh_token: "late" }, first.credential);
  expect(saved().credential).toEqual(next);
  await f.call("reconnect", { connector_id: f.connector.id });
  first.save!({ ...next, refresh_token: "third" }, { client_id: "other", refresh_token: "second" });
  expect(saved().credential.refresh_token).toBe("second");
  await f.call("disconnect", { connector_id: f.connector.id });
  first.save!({ ...next, refresh_token: "fourth" }, next);
  expect(f.secrets.size).toBe(0);
});

it("X が受け取らない返信は判断待ちに戻り、下書きを入れた X の画面を開ける", async () => {
  const f = await fixture("x");
  const d = await f.deliver(mention("1:2", "公開しました"));
  const body = "いまは Mac だけです。\nWindows も準備中です & 100%";
  await f.call("save_draft", { item_id: d.item.id, body });
  await f.call("reply", { item_id: d.item.id, body, attachments: [], choice: null });
  f.fake.fail(new Failure("send_failed", ""));
  await f.pass(11000);
  await f.pass(0);
  const back = await f.call("get_item", { item_id: d.item.id });
  expect(back.item.state).toBe("needs_decision");
  expect(back.draft?.body).toBe(body);
  await f.call("open_in_source", { item_id: d.item.id, reply: true });
  await f.call("open_in_source", { item_id: d.item.id });
  const [intent, post] = f.opened.map((url) => new URL(url));
  expect(intent!.origin + intent!.pathname).toBe("https://x.com/intent/tweet");
  expect(Object.fromEntries(intent!.searchParams)).toEqual({
    in_reply_to: "1900000000000000001",
    text: body
  });
  expect(post!.href).toBe("https://example.com/1:2");
});

// ここからは、本物の部品を、まねの X と Notion につなぐ
const at = (ms: number) => new Date(ms).toISOString();
it("X：メンションが元の投稿と一緒に届き、返し、続きは同じ案件に戻る。鍵は変わるたびにしまう", async () => {
  let now = T;
  const server = await fakeX(() => now);
  onTestFinished(() => void server.close());
  server.users.set("2", { id: "2", name: "田中 蓮", username: "ren_tanaka" });
  const screen = {
    language: () => "ja" as const,
    open(href: string) {
      const page = new URL(href).searchParams;
      const back = new URL(page.get("redirect_uri")!);
      back.searchParams.set("state", page.get("state")!);
      back.searchParams.set("code", "code");
      void fetch(back).then((res) => res.text());
    }
  };
  // 番号は、ほかのテストと重ならないものにする
  const f = await fixture("x", (clock) => x(screen, server.url, () => (now = clock()), 43119));
  expect(f.connector).toMatchObject({ account: "@me", state: "connected", feed: "mentions" });
  const post = (id: string, text: string, parent: string) => ({
    id,
    text,
    author_id: "2",
    conversation_id: "7",
    created_at: at(T + 1000),
    in_reply_to_user_id: "1",
    referenced_tweets: [{ type: "replied_to", id: parent }]
  });
  server.posts.set("7", { ...post("7", "公開しました", ""), author_id: "1", referenced_tweets: [] });
  server.mentions.push(post("8", "@me Windows でも使えますか？", "7"));
  await f.check();
  const items = async () => (await f.call("get_overview", {})).items.filter((i) => i.source === "x");
  const [item] = await items();
  expect(item).toMatchObject({
    title: "Windows でも使えますか？",
    sender: "田中 蓮",
    state: "needs_decision"
  });
  const first = await f.call("get_item", { item_id: item!.id });
  expect(first.messages.map((m) => [m.author_address, m.quote])).toEqual([["@ren_tanaka", "公開しました"]]);
  // 2時間で切れる鍵を更新してから送る
  await f.pass(7200000);
  await f.call("reply", { item_id: item!.id, body: "準備中です", attachments: [], choice: null });
  // 送っている途中で鍵が変わっても、待たずに1回で届く
  await f.check();
  server.access.clear();
  await f.pass(11000);
  await expect
    .poll(() => server.writes)
    .toEqual([{ text: "準備中です", reply: { in_reply_to_tweet_id: "8" } }]);
  const kept = account(f.b.db, f.connector.id).auth.credential.refresh_token!;
  expect(server.refresh.has(kept)).toBe(true);
  expect(f.secrets.size).toBe(1);
  await expect.poll(async () => (await items())[0]!.state).toBe("done");
  await f.check();
  expect(await items()).toHaveLength(1);
  server.mentions.push(post("8000000000000000009", "@me 楽しみにしています", server.own[0]!.id));
  await f.check();
  const again = await items();
  expect(again.map((i) => [i.id, i.state])).toEqual([[item!.id, "needs_decision"]]);
  const { messages } = await f.call("get_item", { item_id: item!.id });
  expect(messages.map((m) => m.body)).toEqual([
    "@me Windows でも使えますか？",
    "準備中です",
    "@me 楽しみにしています"
  ]);
});
it("Notion：コメントが付いた文と一緒に届き、同じやり取りに返す。Notion で解決したら片づく", async () => {
  let now = T;
  const server = await fakeNotion(() => now);
  onTestFinished(() => void server.close());
  const f = await fixture("notion", (clock) => notion(server.url, () => (now = clock())));
  expect(f.connector).toMatchObject({ account: "workspace", state: "connected" });
  const page = "11111111-1111-4111-8111-111111111111",
    block = "22222222-2222-4222-8222-222222222222",
    author = "33333333-3333-4333-8333-333333333333";
  const row = { last_edited_by: { id: author }, last_edited_time: at(T), in_trash: false };
  server.pages.push({
    ...row,
    id: page,
    url: "https://www.notion.so/page",
    properties: { Name: { type: "title", title: [{ plain_text: "秋メニューの提案書" }] } }
  });
  server.blocks.push({
    ...row,
    id: block,
    parent: { page_id: page },
    has_children: false,
    type: "paragraph",
    paragraph: { rich_text: [{ plain_text: "合計 480,000円（税込）" }] }
  });
  server.markdown.set(page, '<span discussion-urls="discussion://a">合計 480,000円（税込）</span>');
  const ask = (id: string, discussion_id: string, text: string) =>
    server.add({
      id,
      discussion_id,
      parent: { block_id: block },
      created_by: { id: author },
      display_name: { resolved_name: "鈴木 葵" },
      created_time: at(T + 1000),
      last_edited_time: at(T + 1000),
      rich_text: [
        { plain_text: "@中村", mention: { type: "user", user: { id: server.user } } },
        { plain_text: text }
      ]
    });
  const one = "44444444-4444-4444-8444-444444444444",
    two = "55555555-5555-4555-8555-555555555555";
  ask("66666666-6666-4666-8666-666666666666", one, " 合っていますか？");
  ask("77777777-7777-4777-8777-777777777777", two, " 税込ですか？");
  await f.pass(60000);
  await f.check();
  const items = async () => (await f.call("get_overview", {})).items.filter((i) => i.source === "notion");
  const list = await items();
  expect(list.map((i) => [i.title, i.sender])).toEqual([
    ["秋メニューの提案書", "鈴木 葵"],
    ["秋メニューの提案書", "鈴木 葵"]
  ]);
  const details = await Promise.all(list.map((i) => f.call("get_item", { item_id: i.id })));
  const d = details.find((x) => x.messages[0]!.body === "@中村 合っていますか？")!;
  expect(d.messages[0]!.quote).toBe("合計 480,000円（税込）");
  await f.call("reply", { item_id: d.item.id, body: "合っています", attachments: [], choice: null });
  await f.pass(11000);
  await expect.poll(() => server.comments.at(-1)).toMatchObject({ discussion_id: one });
  // もう一方は、Notion で解決された
  server.comments.splice(
    server.comments.findIndex((c) => c.discussion_id === two),
    1
  );
  await f.pass(900000);
  await f.check();
  expect((await items()).map((i) => i.state)).toEqual(["done", "done"]);
  await f.pass(900000);
  await f.check();
  expect(await items()).toHaveLength(2);
});
