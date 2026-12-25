import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { page, pageHeaders } from "../mcp/page";
import { fail, Failure } from "../ops/context";
import type { Screen } from ".";
import { RateLimited } from "./types";

interface Login {
  name: string;
  authorize: string;
  token: string;
  client_id: string;
  // 秘密を持てない種類（X の Native App）では、なし
  client_secret?: string;
  // 戻り先の番号まで登録するサービスで決めておく。なければ空いている番号
  port?: number;
  scopes: string[];
  extra?: Record<string, string>;
}
export interface Tokens {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}

export async function request(url: string, init: RequestInit) {
  const signal = AbortSignal.timeout(10000);
  try {
    const res = await fetch(url, {
      ...init,
      redirect: "error",
      signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal
    });
    const body = await res.text();
    if (res.status === 429)
      throw new RateLimited(
        res.headers.has("retry-after") ? Number(res.headers.get("retry-after")) * 1000 + Date.now() : null
      );
    if (res.status >= 500) fail("not_connected");
    if (res.status === 408) fail("timeout");
    let data: unknown = null;
    if (body) {
      try {
        data = JSON.parse(body) as unknown;
      } catch {
        if (res.ok) fail("not_connected");
      }
    }
    return { res, data };
  } catch (e) {
    if (e instanceof Failure) throw e;
    fail(signal.aborted ? "timeout" : "not_connected");
  }
}

export async function exchange(
  url: string,
  fields: Record<string, string>,
  signal?: AbortSignal
): Promise<Tokens | null> {
  const { res, data } = await request(url, { method: "POST", body: new URLSearchParams(fields), signal });
  const result = data as (Tokens & { error?: string }) | null;
  if (!res.ok) {
    if (res.status === 400 && result?.error === "invalid_grant") return null;
    fail("auth_expired");
  }
  if (!result?.access_token) fail("auth_expired");
  return result;
}

export function browserLogin(screen: Screen) {
  let active: AbortController | undefined;
  function cancel() {
    active?.abort();
  }
  async function login<T>(
    config: Login,
    complete: (tokens: Tokens, signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    cancel();
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(), 600000);
    const state = randomBytes(32).toString("base64url"),
      verifier = randomBytes(32).toString("base64url");
    const server = createServer();
    let finish: ((ok: boolean) => void) | undefined;
    try {
      server.listen(config.port ?? 0, "127.0.0.1");
      await once(server, "listening", { signal });
      const address = server.address();
      if (!address || typeof address === "string") fail("not_connected");
      const host = "127.0.0.1:" + address.port,
        redirect_uri = "http://" + host + "/oauth/callback";
      const { name, client_id, client_secret } = config;
      const url = new URL(config.authorize);
      url.search = new URLSearchParams({
        ...config.extra,
        client_id,
        redirect_uri,
        response_type: "code",
        scope: config.scopes.join(" "),
        state,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url")
      }).toString();
      const params = await new Promise<URLSearchParams>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Failure("timeout", "Try connecting again.")), {
          once: true
        });
        server.on("request", (req, res) => {
          const p = new URLSearchParams(req.url?.split("?")[1] ?? "");
          const respond = (ok: boolean) => {
            res.writeHead(ok ? 200 : 400, pageHeaders());
            res.end(page(ok ? "done" : "refused", screen.language(), name));
          };
          if (
            signal.aborted ||
            finish ||
            req.method !== "GET" ||
            req.headers.host !== host ||
            !req.url?.startsWith("/oauth/callback?") ||
            p.getAll("state").length !== 1 ||
            p.get("state") !== state
          )
            return respond(false);
          // 交換中に同じ戻り先が開かれても、許可は一度しか使わない。
          finish = respond;
          resolve(p);
        });
        screen.open(url.href);
      });
      const code = params.get("code");
      if (!code || params.has("error") || params.getAll("code").length !== 1) fail("auth_expired");
      const tokens = await exchange(
        config.token,
        {
          client_id,
          ...(client_secret ? { client_secret } : {}),
          redirect_uri,
          code,
          code_verifier: verifier,
          grant_type: "authorization_code"
        },
        signal
      );
      if (!tokens) fail("auth_expired");
      const value = await complete(tokens, signal);
      signal.throwIfAborted();
      finish?.(true);
      return value;
    } catch (e) {
      finish?.(false);
      if (signal.aborted) fail("timeout");
      if (e instanceof Failure) throw e;
      return fail("not_connected");
    } finally {
      clearTimeout(timer);
      server.close();
      if (active === controller) active = undefined;
    }
  }
  return { login, cancel };
}
