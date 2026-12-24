import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createBackend } from "../../app/main/ops/entry";
import { services } from "../../app/main/ops/services";
import { openGateway } from "../../app/main/mcp";
import { createEngineHost } from "../../app/main/engines/host";
import { secretFiles } from "../../app/main/engines/mcp-config";
import { servers } from "../../app/main/engines/runtime-prompt";
import { all, one } from "../../app/main/db";

async function listen(handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  const http = createServer((req, res) => {
    void handler(req, res).catch(() => res.writeHead(500).end());
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  onTestFinished(() => {
    http.close();
    http.closeAllConnections();
  });
  const at = http.address();
  if (!at || typeof at === "string") throw Error();
  return "http://127.0.0.1:" + at.port;
}
async function body(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString();
}
async function setup() {
  const root = mkdtempSync(join(tmpdir(), "mcp-test-"));
  const secrets = secretFiles(root, {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => b.reverse().toString()
  });
  const events: unknown[] = [];
  const opened: URL[] = [];
  const clock = { now: Date.now() };
  const config = {
    refresh: 0,
    wrong: false,
    redirect: false,
    redirects: 0,
    deny: false,
    register: true,
    issuer: true,
    public: false,
    cut: false,
    offline: false
  };
  const seen: IncomingMessage["headers"][] = [];
  let address = "";
  const issuer = await listen(async (req, res) => {
    function json(value: unknown) {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(value));
    }
    if (req.url === "/.well-known/oauth-authorization-server")
      return json({
        issuer: config.issuer ? issuer : issuer + "/wrong",
        authorization_endpoint: issuer + "/authorize",
        token_endpoint: issuer + "/token",
        registration_endpoint: config.register ? issuer + "/register" : undefined,
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"]
      });
    if (req.url === "/register") {
      const client = JSON.parse(await body(req)) as { client_name: string };
      if (client.client_name !== "Octree") throw Error();
      return json({ ...client, client_id: "client" });
    }
    if (req.url === "/token") {
      if (config.cut) return void req.destroy();
      const params = new URLSearchParams(await body(req));
      if (params.get("resource") !== address) throw Error();
      if (params.get("grant_type") === "refresh_token") {
        config.refresh++;
        if (config.deny || params.get("refresh_token") !== "refresh-private") {
          res.writeHead(400).end();
          return;
        }
      } else if (
        createHash("sha256").update(params.get("code_verifier")!).digest("base64url") !==
          opened.at(-1)?.searchParams.get("code_challenge") ||
        params.get("code") !== "private-code"
      )
        throw Error();
      return json({
        access_token: "private-access-" + config.refresh,
        token_type: "Bearer",
        refresh_token: "refresh-private",
        expires_in: 120
      });
    }
    config.redirects++;
    res.end();
  });
  const origin = await listen(async (req, res) => {
    if (req.url === "/metadata") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ resource: config.wrong ? issuer : address, authorization_servers: [issuer] }));
      return;
    }
    if (config.offline) {
      res.writeHead(503).end();
      return;
    }
    if (config.redirect) {
      res.writeHead(307, { Location: issuer + "/trap" }).end();
      return;
    }
    seen.push(req.headers);
    if (
      !config.public &&
      req.headers.authorization !== "Bearer private-access-" + config.refresh &&
      req.headers.authorization !== "Bearer private-key"
    ) {
      res.writeHead(401, { "WWW-Authenticate": 'Bearer resource_metadata="' + origin + '/metadata"' }).end();
      return;
    }
    if (req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Mcp-Session-Id": "abc",
        "Set-Cookie": "private-cookie"
      });
      res.write("data: first\n\n");
      return;
    }
    if (req.method === "DELETE") {
      res.writeHead(204).end();
      return;
    }
    const input = JSON.parse(await body(req)) as { method: string };
    if (input.method === "initialize") {
      const server = new Server({ name: "Test", version: "1" }, { capabilities: {} });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true
      });
      res.once("close", () => {
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, input);
      return;
    }
    res.setHeader("content-type", "application/json");
    res.write('{"echo":"private-');
    res.end("access-" + config.refresh + '"}');
  });
  address = origin + "/mcp";
  const gateway = { url: "", issue: () => "", revoke: () => {}, close: () => Promise.resolve() };
  const b = createBackend({
    path: join(root, "app.db"),
    mode: "live",
    clock: () => clock.now,
    emit: (e) => events.push(e),
    dialogs: { openExternal: (url) => opened.push(new URL(url)), saveExport: () => join(root, "out.zip") },
    live: {
      gateway,
      host: createEngineHost(),
      secrets,
      workspaces: {
        resolve: () => Promise.resolve(root),
        createCopy: () => Promise.resolve(null),
        removeCopy: () => Promise.resolve(false)
      }
    }
  });
  const gw = await openGateway({ db: b.db, call: b.call, port: 0, routes: services(b.db).servers!.routes });
  gateway.url = gw.url;
  onTestFinished(async () => {
    await gw.close();
    await b.close();
    rmSync(root, { recursive: true, force: true });
  });
  const input = { id: null, name: "Test", address, enabled: true, local: false, secret: null };
  expect(await b.call("save_mcp", input)).toMatchObject({ value: { server: { state: "needs_sign_in" } } });
  const id = String(one(b.db, "SELECT id FROM mcp_servers")?.id);
  const url = new URL("/servers/" + id, gw.url).href;
  const headers = {
    Authorization: "Bearer " + gw.issue("run"),
    Cookie: "blocked",
    "X-Other": "blocked",
    Accept: "application/json, text/event-stream",
    "Mcp-Session-Id": "abc",
    "MCP-Protocol-Version": "2025-06-18",
    "Last-Event-ID": "3"
  };
  const request = () =>
    fetch(url, { headers, method: "POST", body: JSON.stringify({ jsonrpc: "2.0", method: "test", id: 7 }) });
  const login = () => b.call("sign_in_mcp", { mcp_id: id });
  async function callback(index = 0, deny = false) {
    await vi.waitFor(() => expect(opened.length).toBeGreaterThan(index));
    const p = opened[index]!.searchParams;
    expect(p.get("resource")).toBe(address);
    expect(p.get("code_challenge_method")).toBe("S256");
    const next = new URL(p.get("redirect_uri")!);
    next.searchParams.set("state", p.get("state")!);
    next.searchParams.set(deny ? "error" : "code", deny ? "access_denied" : "private-code");
    return (await fetch(next)).text();
  }
  return {
    b,
    root,
    gw,
    clock,
    config,
    seen,
    events,
    id,
    url,
    input,
    headers,
    request,
    login,
    callback,
    opened
  };
}

