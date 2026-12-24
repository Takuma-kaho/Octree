import { once } from "node:events";
import type { ServerResponse } from "node:http";
import type { Route } from "../mcp";
import { challenge } from "./oauth";
import { safeUrl } from "../engines/mcp-config";

export interface Target {
  id: string;
  address: string;
  ref: string;
  token: string;
}
const limit = 10 * 1024 * 1024;
const headers = ["mcp-session-id", "mcp-protocol-version", "accept", "last-event-id"];
function error(res: ServerResponse, id: unknown, message: string) {
  res
    .writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }));
}
// 鍵がチャンクをまたいで返された場合も、末尾の一致した部分だけ保留する。
async function stream(res: ServerResponse, response: Response, token: string, signal: AbortSignal) {
  const decoder = new TextDecoder();
  let tail = "";
  let size = 0;
  const body = response.body;
  if (body)
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > limit) throw Error();
      const text = (tail + decoder.decode(chunk, { stream: true })).replaceAll(token, "[redacted]");
      let n = Math.min(token.length - 1, text.length);
      while (n > 0 && !text.endsWith(token.slice(0, n))) n--;
      tail = text.slice(text.length - n);
      if (text.length > n && !res.write(text.slice(0, text.length - n))) await once(res, "drain", { signal });
    }
  res.end(tail + decoder.decode());
}
export function relay(
  get: (id: string) => Target | null,
  refresh: (target: Target, force: boolean) => Promise<Target | null>,
  expired: (target: Target) => void,
  lifetime: (id: string) => AbortSignal
): Route {
  return {
    matches: (path) => path.startsWith("/servers/"),
    async handle(req, res, { caller, origin }) {
      const id = new URL(req.url!, origin).pathname.slice("/servers/".length);
      if (
        caller?.actor !== "agent" ||
        req.headers.origin !== undefined ||
        req.headersDistinct.authorization?.length !== 1
      ) {
        res.writeHead(403).end();
        return;
      }
      const method = req.method!;
      if (!["POST", "GET", "DELETE"].includes(method)) {
        res.writeHead(405).end();
        return;
      }
      const controller = new AbortController();

      res.once("close", () => controller.abort());
      let rpcId: unknown = null;
      try {
        let target = get(id);
        if (!target) {
          res.writeHead(404).end();
          return;
        }
        const signal = AbortSignal.any([controller.signal, lifetime(id)]);
        if (Number(req.headers["content-length"]) > limit) {
          req.resume();
          res.writeHead(413).end();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          const bytes = chunk as Buffer;
          size += bytes.length;
          if (size > limit) {
            req.resume();
            res.writeHead(413).end();
            return;
          }
          chunks.push(bytes);
        }
        const body = Buffer.concat(chunks).toString();
        const outgoing = new Headers();
        for (const name of headers) {
          const value = req.headers[name];
          if (typeof value === "string") outgoing.set(name, value);
        }
        const work = req.headers.authorization!.slice(7);
        if (method === "POST") {
          const json: unknown = JSON.parse(body);
          if (
            json &&
            typeof json === "object" &&
            "id" in json &&
            (typeof json.id === "string" || typeof json.id === "number")
          )
            rpcId = json.id;
          if (body.includes(work) || JSON.stringify(json).includes(work)) {
            res.writeHead(400).end();
            return;
          }
          outgoing.set("content-type", "application/json");
        }
        if ([...outgoing.values()].some((v) => v.includes(work))) {
          res.writeHead(400).end();
          return;
        }
        const again = () => error(res, rpcId, "Sign in again to this MCP server in Octree Settings.");
        const send = (t: Target) => {
          outgoing.set("authorization", "Bearer " + t.token);
          return fetch(safeUrl(t.address), {
            method,
            signal,
            redirect: "error",
            headers: outgoing,
            ...(method === "POST" ? { body } : {})
          });
        };
        const original = target.ref;
        target = await refresh(target, false);
        if (!target) return again();
        let response = await send(target);
        if (challenge(response)) {
          await response.body?.cancel();
          if (target.ref !== original) {
            expired(target);
            return again();
          }
          target = await refresh(target, true);
          if (!target) return again();
          response = await send(target);
          if (challenge(response)) {
            await response.body?.cancel();
            expired(target);
            return again();
          }
        }
        if (!response.ok) {
          await response.body?.cancel();
          res.writeHead(response.status).end();
          return;
        }
        for (const name of ["content-type", "mcp-session-id", "mcp-protocol-version", "last-event-id"]) {
          const value = response.headers.get(name);
          if (value && !value.includes(target.token)) res.setHeader(name, value);
        }
        res.writeHead(response.status);
        res.flushHeaders();
        await stream(res, response, target.token, signal);
      } catch {
        if (res.headersSent) res.destroy();
        else error(res, rpcId, "Unable to reach the MCP server. Check Octree Settings.");
      }
    }
  };
}
