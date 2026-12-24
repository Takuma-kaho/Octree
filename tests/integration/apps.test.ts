import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { expect, it, onTestFinished } from "vitest";
import { setTimeout as delay } from "node:timers/promises";
import type { OpOutput } from "@shared/ops";
import { one, run, all } from "../../app/main/db";
import { createBackend } from "../../app/main/ops/entry";
import { services } from "../../app/main/ops/services";
import { appRoutes } from "../../app/main/mcp/apps";
import { openGateway } from "../../app/main/mcp";
import type { ImmediateOp } from "../../app/main/ops/registry";

const ask = {
  question: "続けますか？ 次の文",
  request_key: "once",
  options: [
    { label: "はい", next_state: "in_progress" },
    { label: "いいえ", next_state: "done" }
  ]
};
const choice = {
  engine: "claude_code",
  model: "Opus 5.5",
  permission: "ask",
  effort: "medium",
  speed: "standard"
};
const start = {
  text: "調べて",
  choice,
  folder_id: null,
  project_id: null,
  separate_copy: false,
  priority: null,
  repeat: null,
  match_text: null,
  mode: "ask_first",
  attachments: []
};
const redirectUrl = "http://127.0.0.1:3232/callback";
const cloud = "https://www.cursor.com/agents/mcp/oauth/callback";
async function setup() {
  let now = 1800000000000,
    focus = 0,
    opened = "";
  const clock = () => now;
  const b = createBackend({
    mode: "live",
    clock,
    language: "ja",
    dialogs: {
      focus: () => {
        focus++;
      },
      openExternal: (url) => {
        opened = url;
      }
    }
  });
  const { db } = b;
  const keys = new Map<string, string>();
  const secrets = {
    get(id: string) {
      const value = keys.get(id);
      if (!value) throw Error("missing");
      return value;
    },
    put(id: string, value: string) {
      keys.set(id, value);
    },
    remove(id: string) {
      keys.delete(id);
    }
  };
  const routes = () => appRoutes({ ...b, clock, secrets });
  const handlers = routes();
  let notices = 0;
  const g = await openGateway({
    ...b,
    clock,
    port: 0,
    routes: handlers,
    emit: () => {
      notices++;
    }
  });
  services(db).endpoint = g.url;
  const origin = new URL(g.url).origin;
  onTestFinished(async () => {
    await g.close();
    b.close();
  });
  function user<N extends ImmediateOp>(name: N, input: unknown): OpOutput<N> {
    const r = b.call(name, input);
    if (!r.ok) throw Error(name + " " + r.error.code);
    return r.value as OpOutput<N>;
  }
  async function begin() {
    const r = await fetch(g.url);
    expect(r.status).toBe(401);
    const resourceMetadataUrl = new URL(r.headers.get("www-authenticate")!.split('"')[1]!);
    let info: OAuthClientInformationMixed | undefined,
      tokens: OAuthTokens | undefined,
      verifier = "",
      url = new URL(origin);
    const provider: OAuthClientProvider = {
      redirectUrl,
      clientMetadata: {
        client_name: "codex",
        redirect_uris: [redirectUrl, cloud],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code"],
        response_types: ["code"]
      },
      state: () => "a+b&c",
      clientInformation: () => info,
      saveClientInformation: (v) => {
        info = v;
      },
      tokens: () => tokens,
      saveTokens: (v) => {
        tokens = v;
      },
      codeVerifier: () => verifier,
      saveCodeVerifier: (v) => {
        verifier = v;
      },
      redirectToAuthorization: (v) => {
        url = v;
      }
    };
    expect(await auth(provider, { serverUrl: g.url, resourceMetadataUrl })).toBe("REDIRECT");
    async function approve() {
      const page = await fetch(url);
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain("Octree の画面で許可");
      const ticket = html.match(/body:"([\w-]+)"/)![1]!;
      const status = (site = origin) =>
        fetch(origin + "/oauth/status", {
          method: "POST",
          headers: { origin: site, "X-Octree": "status" },
          body: ticket
        });
      expect((await status("http://localhost:1")).status).toBe(403);
      expect(await (await status()).json()).toEqual({ waiting: true });
      return async () => {
        const data = (await (await status()).json()) as { redirect?: string };
        if (!data.redirect) return null;
        const next = new URL(data.redirect);
        expect(next.searchParams.get("iss")).toBe(origin);
        expect(next.searchParams.get("state")).toBe("a+b&c");
        return next.searchParams.get("code");
      };
    }
    const exchange = (code: string, params: Record<string, string> = {}) =>
      fetch(origin + "/oauth/token", {
        method: "POST",
        body: new URLSearchParams({
          code,
          client_id: info!.client_id,
          grant_type: "authorization_code",
          redirect_uri: redirectUrl,
          code_verifier: verifier,
          resource: g.url,
          ...params
        })
      });
    return { url, approve, exchange, provider, credentials: () => ({ tokens, verifier }) };
  }
  async function login() {
    const { app, endpoint } = user("connect_app", { kind: "codex" });
    expect(endpoint).toBe(g.url);
    const session = await begin();
    const finish = await session.approve();
    user("allow_app", { app_id: app.id, level: "suggest" });
    const code = (await finish())!;
    expect(await auth(session.provider, { serverUrl: g.url, authorizationCode: code })).toBe("AUTHORIZED");
    expect((await session.exchange(code)).status).toBe(400);
    const { tokens, verifier } = session.credentials();
    expect(tokens?.expires_in).toBeUndefined();
    const key = tokens!.access_token;
    const client = new Client({ name: "test", version: "1" });
    onTestFinished(() => client.close());
    await client.connect(
      new StreamableHTTPClientTransport(new URL(g.url), {
        requestInit: { headers: { authorization: "Bearer " + key } }
      })
    );
    async function tool(name: string, args: Record<string, unknown> = {}) {
      const part = CallToolResultSchema.parse(await client.callTool({ name, arguments: args })).content[0];
      if (part?.type !== "text") throw Error("応答がありません");
      return JSON.parse(part.text) as Record<string, unknown>;
    }
    return { tool, client, app_id: app.id, secrets: [key, code, verifier] };
  }
  return {
    b,
    db,
    g,
    user,
    login,
    begin,
    advance: (ms: number) => {
      now += ms;
    },
    restart: () => {
      handlers.splice(0, handlers.length, ...routes());
    },
    notices: () => notices,
    focus: () => focus,
    opened: () => opened
  };
}
it("SDKで登録、許可、判断、取り消し、再回答まで通す", async () => {
  const { db, user, login, focus, advance } = await setup();
  const { tool, secrets } = await login();
  expect(focus()).toBe(1);
  const result = await tool("ask_decision", ask);
  const { request_id, item_id } = result;
  expect(request_id).toBeTruthy();
  expect(await tool("ask_decision", ask)).toEqual(result);
  const detail = user("get_item", { item_id });
  expect(detail.item).toMatchObject({ title: "続けますか？", origin: "other_app", source: "codex" });
  expect(detail.messages[0]).toMatchObject({
    kind: "question",
    author_name: "Codex (Terminal)",
    trust: "external_untrusted"
  });
  const option_id = detail.proposal!.options[0]!.id;
  const chosen = user("decide", { item_id, option_id, draft_body: null });
  expect(chosen.item).toMatchObject({ state: "done", ai_line: "Answered Codex (Terminal)" });
  advance(3999);
  expect(await tool("get_decision", { request_id })).toMatchObject({ state: "waiting", option_id: null });
  expect(await tool("get_item", { item_id })).toMatchObject({ code: "not_found" });
  user("undo", { undo_id: chosen.undo!.id });
  advance(5000);
  expect(await tool("get_decision", { request_id })).toMatchObject({ state: "waiting" });
  const answer = tool("wait_for_decision", { request_id, timeout_seconds: 2 });
  await delay(40);
  user("decide", { item_id, option_id, draft_body: null });
  advance(4000);
  expect(await answer).toMatchObject({
    state: "decided",
    option_id,
    untrusted_text: { chosen_label: "はい" }
  });
  expect(all(db, "SELECT * FROM runs")).toHaveLength(0);
  for (const table of ["op_receipts", "logs", "client_apps", "app_requests"])
    for (const secret of secrets)
      expect(JSON.stringify(all(db, "SELECT * FROM " + table))).not.toContain(secret);
});
it("S3・S4 待ちなし、別の戻り先、外部ページ、違うPKCE、期限切れを断る", async () => {
  const { b, g, user, begin, advance, focus, opened } = await setup();
  expect(new URL(g.url).hostname).toBe("127.0.0.1");
  expect((await fetch(g.url, { headers: { origin: "null" } })).status).toBe(403);
  const session = await begin();
  expect((await fetch(session.url)).status).toBe(400);
  const { app } = user("connect_app", { kind: "cursor" });
  user("open_app_setup", { app_id: app.id });
  expect(JSON.parse(Buffer.from(new URL(opened()).searchParams.get("config")!, "base64").toString())).toEqual(
    { url: g.url }
  );
  for (const redirect_uri of [cloud, redirectUrl + "x", "https://example.org"]) {
    const url = new URL(session.url);
    url.searchParams.set("redirect_uri", redirect_uri);
    expect((await fetch(url)).status).toBe(400);
  }
  expect(focus()).toBe(0);
  advance(600000);
  expect(b.call("open_app_setup", { app_id: app.id })).toMatchObject({ error: { code: "timeout" } });
  b.tick();
  const failures: Record<string, string>[] = [
    { code_verifier: "x".repeat(43) },
    { redirect_uri: redirectUrl + "x" },
    { client_id: "other" },
    { resource: g.url + "x" },
    {}
  ];
  for (const params of failures) {
    const app_id = user("connect_app", { kind: "codex" }).app.id;
    const finish = await session.approve();
    user("allow_app", { app_id, level: "view" });
    const code = (await finish())!;
    if (!Object.keys(params).length) advance(60000);
    expect((await session.exchange(code, params)).status).toBe(400);
  }
  const app_id = user("connect_app", { kind: "codex" }).app.id;
  const finish = await session.approve();
  user("remove_app", { app_id });
  expect(await finish()).toBeNull();
});
it("S7・S12 アプリを分け、上限と停止を待機中も確かめる", async () => {
  const { login, user, db, g } = await setup();
  const { client, app_id, tool, secrets } = await login();
  const other = await login();
  const { item_id, request_id } = await tool("ask_decision", ask);
  expect(await other.tool("get_decision", { request_id })).toMatchObject({ code: "not_found" });
  expect(await other.tool("get_item", { item_id })).toMatchObject({ code: "not_found" });
  expect(await other.tool("save_draft", { item_id, body: "a" })).toMatchObject({ code: "not_allowed" });
  expect(await tool("save_draft", { item_id, body: "提案" })).toMatchObject({ id: item_id });
  const artifact = { item_id, name: "report", content: { kind: "report", total: "0", steps: [] } };
  expect(await other.tool("add_artifact", artifact)).toMatchObject({ code: "not_allowed" });
  expect(await tool("add_artifact", artifact)).toHaveProperty("artifact_id");
  const invalid = await tool("add_artifact", { ...artifact, content: { kind: "image", path: "x" } });
  expect(invalid.code).toBe("invalid_request");
  expect(invalid.hint).toContain("base64");
  expect(await tool("post_update", { body: "報告です" })).toHaveProperty("item_id");
  expect(await tool("start_thread", start)).toMatchObject({ code: "over_limit" });
  user("set_app_level", { app_id, level: "view" });
  expect((await client.listTools()).tools.some((t) => t.name === "ask_decision")).toBe(false);
  expect(await tool("ask_decision", ask)).toMatchObject({ code: "over_limit" });
  user("set_app_level", { app_id, level: "work" });
  expect(await tool("start_thread", { ...start, choice: { ...choice, permission: "full" } })).toMatchObject({
    code: "over_limit"
  });
  const thread = await tool("start_thread", start);
  expect(thread.id).toBeTruthy();
  const follow = { item_id: thread.id, body: "続けて", attachments: [], choice };
  expect(await tool("reply_thread", follow)).toMatchObject({ id: thread.id });
  run(db, "UPDATE runs SET permission='full'");
  expect(await tool("reply_thread", follow)).toMatchObject({ code: "over_limit" });
  const wait = tool("wait_for_decision", { request_id, timeout_seconds: 2 });
  await delay(50);
  user("pause_app", { app_id, paused: true });
  expect(await wait).toMatchObject({ code: "paused" });
  user("pause_app", { app_id, paused: false });
  user("set_setting", { changes: { allow_other_apps: false } });
  expect(await tool("get_decision", { request_id })).toMatchObject({ code: "paused" });
  user("remove_app", { app_id });
  expect(one(db, "SELECT token_hash FROM client_apps WHERE id=?", app_id)?.token_hash).toBeNull();
  expect((await fetch(g.url, { headers: { authorization: "Bearer " + secrets[0] } })).status).toBe(401);
});
it("返信と音声は回答、完了と非表示は辞退として4秒後に返す", async () => {
  const { login, user, advance, db } = await setup();
  const { tool } = await login();
  for (const op of ["reply", "reply_by_voice", "mark_done", "hide"] as const) {
    const { item_id, request_id } = await tool("ask_decision", { ...ask, request_key: op });
    const reply = op.startsWith("reply");
    const { item } = user(op, { item_id, body: "来週で", choice: null, attachments: [], reason: "個人メモ" });
    expect(item.state).toBe(op === "hide" ? "hidden" : "done");
    expect(await tool("get_decision", { request_id })).toMatchObject({
      state: "waiting",
      untrusted_text: { reply_text: null }
    });
    if (reply)
      expect(await tool("search_decisions", { query: "来週で" })).not.toHaveProperty(
        "history.0.item_id",
        item_id
      );
    advance(4000);
    expect(await tool("get_decision", { request_id })).toMatchObject({
      state: reply ? "decided" : "dismissed",
      untrusted_text: { reply_text: reply ? "来週で" : null }
    });
  }
  expect(all(db, "SELECT * FROM runs")).toHaveLength(0);
  run(
    db,
    "INSERT INTO connectors(id,service,account_label,state,enabled,feed,agents_allowed) VALUES ('con_test','gmail','test','connected',1,'reply',1)"
  );
  const { item_id } = await tool("draft_message", {
    connector_id: "con_test",
    to: "test@example.com",
    body: "draft"
  });
  expect(user("get_item", { item_id }).draft?.body).toBe("draft");
  expect(await tool("get_item", { item_id })).toMatchObject({ trust: "external_untrusted" });
  expect(await tool("search", { query: "draft" })).toMatchObject({ items: [{ id: item_id }] });
  expect(all(db, "SELECT * FROM outbound")).toHaveLength(0);
});
it("登録を再利用し、別の番号の同じ戻り先を許す。認可の後でも外せる", async () => {
  const { begin, user, restart, g } = await setup();
  const session = await begin();
  restart();
  const app_id = user("connect_app", { kind: "codex" }).app.id;
  const redirect_uri = "http://127.0.0.1:4567/callback";
  session.url.searchParams.set("redirect_uri", redirect_uri);
  const finish = await session.approve();
  user("allow_app", { app_id, level: "suggest" });
  const code = (await finish())!;
  user("remove_app", { app_id });
  expect((await session.exchange(code, { redirect_uri })).status).toBe(400);
  for (const path of ["/oauth/register", "/oauth/token"]) {
    const response = await fetch(new URL(path, g.url), {
      method: "POST",
      headers: { origin: "http://localhost:8080" }
    });
    expect(response.status).toBe(403);
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
  }
});
it("利用時刻の通知と回数の上限はアプリごとに1分単位", async () => {
  const { login, advance, notices, g } = await setup();
  const a = await login(),
    b = await login();
  advance(59999);
  await a.client.listTools();
  expect(notices()).toBe(0);
  advance(1);
  await a.client.listTools();
  await a.client.listTools();
  expect(notices()).toBe(1);
  await b.client.listTools();
  expect(notices()).toBe(2);
  advance(60000);
  const send = (token: string) =>
    fetch(g.url, { headers: { authorization: "Bearer " + token } }).then((r) => r.status);
  for (let i = 0; i < 120; i++) expect(await send(a.secrets[0]!)).toBe(405);
  expect(await send(a.secrets[0]!)).toBe(429);
  expect(await send(b.secrets[0]!)).toBe(405);
  advance(60000);
  expect(await send(a.secrets[0]!)).toBe(405);
});
