import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ToolSchema,
  type Tool
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { AppLevel } from "@shared/codes";
import { OPS, isOpName, type OpReply, type OpName } from "@shared/ops";
import type { OctreeEvent } from "@shared/events";
import { hasChat, outsideAttachment } from "../ops/attachments";
import { clientApps } from "../db/world";
import { all, run as execute, one, type Db } from "../db";
import { identify, type Identity } from "../db/access";
import type { Gateway } from "../engines/types";
import { error, MAX_BYTES, present, result } from "./results";

// 同じ番号で受ける、MCP のほかの道（ログイン、MCP サーバーの中継）。Host の確認は済んでいる
export interface Route {
  matches(path: string): boolean;
  handle(
    req: IncomingMessage,
    res: ServerResponse,
    at: { origin: string; caller: Identity | null }
  ): Promise<void>;
}
interface Options {
  routes?: Route[];
  db: Db;
  call: (name: string, raw: unknown, identity: Identity) => OpReply | Promise<OpReply>;
  clock?: () => number;
  emit?: (event: OctreeEvent) => void;
  port?: number;
}
const hash = (key: string) => createHash("sha256").update(key).digest();
const local = "127.0.0.1";
const paged = new Set(["list_projects", "list_rules", "get_item", "search"]);
export function toolsFor(level: AppLevel): Tool[] {
  return Object.entries(OPS).flatMap(([name, def]) => {
    const min = def.callers.ai;
    if (!min || AppLevel.options.indexOf(min) > AppLevel.options.indexOf(level)) return [];
    const schema = z.toJSONSchema(def.input, { io: "input", target: "draft-7" });
    if (schema.properties?.attachments)
      schema.properties.attachments = z.toJSONSchema(outsideAttachment.array(), {
        io: "input",
        target: "draft-7"
      });
    if (schema.required) schema.required = schema.required.filter((k) => k !== "item_id");
    if (paged.has(name) && schema.properties)
      schema.properties.cursor = { type: "string", pattern: "^[0-9]{1,9}$" };
    // エンジンが、読むだけの道具や、Octree の中で済む道具まで、1回ずつ審査しないように
    const annotations =
      def.effect === "read"
        ? { readOnlyHint: true, openWorldHint: false }
        : def.effect === "reversible" && name !== "open_pull_request"
          ? { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
          : undefined;
    return [ToolSchema.parse({ name, description: def.about, inputSchema: schema, annotations })];
  });
}
const Content = z.object({ kind: z.string(), path: z.unknown(), pages: z.unknown() }).partial();
const byPath = (args: Record<string, unknown>) =>
  [args, ...(Array.isArray(args.artifacts) ? (args.artifacts as unknown[]) : [])].some((a) => {
    const content = z.object({ content: Content }).safeParse(a).data?.content;
    return content?.path !== undefined || content?.pages !== undefined;
  });
interface Grant {
  digest: Buffer;
  times: number[];
  stop: AbortController;
}
export async function openGateway({
  call,
  db,
  clock = Date.now,
  emit,
  port = 7425,
  routes = []
}: Options): Promise<Gateway> {
  const keys = new Map<string, Grant>();
  const apps = new Map<string, Grant>();
  const tools = toolsFor("work");
  // 予定の案と PR は、Octree のスレッドの中でだけ出せる
  const forApps = (level: AppLevel) =>
    toolsFor(level).filter((t) => t.name !== "propose_event" && t.name !== "open_pull_request");
  const lists = { view: forApps("view"), suggest: forApps("suggest"), work: forApps("work") };
  const available = new Set(tools.map((t) => t.name));
  function revoke(id: string) {
    keys.get(id)?.stop.abort();
    keys.delete(id);
  }
  async function invoke(
    name: OpName,
    args: Record<string, unknown>,
    id: string,
    signal: AbortSignal,
    app: boolean
  ) {
    const actor: Identity = { actor: app ? "other_app" : "agent", id };
    // ほかのアプリには作業のフォルダがない。差分のファイル名（files[].path）は、ただの文なので通す
    if (app && name === "open_pull_request") return result(error("not_allowed"), true);
    if (app && byPath(args))
      return result(
        error("invalid_request", "Use base64 for images. External apps cannot supply paths."),
        true
      );
    const item = app
      ? null
      : one(db, "SELECT item_id FROM runs WHERE id=? AND state IN ('working','waiting_user')", id);
    if (!app && !item) return result(error("not_allowed"), true);
    const input = { ...args };
    delete input.op_id;
    if (item && "item_id" in OPS[name].input.shape && input.item_id === undefined)
      input.item_id = item.item_id;
    const offset = paged.has(name) ? Number(input.cursor ?? 0) : 0;
    if (!Number.isSafeInteger(offset) || offset < 0) return result(error("invalid_request"), true);
    const parsed = OPS[name].input.safeParse(input);
    if (!parsed.success || hasChat(input))
      return result(
        error(
          "invalid_request",
          name === "ask_decision" ? "A question and at least two options are required." : undefined
        ),
        true
      );
    const until =
      Date.now() +
      (name === "wait_for_decision" ? OPS.wait_for_decision.input.parse(input).timeout_seconds * 1000 : 0);
    for (;;) {
      if (signal.aborted || (app && !identify(db, actor))) return result(error("paused"), true);
      const reply = await call(name, parsed.data, actor);
      // 予定の案と PR は直し方も渡す
      if (!reply.ok)
        return result(
          error(
            reply.error.code,
            name === "propose_event" || name === "open_pull_request" ? reply.error.hint : undefined
          ),
          true
        );
      const data = present(db, id, name, reply.value, offset, input, actor, clock());
      const left = until - Date.now();
      if (name !== "wait_for_decision" || !("state" in data) || data.state !== "waiting" || left <= 0)
        return result(data);
      await delay(Math.min(left, 200), undefined, { signal }).catch(() => undefined);
    }
  }
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const { host, origin, authorization } = req.headers;
    if (
      req.headersDistinct.host?.length !== 1 ||
      !(host === local + ":" + port || host === "localhost:" + port)
    )
      return res.writeHead(403).end();
    const token = authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
    const path = new URL(req.url ?? "/", "http://" + host).pathname;
    const route = routes.find((r) => r.matches(path));
    if (route) {
      const digest = token ? hash(token) : null;
      const run = digest && [...keys].find(([, grant]) => timingSafeEqual(grant.digest, digest));
      return route.handle(req, res, {
        origin: "http://" + host,
        caller: run ? { actor: "agent", id: run[0] } : null
      });
    }
    if (req.url !== "/mcp" || origin !== undefined) return res.writeHead(403).end();
    res.setHeader("Cache-Control", "no-store");
    const unauthorized = () =>
      res
        .writeHead(401, {
          "WWW-Authenticate":
            'Bearer resource_metadata="http://' + host + '/.well-known/oauth-protected-resource/mcp"'
        })
        .end();
    if (!token || req.headersDistinct.authorization?.length !== 1) return unauthorized();
    const digest = hash(token);
    const match = [...keys].find(([, grant]) => timingSafeEqual(grant.digest, digest));
    let active = match;
    if (!active) {
      const row = all(
        db,
        "SELECT id,token_hash FROM client_apps WHERE token_hash IS NOT NULL AND deleted_at IS NULL"
      ).find((r) => {
        const saved = Buffer.from(String(r.token_hash), "hex");
        return saved.length === digest.length && timingSafeEqual(saved, digest);
      });
      if (!row) return unauthorized();
      const id = String(row.id);
      const prior = apps.get(id);
      if (prior && !timingSafeEqual(prior.digest, digest)) prior.stop.abort();
      const grant =
        prior && !prior.stop.signal.aborted
          ? prior
          : { digest, times: prior?.times ?? [], stop: new AbortController() };
      apps.set(id, grant);
      active = [id, grant];
    }
    const [id, grant] = active;
    const now = clock();
    grant.times = grant.times.filter((t) => now - t < 60000);
    if (grant.times.length >= 120)
      return res
        .writeHead(429, { "Content-Type": "application/json", "Retry-After": "60" })
        .end(JSON.stringify(error("busy")));
    grant.times.push(now);
    if (req.method !== "POST") return res.writeHead(405, { Allow: "POST" }).end();
    const tooLarge = () => {
      req.resume();
      return res
        .writeHead(413, { "Content-Type": "application/json" })
        .end(JSON.stringify(error("too_large")));
    };
    if (Number(req.headers["content-length"]) > MAX_BYTES) return tooLarge();
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const bytes = chunk as Buffer;
      size += bytes.length;
      if (size > MAX_BYTES) return tooLarge();
      chunks.push(bytes);
    }
    if (grant.stop.signal.aborted) return unauthorized();
    if (!match) {
      const row = one(db, "SELECT token_hash FROM client_apps WHERE id=? AND deleted_at IS NULL", id);
      const saved = Buffer.from(String(row?.token_hash), "hex");
      if (saved.length !== digest.length || !timingSafeEqual(saved, digest)) return unauthorized();
    }
    const caller = match ? null : identify(db, { actor: "other_app", id });
    if (caller?.actor === "other_app") {
      const used = clock();
      if (
        execute(
          db,
          "UPDATE client_apps SET last_used_at=? WHERE id=? AND (last_used_at IS NULL OR last_used_at<=?)",
          used,
          id,
          used - 60000
        ).changes
      )
        emit?.({ type: "world.changed", lists: { client_apps: clientApps(db) } });
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
    if (!body || typeof body !== "object" || Array.isArray(body) || JSON.stringify(body).includes(token))
      return res.writeHead(400).end();
    // 呼び出しごとに独立させ、別の作業とのセッションの共有を避ける。
    const server = new Server({ name: "octree", version: "0.2.0" }, { capabilities: { tools: {} } });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    });
    const disconnected = new AbortController();
    res.once("close", () => {
      disconnected.abort();
      void server.close().catch(() => undefined);
    });
    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: match ? tools : caller?.actor === "other_app" ? lists[caller.level] : []
    }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      if (!match && !caller) return result(error("paused"), true);
      if (!isOpName(params.name)) return result(error("invalid_request"), true);
      if (!available.has(params.name)) return result(error("human_only"), true);
      try {
        return await invoke(
          params.name,
          params.arguments ?? {},
          id,
          AbortSignal.any([grant.stop.signal, disconnected.signal]),
          !match
        );
      } catch {
        return result(error("busy"), true);
      }
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }
  const http = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    });
  });
  for (;;) {
    try {
      http.listen(port, local);
      await once(http, "listening");
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE" || port >= 65535) throw e;
      port++;
    }
  }
  const address = http.address();
  if (!address || typeof address === "string") throw Error("受け付け口を開けません");
  port = address.port;
  return {
    url: "http://" + local + ":" + port + "/mcp",
    issue(id) {
      const key = randomBytes(32).toString("base64url");
      const times = keys.get(id)?.times ?? [];
      revoke(id);
      keys.set(id, { digest: hash(key), times, stop: new AbortController() });
      return key;
    },
    revoke,
    async close() {
      for (const id of keys.keys()) revoke(id);
      const closed = once(http, "close");
      http.close();
      http.closeAllConnections();
      await closed;
    }
  };
}
