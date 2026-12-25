import { createHash } from "node:crypto";
import type { Screen } from "..";
import { fail, Failure } from "../../ops/context";
import { browserLogin, type Tokens } from "../browser-login";
import { RateLimited, type Account, type Credential } from "../types";

export interface User {
  id: string;
  name: string;
  username: string;
}
interface Content {
  text: string;
  entities?: { urls?: { url: string; expanded_url?: string }[] };
}
interface Reference {
  type: string;
  id: string;
}
export interface Post extends Content {
  id: string;
  author_id: string;
  conversation_id: string;
  created_at: string;
  in_reply_to_user_id?: string;
  referenced_tweets?: Reference[];
  note_tweet?: Content;
  referenced_posts?: Reference[];
  note_post?: Content;
}
export interface Page<T> {
  data?: T[];
  meta?: { next_token?: string; result_count: number };
  errors?: { type?: string; resource_id?: string; value?: string }[];
}

const scopes = ["tweet.read", "tweet.write", "users.read", "offline.access"];
const generation = (c: Credential) =>
  createHash("sha256")
    .update(JSON.stringify(Object.entries(c).sort()))
    .digest("hex");

export function xApi(screen: Screen, base: string, clock: () => number, port: number) {
  if (base !== "https://api.x.com" && !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) fail("invalid_request");
  const login = browserLogin(screen);
  const token = base + "/2/oauth2/token";
  const sessions = new Map<string, Session>();

  async function request<T>(url: string, init: RequestInit, sending = false): Promise<T> {
    const timeout = AbortSignal.timeout(15000);
    try {
      const res = await fetch(url, {
        ...init,
        redirect: "error",
        signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout
      });
      // クレジット切れ。返信なら、X の画面から送ってもらう
      if (res.status === 402) fail(sending ? "send_failed" : "usage_exhausted");
      if (res.status === 429) {
        const reset = Number(res.headers.get("x-rate-limit-reset"));
        throw new RateLimited(Number.isFinite(reset) && reset > 0 ? reset * 1000 : null);
      }
      if (res.status === 401 || (url === token && [400, 403].includes(res.status))) fail("auth_expired");
      if (res.status === 403) {
        // 効かない鍵も 403 で返る。読むだけなのに断られるのは、鍵か、登録したアプリの設定のせい
        const { type } = ((await res.json().catch(() => null)) as { type?: string } | null) ?? {};
        fail(sending && !type?.endsWith("/unsupported-authentication") ? "send_failed" : "auth_expired");
      }
      if (sending && res.status === 400) fail("send_failed");
      if (res.status === 408) fail("timeout");
      if (!res.ok) fail("not_connected");
      return ((await res.json()) as T | null) ?? fail("not_connected");
    } catch (e) {
      if (e instanceof Failure) throw e;
      fail(timeout.aborted ? "timeout" : "not_connected");
    }
  }
  function refresh({ client_id, refresh_token }: Credential) {
    if (!client_id || !refresh_token) fail("auth_expired");
    return request<Tokens>(token, {
      method: "POST",
      body: new URLSearchParams({ client_id, refresh_token, grant_type: "refresh_token" })
    });
  }
  function check(t: Tokens) {
    if (!t.access_token || !t.refresh_token) fail("auth_expired");
    return t.refresh_token;
  }
  class Session {
    private access = "";
    private expires = 0;
    private refreshing?: Promise<void>;
    readonly known = new Set<string>();
    readonly names = new Map<string, User>();
    constructor(
      private current: Credential,
      tokens?: Tokens
    ) {
      this.known.add(generation(current));
      if (tokens) this.remember(tokens);
    }
    private remember(t: Tokens) {
      this.access = t.access_token;
      this.expires = clock() + (t.expires_in ?? 7200) * 1000;
    }
    private renew(a: Account) {
      if (this.refreshing) return this.refreshing;
      const previous = this.current;
      this.refreshing = refresh(previous)
        .then((t) => {
          const next = { ...previous, refresh_token: check(t) };
          // 更新前の鍵はもう使えない。別の通信を始める前に保存する。
          try {
            a.save?.(next, previous);
          } catch {
            fail("auth_expired");
          }
          this.current = next;
          this.known.add(generation(next));
          this.remember(t);
        })
        .finally(() => {
          this.refreshing = undefined;
        });
      return this.refreshing;
    }
    async call<T>(a: Account, path: string, params: Record<string, string>, body?: object): Promise<T> {
      if (this.refreshing || this.expires <= clock() + 60000) await this.renew(a);
      const url = new URL(base + "/2/" + path);
      url.search = new URLSearchParams(params).toString();
      for (let attempt = 0; ; attempt++) {
        const used = this.access;
        try {
          return await request<T>(
            url.href,
            {
              method: body ? "POST" : "GET",
              headers: {
                Authorization: "Bearer " + used,
                ...(body ? { "Content-Type": "application/json" } : {})
              },
              body: JSON.stringify(body)
            },
            !!body
          );
        } catch (e) {
          if (attempt || !(e instanceof Failure) || e.code !== "auth_expired") throw e;
          if (used === this.access) await this.renew(a);
        }
      }
    }
  }

  async function connect(fields: Credential) {
    const client_id = fields.client_id?.trim();
    if (!client_id || /\s/.test(client_id)) fail("auth_expired");
    const complete = async (t: Tokens, signal?: AbortSignal) => {
      const refresh_token = check(t);
      const { data } = await request<{ data: User }>(base + "/2/users/me", {
        headers: { Authorization: "Bearer " + t.access_token },
        signal
      });
      if (!data?.id || !data.username) fail("auth_expired");
      const credential = { client_id, refresh_token, user: data.id, username: data.username };
      sessions.set(data.id, new Session(credential, t));
      return { credential, account: "@" + data.username, scopes: [] };
    };
    if (fields.refresh_token) {
      try {
        return await complete(await refresh({ client_id, refresh_token: fields.refresh_token }));
      } catch (e) {
        if (!(e instanceof Failure) || e.code !== "auth_expired") throw e;
      }
    }
    return login.login(
      {
        name: "X",
        authorize: "https://x.com/i/oauth2/authorize",
        token,
        client_id,
        port,
        scopes
      },
      complete
    );
  }
  function forAccount(a: Account) {
    const user = a.credential.user;
    if (!user || !/^\d+$/.test(user)) fail("auth_expired");
    let session = sessions.get(user);
    if (!session?.known.has(generation(a.credential))) {
      session = new Session(a.credential);
      sessions.set(user, session);
    }
    return {
      user,
      session,
      call: <T>(path: string, params: Record<string, string>, body?: object) =>
        session.call<T>(a, path, params, body)
    };
  }
  function close(a?: Account) {
    if (a) sessions.delete(a.credential.user!);
    else sessions.clear();
    return Promise.resolve();
  }
  return { connect, forAccount, close, cancel: login.cancel };
}
export type Api = ReturnType<ReturnType<typeof xApi>["forAccount"]>;
