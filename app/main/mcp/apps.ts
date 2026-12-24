import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { z } from "zod";
import type { OpReply } from "@shared/ops";
import { all, one, run, type Db } from "../db";
import type { Identity } from "../db/access";
import { getSettings } from "../db/settings";
import type { Secrets } from "../engines/mcp-config";
import { page, pageHeaders } from "./page";
import type { Route } from ".";

export interface AppRoutes {
  db: Db;
  clock: () => number;
  secrets?: Secrets;
  call: (name: string, raw: unknown, identity: Identity) => OpReply | Promise<OpReply>;
}
const cursor = "cursor://anysphere.cursor-mcp/oauth/callback";
const cloud = "https://www.cursor.com/agents/mcp/oauth/callback";
const random = () => randomBytes(32).toString("base64url");
const digest = (s: string) => createHash("sha256").update(s).digest();
const equal = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
function loopback(s: string) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?(?:\/[^#\\\s]*)?$/.test(s) || !URL.canParse(s))
    return null;
  return s.replace(/^(http:\/\/[^/]+?):\d+(?=\/|$)/, "$1");
}
const registration = z.object({
  client_name: z.string().max(128).default(""),
  redirect_uris: z
    .array(
      z
        .string()
        .max(512)
        .refine((s) => s === cursor || s === cloud || !!loopback(s))
    )
    .min(1)
    .max(8),
  token_endpoint_auth_method: z.literal("none").default("none")
});
function kind(name: string) {
  if (/cursor/i.test(name)) return "cursor";
  if (/codex/i.test(name)) return "codex";
  if (/opencode/i.test(name)) return "opencode";
  if (/claude.*code/i.test(name)) return "claude_code";
  if (/claude|mcp-remote/i.test(name)) return "claude_desktop";
  return "other";
}
async function body(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const bytes = chunk as Buffer;
    if ((size += bytes.length) > 16384) {
      req.resume();
      throw Error("invalid_request");
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString();
}
interface Login {
  origin: string;
  app: string;
  until: number;
  redirect: string;
  client: string;
  challenge: string;
  state: string | null;
}
const metadata =
  /^\/\.well-known\/(oauth-protected-resource|oauth-authorization-server|openid-configuration)(\/mcp)?$|^\/mcp\/\.well-known\/openid-configuration$/;
const unique = (p: URLSearchParams) => new Set(p.keys()).size === p.size;
export function appRoutes({ db, clock, call, secrets }: AppRoutes): Route[] {
  const waiting = new Map<string, Login>();
  const codes = new Map<string, Login>();
  // 登録内容は相手が持つ。保存するのは署名用の鍵1個だけ。
  let key: string | undefined;
  function sign(data: string) {
    if (!key) {
      const ref = "key_00000000-0000-4000-8000-000000000001";
      if (!secrets) key = random();
      else
        try {
          key = secrets.get(ref);
        } catch {
          const fresh = random();
          secrets.put(ref, fresh);
          key = fresh;
        }
    }
    return createHmac("sha256", key).update(data).digest("base64url");
  }
  function registered(client: string, redirect: string) {
    const [data, signature, ...extra] = client.split(".");
    if (!data || data.length > 4096 || !signature || extra.length || !equal(sign(data), signature)) return;
    const info = registration.parse(JSON.parse(Buffer.from(data, "base64url").toString()));
    const local = loopback(redirect);
    if (info.redirect_uris.some((s) => (local ? loopback(s) === local : s === cursor && redirect === cursor)))
      return info;
  }
  return [
    {
      matches: (path) =>
        metadata.test(path) ||
        ["/oauth/register", "/oauth/authorize", "/oauth/status", "/oauth/token"].includes(path),
      async handle(req, res, { origin }) {
        res.setHeader("Cache-Control", "no-store");
        const url = new URL(req.url!, origin);
        const path = url.pathname,
          resource = origin + "/mcp";
        const json = (value: unknown, status = 200) => {
          res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
        };
        const bad = (error = "invalid_request") => json({ error }, 400);
        const language = getSettings(db).language;
        const refuse = () => {
          res.writeHead(400, pageHeaders()).end(page("refused", language, ""));
        };
        const now = clock();
        for (const map of [waiting, codes]) for (const [id, l] of map) if (l.until <= now) map.delete(id);
        if (metadata.test(path)) {
          if (req.method !== "GET") {
            res.writeHead(405, { Allow: "GET" }).end();
            return;
          }
          if (path.includes("protected-resource"))
            return json({ resource, authorization_servers: [origin], bearer_methods_supported: ["header"] });
          return json({
            issuer: origin,
            authorization_endpoint: origin + "/oauth/authorize",
            registration_endpoint: origin + "/oauth/register",
            token_endpoint: origin + "/oauth/token",
            response_types_supported: ["code"],
            grant_types_supported: ["authorization_code"],
            token_endpoint_auth_methods_supported: ["none"],
            code_challenge_methods_supported: ["S256"],
            authorization_response_iss_parameter_supported: true
          });
        }
        if (path === "/oauth/status") {
          if (
            req.method !== "POST" ||
            req.headers.origin !== origin ||
            req.headers["x-octree"] !== "status"
          ) {
            res.writeHead(403).end();
            return;
          }
          const ticket = await body(req);
          const id = [...waiting.keys()].find((key) => equal(key, ticket));
          if (!id) return json({ refused: true });
          const l = waiting.get(id);
          if (!l || l.origin !== origin || l.until <= clock()) return json({ refused: true });
          const row = one(
            db,
            "SELECT connected_at FROM client_apps WHERE id=? AND enabled AND deleted_at IS NULL",
            l.app
          );
          if (row?.connected_at === null) return json({ waiting: true });
          waiting.delete(id);
          if (!row || !getSettings(db).allow_other_apps) return json({ refused: true });
          const code = random();
          codes.set(code, { ...l, until: clock() + 60000 });
          const next = new URL(l.redirect);
          next.searchParams.set("code", code);
          next.searchParams.set("iss", origin);
          if (l.state !== null) next.searchParams.set("state", l.state);
          return json({ redirect: next.href });
        }
        if (path === "/oauth/authorize") {
          const p = url.searchParams;
          const client = p.get("client_id") ?? "",
            redirect = p.get("redirect_uri") ?? "",
            challenge = p.get("code_challenge") ?? "";
          if (
            req.method !== "GET" ||
            !unique(p) ||
            p.get("response_type") !== "code" ||
            (p.get("resource") ?? resource) !== resource ||
            p.get("code_challenge_method") !== "S256" ||
            !/^[-\w]{43}$/.test(challenge) ||
            !getSettings(db).allow_other_apps
          )
            return refuse();
          const info = registered(client, redirect);
          if (!info) return refuse();
          const rows = all(
            db,
            "SELECT id,kind,name,key_expires_at FROM client_apps WHERE enabled AND deleted_at IS NULL AND connected_at IS NULL AND asked_at IS NULL AND key_expires_at>? ORDER BY sort",
            now
          );
          const row =
            rows.find((r) => r.kind === kind(info.client_name)) ?? (rows.length === 1 ? rows[0] : undefined);
          if (!row || (redirect === cursor && row.kind !== "cursor") || waiting.size + codes.size >= 128)
            return refuse();
          const app = String(row.id);
          const asked = await call("app_asked", { app_id: app }, { actor: "system" });
          if (!asked.ok) return refuse();
          const id = random(),
            nonce = random(),
            name = String(row.name);
          waiting.set(id, {
            origin,
            app,
            client,
            redirect,
            challenge,
            state: p.get("state"),
            until: Number(row.key_expires_at)
          });
          const html = (state: "done" | "refused") =>
            JSON.stringify(page(state, language, name)).replaceAll("<", "\\u003c");
          const code = `function show(html){document.open();document.write(html);document.close()}
 async function poll(){
 try{
 const r=await fetch("/oauth/status",{method:"POST",headers:{"X-Octree":"status"},body:"${id}"});
 const data=await r.json();
 if(data.waiting)return setTimeout(poll,1000);
 if(data.redirect){location.replace(data.redirect);if(data.redirect.startsWith("cursor:"))show(${html("done")});return}
 }catch{}
 show(${html("refused")})
 }
 setTimeout(poll,1000);`;
          res
            .writeHead(200, { ...pageHeaders(nonce), "Referrer-Policy": "same-origin" })
            .end(page("waiting", language, name, { nonce, code }));
          return;
        }
        if (req.method !== "POST" || req.headers.origin !== undefined) {
          res.writeHead(403).end();
          return;
        }
        const mime = req.headers["content-type"]?.split(";")[0]?.trim();
        if (path === "/oauth/register") {
          if (mime !== "application/json") return bad();
          try {
            const info = registration.parse(JSON.parse(await body(req)));
            const data = Buffer.from(JSON.stringify(info)).toString("base64url");
            if (data.length > 4096) return bad("invalid_client_metadata");
            return json(
              {
                ...info,
                client_id: data + "." + sign(data),
                grant_types: ["authorization_code"],
                response_types: ["code"]
              },
              201
            );
          } catch {
            return bad("invalid_client_metadata");
          }
        }
        if (mime !== "application/x-www-form-urlencoded") return bad();
        const p = new URLSearchParams(await body(req));
        const supplied = p.get("code") ?? "",
          verifier = p.get("code_verifier") ?? "";
        const match = [...codes].find(([code]) => equal(code, supplied));
        if (!match) return bad("invalid_grant");
        const [code, l] = match;
        codes.delete(code);
        if (
          !unique(p) ||
          l.origin !== origin ||
          l.until <= clock() ||
          (p.get("resource") ?? resource) !== resource ||
          p.get("grant_type") !== "authorization_code" ||
          !equal(p.get("client_id") ?? "", l.client) ||
          p.get("redirect_uri") !== l.redirect ||
          !/^[-\w.~]{43,128}$/.test(verifier) ||
          !equal(digest(verifier).toString("base64url"), l.challenge) ||
          !getSettings(db).allow_other_apps
        )
          return bad("invalid_grant");
        const token = random();
        if (
          !run(
            db,
            "UPDATE client_apps SET token_hash=? WHERE id=? AND enabled AND connected_at IS NOT NULL AND deleted_at IS NULL",
            digest(token).toString("hex"),
            l.app
          ).changes
        )
          return bad("invalid_grant");
        json({ access_token: token, token_type: "Bearer" });
      }
    }
  ];
}