it("別の認可サーバーで登録し、作業の鍵だけで中継・更新する", async () => {
  const { b, root, gw, clock, config, seen, events, id, url, headers, request, login, callback } =
    await setup();
  const result = login();
  expect(await callback()).toContain("Test connected");
  expect(await result).toMatchObject({ value: { server: { state: "signed_in" } } });
  expect(await callback()).toContain("Couldn’t connect");
  const entries = servers(b.db, gw.url, headers.Authorization.slice(7));
  expect(entries).toEqual([{ name: "Test", url, headers: { Authorization: headers.Authorization } }]);
  expect((await fetch(url)).status).toBe(403);
  clock.now += 100000;
  const replies = await Promise.all([request(), request(), request()]);
  expect(config.refresh).toBe(1);
  for (const reply of replies) expect(await reply.text()).toContain("[redacted]");
  expect(seen.at(-1)).toMatchObject({
    authorization: "Bearer private-access-1",
    "mcp-session-id": "abc",
    "last-event-id": "3",
    "mcp-protocol-version": "2025-06-18"
  });
  expect(seen.at(-1)?.cookie).toBeUndefined();
  expect(seen.at(-1)?.["x-other"]).toBeUndefined();
  const sse = await fetch(url, { headers });
  expect(sse.headers.get("set-cookie")).toBeNull();
  expect(sse.headers.get("mcp-session-id")).toBe("abc");
  const reader = sse.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: first\n\n");
  await reader.cancel();
  expect((await fetch(url, { method: "DELETE", headers })).status).toBe(204);
  const oldHeaders = { ...headers };
  headers.Authorization = "Bearer " + gw.issue("run");
  expect((await fetch(url, { headers: oldHeaders })).status).toBe(403);
  config.refresh++;
  await Promise.all([request(), request()]);
  expect(config.refresh).toBe(3);
  expect(readdirSync(join(root, "secrets"))).toHaveLength(1);
  await b.call("export_data", {});
  const exported = readFileSync(join(root, "out.zip"));
  for (const key of ["private-access", "refresh-private", "private-code"]) {
    expect(
      JSON.stringify([
        events,
        entries,
        result,
        all(b.db, "SELECT * FROM logs"),
        all(b.db, "SELECT * FROM mcp_servers")
      ])
    ).not.toContain(key);
    expect(exported.includes(key)).toBe(false);
  }
  config.deny = true;
  clock.now += 150000;
  expect(await (await request()).json()).toMatchObject({
    id: 7,
    error: { message: "Sign in again to this MCP server in Octree Settings." }
  });
  expect(events.at(-1)).toMatchObject({
    type: "world.changed",
    lists: { mcp_servers: [{ id, state: "needs_sign_in" }] }
  });
  expect(servers(b.db, gw.url)).toEqual([]);
});
it("拒否、やり直し、時間切れ、未対応の登録、違う相手を区別する", async () => {
  const { config, login, callback, clock } = await setup();
  const first = login();
  expect(await callback(0, true)).toContain("Couldn’t connect");
  expect(await first).toMatchObject({ error: { code: "auth_expired" } });
  const previous = login();
  const next = login();
  expect(await previous).toMatchObject({ error: { code: "timeout" } });
  clock.now += 601000;
  expect(await callback(1)).toContain("Couldn’t connect");
  expect(await next).toMatchObject({ error: { code: "timeout" } });
  config.wrong = true;
  expect(await login()).toMatchObject({ error: { code: "not_connected" } });
  config.wrong = false;
  config.issuer = false;
  expect(await login()).toMatchObject({ error: { code: "not_connected" } });
  config.issuer = true;
  config.register = false;
  expect(await login()).toMatchObject({ error: { code: "not_connected" } });
});
it("転送先には鍵を送らず、オフ・削除後は中継できない", async () => {
  const { b, root, id, config, request, input } = await setup();
  const save = { ...input, id, secret: "private-key" };
  expect(await b.call("save_mcp", save)).toMatchObject({ value: { server: { state: "signed_in" } } });
  config.redirect = true;
  expect(await (await request()).text()).not.toContain("private-key");
  expect(config.redirects).toBe(0);
  config.redirect = false;
  await b.call("save_mcp", { ...save, enabled: false });
  expect((await request()).status).toBe(404);
  b.call("delete_mcp", { mcp_id: id });
  expect((await request()).status).toBe(404);
  expect(readdirSync(join(root, "secrets"))).toHaveLength(0);
  config.offline = true;
  expect(await b.call("save_mcp", input)).toMatchObject({ value: { server: { state: "off" } } });
  config.offline = false;
  config.public = true;
  services(b.db).servers!.check();
  await vi.waitFor(() => expect(one(b.db, "SELECT state FROM mcp_servers")?.state).toBe("signed_in"));
  await b.call("save_mcp", { ...save, id: String(one(b.db, "SELECT id FROM mcp_servers")?.id) });
  expect(b.call("delete_all", {}).ok).toBe(true);
  expect(existsSync(join(root, "secrets"))).toBe(false);
});

it("ブラウザから戻らないまま閉じても待ち続けない", async () => {
  const { b, login, opened } = await setup();
  const waiting = login();
  await vi.waitFor(() => expect(opened).toHaveLength(1));
  await services(b.db).servers!.close();
  expect(await waiting).toMatchObject({ error: { code: "timeout" } });
});
it("網が切れているあいだに開いても、サインインと「使える」を残す", async () => {
  const { b, login, callback, config, clock, request } = await setup();
  const waiting = login();
  await callback();
  expect(await waiting).toMatchObject({ ok: true });
  clock.now += 150000;
  config.cut = true;
  services(b.db).servers!.check();
  await new Promise((done) => setTimeout(done, 100));
  expect(one(b.db, "SELECT state,auth FROM mcp_servers")).toMatchObject({
    state: "signed_in",
    auth: "oauth"
  });
  expect(await (await request()).text()).toContain("Unable to reach the MCP server");
  config.cut = false;
  expect(await (await request()).text()).not.toContain("Unable to reach");
  expect(config.refresh).toBe(1);
});
