import { command } from "../../git/command";
import { fail } from "../../ops/context";
import { RateLimited, type Account } from "../types";

export async function ghToken(account?: string) {
  const token = await command("gh", [
    "auth",
    "token",
    "--hostname",
    "github.com",
    ...(account ? ["--user", account] : [])
  ]).catch(() => fail("auth_expired"));
  return token || fail("auth_expired");
}
export async function githubApi(base: string, a: Account, signal?: AbortSignal) {
  const url = new URL(base);
  if (url.origin !== "https://api.github.com" && url.hostname !== "127.0.0.1") fail("not_connected");
  const token = a.credential.token || (await ghToken(a.account));
  async function request(path: string, method = "GET", body?: object, modified?: string) {
    const res = await fetch(base + path, {
      method,
      redirect: "error",
      signal: signal ?? AbortSignal.timeout(30000),
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        ...(modified ? { "If-Modified-Since": modified } : {})
      },
      body: JSON.stringify(body)
    }).catch((e: unknown) =>
      fail(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "not_connected")
    );
    const h = res.headers;
    if (res.status === 401) fail("auth_expired");
    if (
      res.status === 429 ||
      (res.status === 403 &&
        (h.get("x-ratelimit-remaining") === "0" ||
          (!h.has("x-ratelimit-remaining") && h.has("x-ratelimit-reset")) ||
          h.has("retry-after") ||
          /rate limit/i.test(await res.text().catch(() => ""))))
    ) {
      const reset = h.get("x-ratelimit-reset"),
        retry = h.get("retry-after");
      const until = Math.max(reset ? Number(reset) * 1000 : 0, retry ? Date.now() + Number(retry) * 1000 : 0);
      throw new RateLimited(until || null);
    }
    if (!res.ok && res.status !== 304) {
      if (res.status >= 500 || res.status === 408) fail("not_connected");
      fail(method !== "GET" ? "send_failed" : res.status === 404 ? "not_found" : "not_connected");
    }
    return res;
  }
  async function json<T>(path: string, method = "GET", body?: object) {
    const res = await request(path, method, body);
    return (await res.json().catch(() => fail("not_connected"))) as T;
  }
  async function list<T>(path: string, limit = Infinity, recent = false) {
    const rows: T[] = [];
    let page = 1;
    for (;;) {
      const res = await request(path + (path.includes("?") ? "&" : "?") + "per_page=100&page=" + page);
      const data = (await res.json().catch(() => fail("not_connected"))) as T[];
      const link = res.headers.get("link") ?? "";
      // 末尾が短いときは、その直前のページも読む。
      const last = Number(/[?&]page=(\d+)[^>]*>; rel="last"/.exec(link)?.[1]);
      if (recent && page === 1 && last > 2) {
        page = last - 1;
        continue;
      }
      rows.push(...data);
      if (!link.includes('rel="next"') || (!recent && rows.length >= limit)) break;
      page++;
    }
    return recent ? rows.slice(-limit) : rows.slice(0, limit);
  }
  return { request, json, list };
}
export type Api = Awaited<ReturnType<typeof githubApi>>;
