import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { account } from "../../app/main/connectors/accounts";
import { fakeConnector, fakeOutside, incoming } from "../../app/main/connectors/testing/fake";
import type { Connector, Incoming } from "../../app/main/connectors/types";
import { one } from "../../app/main/db";
import { Failure } from "../../app/main/ops/context";
import { createBackend } from "../../app/main/ops/entry";

// X と Notion のメンションに共通のところ：元の文、見に行く間隔、変わる鍵のしまい直し、X の画面から返す
const T = 1800000000000;
async function fixture(service: "x" | "notion") {
  const dir = mkdtempSync(join(tmpdir(), "octree-mentions-"));
  const fake = fakeConnector(service === "x" ? "@me" : "Minato"),
    outside = fakeOutside(),
    secrets = new Map<string, string>(),
    opened: string[] = [];
  // 見に行くたびに、はじめに呼ばれる
  const look = vi.fn(fake.connector.scopes);
  // 本物と同じく、次は15分後でよいと答える
  const connector: Connector = {
    ...fake.connector,
    scopes: look,
    fetch: async (a, r) => ({ ...(await fake.connector.fetch(a, r)), pace: 900000 })
  };
  outside.connectors[service] = connector;
  let now = T;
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
      : { method: "api_key", fields: { token: "ntn_458937" } })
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
