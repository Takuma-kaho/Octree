import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { expect, it, onTestFinished } from "vitest";
import { OPS } from "@shared/ops";
import { all, one, run } from "../../app/main/db";
import { openGateway } from "../../app/main/mcp";
import { hasRunOutput } from "../../app/main/ops/ai";
import { createBackend } from "../../app/main/ops/entry";

const id = "run_P01",
  item_id = "itm_P01";
async function setup() {
  const b = createBackend();
  const g = await openGateway({ ...b, port: 0 });
  const key = g.issue(id);
  const authorization = "Bearer " + key;
  const client = new Client({ name: "test", version: "1" });
  onTestFinished(async () => {
    await client.close();
    await g.close();
    b.close();
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(g.url), { requestInit: { headers: { authorization } } })
  );
  async function tool(name: string, args: Record<string, unknown> = {}) {
    const reply = CallToolResultSchema.parse(await client.callTool({ name, arguments: args }));
    const part = reply.content[0];
    if (part?.type !== "text") throw Error("応答に本文がありません");
    expect(part.text).not.toContain(key);
    return JSON.parse(part.text) as Record<string, unknown>;
  }
  return { b, db: b.db, g, key, authorization, client, tool };
}
const ask = {
  request_key: "test",
  question: "続けますか？",
  options: [
    { label: "続ける", next_state: "in_progress" },
    { label: "完了", next_state: "done" }
  ]
};
it("作業ごとの認証と大きさを確かめ、鍵を保存しない", async () => {
  const { db, g, authorization, key, tool } = await setup();
  const second = await openGateway({
    db,
    call: () => {
      throw Error();
    },
    port: Number(new URL(g.url).port)
  });
  expect(second.url).not.toBe(g.url);
  await second.close();
  const send = (headers: Record<string, string>, body = "{}") =>
    new Promise<number | undefined>((resolve, reject) => {
      const req = request(g.url, { method: "POST", headers }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end(body);
    });
  expect(await send({})).toBe(401);
  expect(await send({ authorization, host: "example.com" })).toBe(403);
  expect(await send({ authorization, origin: "null" })).toBe(403);
  expect(await send({ authorization }, "x".repeat(5242881))).toBe(413);
  await tool("post_update", { body: "確認済み" });
  expect(one(db, "SELECT priority,reason FROM items WHERE id=?", item_id)).toMatchObject({
    priority: "low",
    reason: "fyi"
  });
  g.revoke(id);
  expect(await send({ authorization })).toBe(401);
  for (const { name } of all(db, "SELECT name FROM sqlite_master WHERE type='table'")) {
    expect(JSON.stringify(all(db, 'SELECT * FROM "' + String(name) + '"'))).not.toContain(key);
  }
});
it("定義から道具を作り、人専用の操作と強い許可への変更を断る", async () => {
  const { client, tool, db } = await setup();
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(
    Object.keys(OPS)
      .filter((k) => OPS[k as keyof typeof OPS].callers.ai)
      .sort()
  );
  expect(await tool("stop_run", { item_id, actor: "user" })).toMatchObject({ code: "human_only" });
  expect(await tool("get_item")).toMatchObject({ id: item_id });
  run(db, "UPDATE runs SET permission='ask' WHERE id=?", id);
  const choice = {
    engine: "codex",
    model: "GPT-5.5",
    effort: "medium",
    speed: "standard",
    permission: "full"
  };
  expect(
    await tool("start_thread", {
      text: "確認",
      choice,
      project_id: null,
      folder_id: null,
      attachments: [],
      priority: null,
      mode: "ask_first",
      separate_copy: false,
      repeat: null,
      match_text: null,
      actor: "user"
    })
  ).toMatchObject({ code: "over_limit" });
  expect(
    await tool("reply_thread", {
      item_id: "itm_P02",
      body: "続き",
      attachments: [],
      choice: { ...choice, permission: "ask" }
    })
  ).toMatchObject({ code: "over_limit" });
});
it("外部の文を分け、以後の作業と成果物にも印を引き継ぐ", async () => {
  const { tool, db } = await setup();
  run(db, "UPDATE messages SET trust='external_untrusted',body='outside' WHERE item_id=?", item_id);
  const { untrusted_text, ...rest } = await tool("get_item");
  expect(JSON.stringify(untrusted_text)).toContain("outside");
  expect(JSON.stringify(rest)).not.toContain("outside");
  expect(one(db, "SELECT trust FROM runs WHERE id=?", id)?.trust).toBe("external_untrusted");
  const { artifact_id } = await tool("add_artifact", {
    name: "見積",
    content: { kind: "report", total: "1", steps: [] }
  });
  expect(one(db, "SELECT trust FROM artifacts WHERE id=?", String(artifact_id))?.trust).toBe(
    "external_untrusted"
  );
  expect(await tool("get_artifact", { artifact_id })).toMatchObject({ untrusted_text: { title: "見積" } });
  expect(
    await tool("add_artifact", { name: "画像", content: { kind: "image", mime: "image/png", data: "AAAA" } })
  ).toMatchObject({ code: "invalid_request" });
});
it("二重の提案を作らず、判断中もほかの操作ができ、同じ作業に答えが届く", async () => {
  const { tool, db, b } = await setup();
  const before = Number(one(db, "SELECT coalesce(max(seq),0) n FROM run_events")?.n);
  const { request_id } = await tool("ask_decision", ask);
  expect(request_id).toBeTypeOf("string");
  expect(await tool("ask_decision", ask)).toMatchObject({ request_id });
  expect(all(db, "SELECT * FROM proposals WHERE item_id=?", item_id)).toHaveLength(1);
  expect(hasRunOutput(db, id, before)).toBe(true);
  const waiting = tool("wait_for_decision", { request_id, timeout_seconds: 3 });
  await delay(50);
  expect(await tool("get_decision", { request_id })).toMatchObject({ state: "waiting" });
  const opts = all(db, "SELECT * FROM options WHERE proposal_id=? ORDER BY seq", String(request_id));
  expect(opts.map((o) => o.recommended)).toEqual([0, 1]);
  const option_id = opts[0]?.id;
  expect(b.call("decide", { item_id, option_id, draft_body: null })).toMatchObject({ ok: true });
  expect(await waiting).toMatchObject({ state: "decided", option_id, chosen_label: "続ける" });
  expect(
    one(db, "SELECT run_id FROM effect_outbox WHERE json_extract(payload,'$.option_id')=?", String(option_id))
      ?.run_id
  ).toBe(id);
  expect(await tool("search_decisions", { query: ask.question })).toMatchObject({
    history: [{ chosen_label: "続ける" }]
  });
});
it("置き換えと作業停止で待ちを終える", async () => {
  const { tool, db } = await setup();
  const first = await tool("ask_decision", ask);
  const next = await tool("ask_decision", { ...ask, request_key: "second" });
  expect(await tool("get_decision", first)).toMatchObject({ state: "expired" });
  const wait = tool("wait_for_decision", { request_id: next.request_id });
  await delay(50);
  run(db, "UPDATE runs SET state='stopped' WHERE id=?", id);
  expect(await wait).toMatchObject({ code: "not_allowed" });
});
it("1分間に120回を超えると作業ごとに断る", async () => {
  const { g, authorization } = await setup();
  const send = (auth: string) =>
    fetch(g.url, { method: "POST", headers: { authorization: auth }, body: "{}" });
  for (let i = 0; i < 118; i++) await (await send(authorization)).text();
  const response = await send(authorization);
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({ code: "busy" });
  expect((await send("Bearer " + g.issue("run_P02"))).status).not.toBe(429);
});
it("別の案件への書き込みと画像の枚数を確かめ、試作品の参照先を制限する", async () => {
  const { tool, db } = await setup();
  expect(await tool("ask_decision", { ...ask, item_id: "itm_P02" })).toMatchObject({ code: "not_allowed" });
  const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const image = { name: "確認用", content: { kind: "image", mime: "image/png", data } };
  expect(
    await tool("post_update", { body: "画像", artifacts: Array.from({ length: 5 }, () => image) })
  ).toMatchObject({ code: "too_large" });
  expect(one(db, "SELECT 1 FROM messages WHERE item_id=? AND body='画像'", item_id)).toBeUndefined();
  const { artifact_id } = await tool("add_artifact", image);
  expect(await tool("get_artifact", { artifact_id })).toMatchObject({ content: { images: [{ data }] } });
  expect(
    await tool("add_artifact", {
      name: "試作",
      content: {
        kind: "prototype",
        html_pages: [{ name: "ページ", src: "file:other/art_x.html" }],
        demo: null
      }
    })
  ).toMatchObject({ code: "not_allowed" });
});
it("学習したおすすめを優先し、鍵の取り消しで待ちを終える", async () => {
  const { tool, db, g } = await setup();
  run(
    db,
    `INSERT INTO rules(id,kind,source,text,origin,condition,effect,state,hits,created_at)
 VALUES('lrn_test','recommendation','decision_history','過去の選択','test',?,?,'active',0,0)`,
    JSON.stringify({ kind: "question", detail: { text: ask.question } }),
    JSON.stringify({ answer: "続ける" })
  );
  const { request_id } = await tool("ask_decision", {
    ...ask,
    options: [ask.options[0], { ...ask.options[1], recommended: true }]
  });
  expect(
    one(db, "SELECT label FROM options WHERE proposal_id=? AND recommended", String(request_id))?.label
  ).toBe("続ける");
  const wait = tool("wait_for_decision", { request_id });
  await delay(60);
  g.revoke(id);
  expect(await wait).toMatchObject({ code: "paused" });
});
it("案件検索の続きでも許可のない接続を除く", async () => {
  const { db, tool } = await setup();
  run(db, "UPDATE connectors SET agents_allowed=0");
  run(db, "UPDATE search_index SET title='pagehit'");
  for (let i = 0; i < 22; i++) {
    const key = "itm_page" + i;
    run(
      db,
      `INSERT INTO items(id,state,origin,source,title,reason,prep,priority,priority_source,unread,arrived_at,state_changed_at)
 VALUES(?,'in_progress','user','codex','pagehit','fyi','none','low','ai',0,0,0)`,
      key
    );
    run(db, "INSERT INTO search_index(item_id,title) VALUES(?,'pagehit')", key);
  }
  const first = await tool("search", { query: "pagehit" });
  expect(first.items).toHaveLength(20);
  expect(first.next_cursor).toBe("20");
  const second = await tool("search", { query: "pagehit", cursor: first.next_cursor });
  expect(second.items).toContainEqual(expect.objectContaining({ id: "itm_page21" }));
  for (const { id } of all(db, "SELECT id FROM items WHERE connector_id IS NOT NULL")) {
    expect(JSON.stringify([first, second])).not.toContain(String(id));
  }
});

it("実際の作業場所だけから取り込み、判断まで写しを保つ", async () => {
  const { db, tool } = await setup();
  const { bindFolder } = await import("../../app/main/files/artifacts");
  const { services } = await import("../../app/main/ops/services");
  const { readAttachment } = await import("../../app/main/files/storage");
  const { mkdirSync, writeFileSync, symlinkSync } = await import("node:fs");
  const { join } = await import("node:path");
  const storage = services(db).storage;
  const dir = join(storage.dir, "copy");
  mkdirSync(dir);
  bindFolder(db, id, dir);
  const add = (path: string) =>
    tool("add_artifact", { name: "試作", content: { kind: "prototype", pages: [{ name: "入力", path }] } });
  const html = '<link href="style.css"><script src="app.js"></script><h1>確認</h1>';
  writeFileSync(join(storage.dir, "outside.html"), html);
  writeFileSync(join(dir, ".env.html"), html);
  symlinkSync(join(storage.dir, "outside.html"), join(dir, "link.html"));
  for (const path of ["../outside.html", ".env.html", "link.html", join(storage.dir, "outside.html")])
    expect(await add(path)).toMatchObject({ code: "invalid_request" });
  writeFileSync(join(dir, "index.html"), "x".repeat(2 * 1024 * 1024 + 1));
  expect(await add("index.html")).toMatchObject({ code: "too_large" });
  writeFileSync(join(dir, "index.html"), html);
  writeFileSync(join(dir, "style.css"), "body{background:url(x.png)}");
  writeFileSync(join(dir, "app.js"), "void 0");
  const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  writeFileSync(join(dir, "x.png"), Buffer.from(data, "base64"));
  const { artifact_id } = await add("index.html");
  expect(artifact_id).toBeTypeOf("string");
  writeFileSync(join(dir, "index.html"), "changed");
  const reply = await tool("ask_decision", {
    ...ask,
    artifacts: [{ name: "絵", content: { kind: "image", path: join(dir, "x.png") } }]
  });
  expect(reply.request_id, JSON.stringify(reply)).toBeTypeOf("string");
  storage.recover();
  const row = one(
    db,
    "SELECT message_id,json_array_length(pages) n,json_extract(data,'$.html_pages[0].src') src FROM artifacts WHERE id=?",
    String(artifact_id)
  );
  expect(row?.message_id).toBeTypeOf("string");
  expect(row?.n).toBe(4);
  expect(readAttachment(storage.root, String(row?.src).slice(5)).toString()).toBe(html);
});
