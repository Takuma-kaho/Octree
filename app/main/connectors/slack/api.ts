import { fail, Failure } from "../../ops/context";
import { RateLimited, type IncomingFile } from "../types";

export interface Channel {
  id: string;
  name?: string;
  is_im?: boolean;
  is_mpim?: boolean;
  user?: string;
}
export interface Message {
  ts: string;
  text?: string;
  user?: string;
  bot_id?: string;
  subtype?: string;
  thread_ts?: string;
  reply_count?: number;
  reply_users?: string[];
  latest_reply?: string;
  channel?: Channel;
  permalink?: string;
  files?: { name: string; mimetype: string; size: number; url_private: string }[];
  metadata?: { event_type: string; event_payload?: { key: string } };
}
export interface User {
  id: string;
  name: string;
  real_name?: string;
  profile?: { display_name?: string; real_name?: string };
}
interface Result {
  ok: boolean;
  error?: string;
  response_metadata?: { next_cursor?: string };
}
export class NoSearch extends Error {}
export function endpoint(base: string) {
  const url = new URL(base);
  if (url.origin !== "https://slack.com" && url.hostname !== "127.0.0.1") fail("not_connected");
  return base;
}
function fileUrl(raw: string, base: string) {
  if (!URL.canParse(raw)) return false;
  const url = new URL(raw);
  return (
    !url.username &&
    !url.password &&
    (new URL(base).hostname === "127.0.0.1"
      ? url.origin === new URL(base).origin
      : url.origin === "https://files.slack.com")
  );
}
async function request(url: string, init: RequestInit) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30000), redirect: "error" });
    if (res.status === 429)
      throw new RateLimited(
        res.headers.has("retry-after") ? Date.now() + Number(res.headers.get("retry-after")) * 1000 : null
      );
    if (res.status === 401) fail("auth_expired");
    if (res.status >= 500) fail("not_connected");
    return res;
  } catch (e) {
    if (e instanceof Failure) throw e;
    fail(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "not_connected");
  }
}
export class SlackApi {
  constructor(
    private base: string,
    private token: string
  ) {}
  async call<T>(method: string, params: Record<string, string> = {}, post?: object): Promise<T & Result> {
    const headers = { Authorization: "Bearer " + this.token };
    const res = await request(
      this.base + "/" + method,
      post
        ? {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify(post)
          }
        : { method: "POST", headers, body: new URLSearchParams(params) }
    );
    const data = (await res.json().catch(() => fail("not_connected"))) as T & Result;
    const error = data.error ?? "";
    if (!res.ok || !data.ok) {
      if (
        method === "search.messages" &&
        [
          "missing_scope",
          "not_allowed_token_type",
          "not_allowed",
          "enterprise_is_restricted",
          "feature_not_enabled",
          "search_disabled",
          "unknown_method",
          "access_denied"
        ].includes(error)
      )
        throw new NoSearch();
      if (method.startsWith("files.") && error === "missing_scope") fail("send_failed");
      if (
        [
          "invalid_auth",
          "token_revoked",
          "account_inactive",
          "missing_scope",
          "token_expired",
          "not_authed",
          "not_allowed_token_type"
        ].includes(error)
      )
        fail("auth_expired");
      if (["internal_error", "fatal_error", "request_timeout", "service_unavailable"].includes(error))
        fail("not_connected");
      if (error === "ratelimited") throw new RateLimited(null);
      if (method === "auth.test") fail("auth_expired");
      if (
        [
          "channel_not_found",
          "thread_not_found",
          "user_not_found",
          "message_not_found",
          "not_in_channel"
        ].includes(error) &&
        !post
      )
        fail("not_found");
      fail(post || method.startsWith("files.") ? "send_failed" : "not_connected");
    }
    if (method === "auth.test") {
      const scopes = res.headers.get("x-oauth-scopes")?.split(/,\s*/);
      if (
        scopes &&
        [
          "channels:history",
          "channels:read",
          "groups:history",
          "groups:read",
          "im:read",
          "im:write",
          "im:history",
          "mpim:history",
          "mpim:read",
          "chat:write",
          "users:read",
          "files:read"
        ].some((s) => !scopes.includes(s))
      )
        fail("auth_expired");
    }
    return data;
  }
  async list<T>(method: string, key: string, params: Record<string, string> = {}) {
    const rows: T[] = [];
    let cursor = "";
    do {
      const page = await this.call<Record<string, T[]> & { has_more?: boolean }>(method, {
        limit: "200",
        ...params,
        ...(cursor ? { cursor } : {})
      });
      rows.push(...(page[key] ?? fail("not_connected")));
      cursor = page.response_metadata?.next_cursor ?? "";
      if (!cursor && "has_more" in page && page.has_more === true) fail("not_connected");
    } while (cursor);
    return rows;
  }
  channels() {
    return this.list<Channel>("users.conversations", "channels", {
      types: "public_channel,private_channel,im,mpim",
      exclude_archived: "true"
    });
  }
  async search(query: string, limit = Infinity) {
    const rows: Message[] = [];
    for (let page = 1; rows.length < limit; page++) {
      const { messages } = await this.call<{
        messages: { matches: Message[]; paging?: { pages: number }; pagination?: { page_count: number } };
      }>("search.messages", { query, sort: "timestamp", sort_dir: "desc", count: "100", page: String(page) });
      rows.push(...messages.matches);
      if (page >= (messages.paging?.pages ?? messages.pagination?.page_count ?? 1)) break;
    }
    return rows.slice(0, limit);
  }
  async download(files: Message["files"]) {
    const result: IncomingFile[] = [];
    let remaining = 25 * 1024 * 1024;
    for (const file of files ?? []) {
      const max = Math.min(remaining, 10 * 1024 * 1024);
      if (!max || file.size > max || !fileUrl(file.url_private, this.base)) continue;
      const res = await request(file.url_private, { headers: { Authorization: "Bearer " + this.token } });
      if (!res.ok || !res.body || Number(res.headers.get("content-length")) > max) {
        await res.body?.cancel();
        continue;
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        const reader = (res.body as import("node:stream/web").ReadableStream<Uint8Array>).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > max) {
            await reader.cancel();
            break;
          }
          chunks.push(value);
        }
      } catch {
        fail("not_connected");
      }
      if (size <= max) {
        remaining -= size;
        result.push({ name: file.name, mime: file.mimetype, data: Buffer.concat(chunks) });
      }
    }
    return result;
  }
  // before：相手に見えるようになる直前に呼ぶ
  async upload(files: IncomingFile[], channel: string, thread_ts?: string, before?: () => void) {
    const uploaded: { id: string; title: string }[] = [];
    for (const file of files) {
      const { upload_url, file_id } = await this.call<{ upload_url: string; file_id: string }>(
        "files.getUploadURLExternal",
        { filename: file.name, length: String(file.data.length) }
      );
      if (!fileUrl(upload_url, this.base)) fail("send_failed");
      const res = await request(upload_url, { method: "POST", body: new Uint8Array(file.data) });
      if (!res.ok) fail("send_failed");
      uploaded.push({ id: file_id, title: file.name });
    }
    before?.();
    await this.call("files.completeUploadExternal", {}, { channel_id: channel, thread_ts, files: uploaded });
  }
}
