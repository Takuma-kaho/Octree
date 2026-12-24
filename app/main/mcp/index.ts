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
import { one, type Db } from "../db";
import type { Identity } from "../db/access";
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
    if (schema.required) schema.required = schema.required.filter((k) => k !== "item_id");
    if (paged.has(name) && schema.properties)
      schema.properties.cursor = { type: "string", pattern: "^[0-9]{1,9}$" };
    return [ToolSchema.parse({ name, description: def.about, inputSchema: schema })];
  });
}
interface Grant {
  digest: Buffer;
  times: number[];
  stop: AbortController;
}
export async function openGateway({ call, db, port = 7425, routes = [] }: Options): Promise<Gateway> {
  const keys = new Map<string, Grant>();
  const tools = toolsFor("work");
  const available = new Set(tools.map((t) => t.name));
  function revoke(id: string) {
    keys.get(id)?.stop.abort();
    keys.delete(id);
  }
  async function invoke(name: OpName, args: Record<string, unknown>, id: string, signal: AbortSignal) {
    const actor = { actor: "agent", id } as const;
    const item = one(db, "SELECT item_id FROM runs WHERE id=? AND state IN ('working','waiting_user')", id);
    if (!item) return result(error("not_allowed"), true);
    const input = { ...args };
    delete input.op_id;
    if ("item_id" in OPS[name].input.shape && input.item_id === undefined) input.item_id = item.item_id;
    const offset = paged.has(name) ? Number(input.cursor ?? 0) : 0;
    if (!Number.isSafeInteger(offset) || offset < 0) return result(error("invalid_request"), true);
    const parsed = OPS[name].input.safeParse(input);
    if (!parsed.success)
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
      if (signal.aborted) return result(error("paused"), true);
      const reply = await call(name, parsed.data, actor);
      if (!reply.ok) return result(error(reply.error.code), true);
      const data = present(db, id, name, reply.value, offset, input);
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
    if (!token || req.headersDistinct.authorization?.length !== 1) return res.writeHead(401).end();
    const digest = hash(token);
    const match = [...keys].find(([, grant]) => timingSafeEqual(grant.digest, digest));
    if (!match) return res.writeHead(401).end();
    const [id, grant] = match;
    const now = Date.now();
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
    if (grant.stop.signal.aborted) return res.writeHead(401).end();
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
    if (!body || typeof body !== "object" || Array.isArray(body) || JSON.stringify(body).includes(token))
      return res.writeHead(400).end();
    // 呼び出しごとに独立させ、別の作業とのセッションの共有を避ける。
    const server = new Server({ name: "octree", version: "0.1.0" }, { capabilities: { tools: {} } });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    });
    const disconnected = new AbortController();
    res.once("close", () => {
      disconnected.abort();
      void server.close().catch(() => undefined);
    });
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      if (!isOpName(params.name)) return result(error("invalid_request"), true);
      if (!available.has(params.name)) return result(error("human_only"), true);
      try {
        return await invoke(
          params.name,
          params.arguments ?? {},
          id,
          AbortSignal.any([grant.stop.signal, disconnected.signal])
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
