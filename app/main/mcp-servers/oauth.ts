import { randomBytes } from "node:crypto";
import {
  discoverOAuthProtectedResourceMetadata,
  discoverAuthorizationServerMetadata,
  exchangeAuthorization,
  refreshAuthorization,
  registerClient,
  startAuthorization,
  extractWWWAuthenticateParams
} from "@modelcontextprotocol/sdk/client/auth.js";
import { checkResourceAllowed } from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import type { OAuthMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { safeUrl } from "../engines/mcp-config";
import { fail, Failure } from "../ops/context";
import type { Route } from "../mcp";
import { page, pageHeaders } from "../mcp/page";
import type { Language } from "@shared/model/settings";

export function challenge(res: Response) {
  return res.status === 401 || (res.status === 403 && res.headers.has("www-authenticate"));
}
export async function probe(address: string, token: string | undefined, signal: AbortSignal) {
  const url = safeUrl(address);
  if (url.search) fail("invalid_request");
  const res = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: "Bearer " + token } : {})
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: LATEST_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "Octree", version: "0.1.0" }
      }
    })
  });
  const state = challenge(res)
    ? ("needs_sign_in" as const)
    : res.ok
      ? ("signed_in" as const)
      : ("off" as const);
  await res.body?.cancel();
  return { state, ...extractWWWAuthenticateParams(res) };
}
function requests(signal: AbortSignal): typeof fetch {
  return (input, init) =>
    fetch(safeUrl(input instanceof Request ? input.url : String(input)), {
      ...init,
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
    });
}
interface Client {
  metadata: OAuthMetadata;
  client_id: string;
  client_secret?: string;
  resource: string;
}
export interface Credentials extends Client {
  access: string;
  refresh?: string;
  expires: number | null;
}
function credentials(client: Client, tokens: OAuthTokens, now: number): Credentials {
  if (!tokens.access_token || tokens.token_type.toLowerCase() !== "bearer") fail("auth_expired");
  return {
    ...client,
    access: tokens.access_token,
    refresh: tokens.refresh_token,
    expires: tokens.expires_in === undefined ? null : now + tokens.expires_in * 1000
  };
}
export async function renew(saved: Credentials, signal: AbortSignal, clock: () => number) {
  if (!saved.refresh) fail("auth_expired");
  const tokens = await refreshAuthorization(saved.metadata.issuer, {
    metadata: saved.metadata,
    clientInformation: { client_id: saved.client_id, client_secret: saved.client_secret },
    refreshToken: saved.refresh,
    resource: new URL(saved.resource),
    fetchFn: requests(signal)
  });
  return credentials(saved, tokens, clock());
}
interface Pending {
  name: string;
  state: string;
  controller: AbortController;
  receive?: (params: URLSearchParams, finish: (ok: boolean) => void) => void;
}
export function logins(clock: () => number, language: () => Language) {
  const waiting = new Map<string, Pending>();
  const route: Route = {
    matches: (path) => path === "/oauth/callback",
    async handle(req, res, { origin }) {
      const params = new URL(req.url!, origin).searchParams;
      const entry = [...waiting.values()].find((p) => p.state === params.get("state"));
      const lang = language();
      res.writeHead(200, pageHeaders());
      if (req.method !== "GET" || !entry?.receive || params.getAll("state").length !== 1) {
        res.end(page("refused", lang, ""));
        return;
      }
      const receive = entry.receive;
      delete entry.receive;
      await new Promise<void>((resolve) =>
        receive(params, (ok) => {
          res.end(page(ok ? "done" : "refused", lang, entry.name));
          resolve();
        })
      );
    }
  };
  function cancel(id: string) {
    waiting.get(id)?.controller.abort();
  }
  async function login(
    id: string,
    name: string,
    address: string,
    redirectUrl: string,
    open: (url: string) => void
  ) {
    cancel(id);
    const controller = new AbortController(),
      { signal } = controller;
    const state = randomBytes(32).toString("base64url");
    const pending: Pending = { controller, state, name };
    waiting.set(id, pending);
    const until = clock() + 600000;
    const timer = setTimeout(() => controller.abort(), 600000);
    let finish: ((ok: boolean) => void) | undefined;
    try {
      const fetchFn = requests(signal);
      const { resourceMetadataUrl, scope } = await probe(address, undefined, signal);
      const info = await discoverOAuthProtectedResourceMetadata(address, { resourceMetadataUrl }, fetchFn);
      const resource = safeUrl(info.resource);
      if (
        resource.search ||
        !checkResourceAllowed({ requestedResource: address, configuredResource: resource })
      )
        fail("not_connected");
      const issuer = info.authorization_servers?.[0];
      if (!issuer || safeUrl(issuer).search) fail("not_connected");
      const metadata = await discoverAuthorizationServerMetadata(issuer, { fetchFn });
      if (!metadata || metadata.issuer !== issuer || !metadata.registration_endpoint) fail("not_connected");
      safeUrl(metadata.registration_endpoint);
      safeUrl(metadata.token_endpoint);
      safeUrl(metadata.authorization_endpoint);
      const methods = metadata.token_endpoint_auth_methods_supported;
      const method =
        !methods || methods.includes("none")
          ? "none"
          : methods.includes("client_secret_basic")
            ? "client_secret_basic"
            : "client_secret_post";
      const scopes = scope ?? info.scopes_supported?.join(" ");
      const clientInformation = await registerClient(issuer, {
        metadata,
        fetchFn,
        scope: scopes,
        clientMetadata: {
          client_name: "Octree",
          redirect_uris: [redirectUrl],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: method
        }
      });
      const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
        metadata,
        clientInformation,
        redirectUrl,
        state,
        scope: scopes,
        resource
      });
      signal.throwIfAborted();
      const params = await new Promise<URLSearchParams>((resolve, reject) => {
        pending.receive = (params, done) => {
          finish = done;
          resolve(params);
        };
        signal.addEventListener("abort", () => reject(new Error()), { once: true });
        open(safeUrl(authorizationUrl.href).href);
      });
      if (clock() >= until) fail("timeout");
      const code = params.get("code");
      if (
        !code ||
        params.getAll("code").length !== 1 ||
        params.has("error") ||
        (params.has("iss") && params.get("iss") !== issuer)
      )
        fail("auth_expired");
      const tokens = await exchangeAuthorization(issuer, {
        metadata,
        clientInformation,
        authorizationCode: code,
        codeVerifier,
        redirectUri: redirectUrl,
        resource,
        fetchFn
      }).catch(() => fail("auth_expired"));
      const {
        authorization_endpoint,
        token_endpoint,
        response_types_supported,
        token_endpoint_auth_methods_supported
      } = metadata;
      const saved = credentials(
        {
          metadata: {
            issuer,
            authorization_endpoint,
            token_endpoint,
            response_types_supported,
            token_endpoint_auth_methods_supported
          },
          resource: resource.href,
          client_id: clientInformation.client_id,
          client_secret: clientInformation.client_secret
        },
        tokens,
        clock()
      );
      const checked = await probe(address, saved.access, signal);
      if (checked.state !== "signed_in") fail(checked.state === "off" ? "not_connected" : "auth_expired");
      signal.throwIfAborted();
      return { credentials: JSON.stringify(saved), finish };
    } catch (error) {
      finish?.(false);
      if (signal.aborted || (error instanceof Error && error.name === "TimeoutError")) fail("timeout");
      if (error instanceof Failure && ["timeout", "auth_expired"].includes(error.code)) throw error;
      fail("not_connected", "Check the server address and support for OAuth client registration.");
    } finally {
      clearTimeout(timer);
      if (waiting.get(id) === pending) waiting.delete(id);
    }
  }
  return {
    route,
    login,
    cancel,
    reset() {
      for (const id of waiting.keys()) cancel(id);
    }
  };
}
