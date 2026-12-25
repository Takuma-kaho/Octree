// 本物の Gmail・Slack で、部品だけを通す（テスト計画書 3章「本物とつなぐ」）。鍵はファイルから読み、送るのは本人宛てだけ：
//   OCTREE_GMAIL=<アドレスのファイル>,<アプリパスワードのファイル> OCTREE_SLACK=<トークンのファイル> \
//     node scripts/vitest.mjs run --config vitest.live.config.ts tests/live/connectors.live.ts
// 本文・住所・題は出さない
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { gmail } from "../../app/main/connectors/gmail";
import { slack } from "../../app/main/connectors/slack";
import type { Connector, Account, FetchRequest, Outgoing } from "../../app/main/connectors/types";

const files = (name: string) => (process.env[name] ?? "").split(",").filter(Boolean);
const read = (file: string | undefined) => readFileSync(file ?? "", "utf8").trim();
const started = Date.now();
const log = (label: string, value?: unknown) =>
  console.log(((Date.now() - started) / 1000).toFixed(1) + "s", label, value === undefined ? "" : value);
const request = (cursor: string | null, open: string[] = []): FetchRequest => ({
  feed: "all",
  scopes: null,
  cursor,
  since: Date.now() - 3 * 86400000,
  open
});
const message = (fields: Partial<Outgoing>): Outgoing => ({
  key: "live_" + randomUUID(),
  kind: "send_reply",
  action: null,
  rsvp: null,
  thread: null,
  to: [],
  cc: [],
  subject: null,
  body: "",
  meta: {},
  files: [],
  ...fields
});
async function until<T>(work: () => Promise<T | null | undefined | false>, ms = 60000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const value = await work();
    if (value) return value;
    await new Promise((done) => setTimeout(done, 2000));
  }
  throw Error("待っても届かない");
}
async function pages(c: Connector, a: Account, cursor: string | null, scopes: string[] | null) {
  const items = [];
  for (;;) {
    const page = await c.fetch(a, { ...request(cursor), scopes });
    items.push(...page.items);
    cursor = page.cursor;
    if (!page.more) return { items, cursor };
  }
}

it.skipIf(!files("OCTREE_GMAIL").length)(
  "Gmail：読む → 本人に送る → 返す → 探す → アーカイブして戻す",
  async () => {
    const [email, password] = files("OCTREE_GMAIL");
    const c = gmail();
    const a = await c.connect({ email: read(email), app_password: read(password) });
    log("つながった。ラベルの数", a.scopes.length);
    const first = await pages(c, a, null, ["INBOX"]);
    log("直近3日の受信トレイ", {
      会話: first.items.length,
      自動: first.items.filter((x) => x.automatic).length,
      返せる: first.items.filter((x) => x.reply).length,
      CCあり: first.items.filter((x) => x.reply?.cc.length).length,
      ファイル: first.items.flatMap((x) => x.messages.flatMap((m) => m.files)).length,
      本文が空: first.items.flatMap((x) => x.messages).filter((m) => !m.body.trim()).length,
      引用が残る: first.items.flatMap((x) => x.messages).filter((m) => /^>/m.test(m.body)).length
    });
    const me = { name: "Octree", address: a.account };
    const out = message({
      to: [me],
      subject: "Octree の試験（自動で送っています）",
      body: "日本語の本文です。\n2行目 — €™ 絵文字 🌳",
      files: [{ name: "メモ.txt", mime: "text/plain", data: Buffer.from("添付") }]
    });
    expect(await c.lookup(a, out)).toBeNull();
    const sent = await c.send(a, out);
    expect(await until(() => c.lookup(a, out))).toBe(sent);
    log("送れて、同じ鍵で見つかった");
    const arrived = await until(async () =>
      (await c.fetch(a, { ...request(first.cursor), scopes: null })).items.find((x) =>
        x.messages.some((m) => m.id === sent)
      )
    );
    expect(arrived.messages.at(-1)).toMatchObject({ mine: true, body: out.body });
    expect(arrived.messages.at(-1)?.files[0]?.name).toBe("メモ.txt");
    log("取り込めた", { id: arrived.id, url: arrived.url?.replace(encodeURIComponent(a.account), "…") });
    const again = message({
      thread: arrived.id,
      to: [me],
      body: "返信の試験",
      meta: { subject: out.subject!, message_id: sent, references: "" }
    });
    const replied = await c.send(a, again);
    const thread = await until(async () => {
      const x = await c.read(a, arrived.id);
      return x.messages.some((m) => m.id === replied) && x;
    });
    expect(thread.messages).toHaveLength(2);
    log("返信が同じ会話に入った");
    expect((await c.search(a, "subject:Octree の試験", 5)).some((h) => h.id === arrived.id)).toBe(true);
    await c.archive!(a, arrived.id, true);
    const out1 = await c.fetch(a, { ...request(first.cursor, [arrived.id]), scopes: ["INBOX"] });
    expect(out1.items.some((x) => x.id === arrived.id)).toBe(false);
    await c.archive!(a, arrived.id, false);
    const in1 = await c.fetch(a, { ...request(first.cursor), scopes: ["INBOX"] });
    expect(in1.items.some((x) => x.id === arrived.id)).toBe(true);
    await c.archive!(a, arrived.id, true);
    log("アーカイブと戻す。試験のメールは、アーカイブに残した");
    await c.close?.();
  },
  180000
);
it.skipIf(!files("OCTREE_SLACK").length)(
  "Slack：読む → 本人に送る → 返す → 探す",
  async () => {
    const c = slack();
    const a = await c.connect({ token: read(files("OCTREE_SLACK")[0]) });
    log("つながった。範囲の数", a.scopes.length);
    const first = await pages(c, a, null, null);
    log("直近3日", { 会話: first.items.length, 自動: first.items.filter((x) => x.automatic).length });
    const me = { name: "me", address: a.credential["user"]! };
    const out = message({ to: [me], body: "Octree の試験 <b>&</b> @channel 🌳" });
    expect(await c.lookup(a, out)).toBeNull();
    const ts = await c.send(a, out);
    expect(await until(() => c.lookup(a, out))).toBe(ts);
    log("送れて、同じ鍵で見つかった");
    const hit = await until(async () =>
      (await c.fetch(a, request(first.cursor))).items.find((x) => x.messages.some((m) => m.id === ts))
    );
    expect(hit.messages.find((m) => m.id === ts)).toMatchObject({ mine: true, body: out.body });
    const again = message({
      thread: hit.id,
      body: "返信の試験",
      meta: { ...hit.reply!.meta, thread_ts: ts }
    });
    const replied = await c.send(a, again);
    expect(await until(() => c.lookup(a, again))).toBe(replied);
    log("スレッドに返せた");
    log("探す", (await c.search(a, "Octree", 5)).length);
    await c.close?.();
  },
  180000
);
