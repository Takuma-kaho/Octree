import { fail, Failure } from "../../ops/context";
import { RateLimited } from "../types";

interface Ref {
  id: string;
}
export interface Self extends Ref {
  type: string;
  bot?: { owner: { type: string; user?: Ref }; workspace_name: string | null };
}
export interface Rich {
  plain_text: string;
  mention?: { type: string; user?: Ref };
}
interface Edited extends Ref {
  last_edited_time: string;
  last_edited_by: Ref;
  in_trash: boolean;
}
export interface Page extends Edited {
  url: string;
  properties: Record<string, { type: string; title?: Rich[] }>;
}
export interface Block extends Edited {
  type: string;
  parent: { page_id?: string; block_id?: string };
  has_children: boolean;
  [key: string]: unknown;
}
export interface Comment extends Ref {
  discussion_id: string;
  parent: { page_id?: string; block_id?: string };
  created_time: string;
  last_edited_time: string;
  created_by: Ref;
  rich_text: Rich[];
  display_name?: { resolved_name: string };
}
interface List<T> {
  results: T[];
  has_more: boolean;
  next_cursor: string | null;
}
export const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
export const same = (a: string, b: string) => compact(a) === compact(b);
export const plain = (parts: Rich[]) => parts.map((p) => p.plain_text).join("");
export function content(block: Block) {
  const value = block[block.type] as
    { rich_text?: Rich[]; caption?: Rich[]; cells?: Rich[][]; title?: string } | undefined;
  return (
    value?.rich_text ??
    value?.caption ??
    value?.cells?.flat() ??
    (value?.title ? [{ plain_text: value.title }] : [])
  );
}
export class Budget extends Error {}
export function notionApi(base: string, token: string, clock: () => number, limit = Infinity) {
  let partial: Map<string, unknown> | undefined;
  async function call<T>(path: string, body?: object): Promise<T> {
    if (!body && partial?.has(path)) return partial.get(path) as T;
    if (limit-- <= 0) throw new Budget();
    const signal = AbortSignal.timeout(30000);
    try {
      if (base !== "https://api.notion.com" && !/^http:\/\/127\.0\.0\.1:\d+$/.test(base))
        fail("not_connected");
      const res = await fetch(base + "/v1/" + path, {
        method: body ? "POST" : "GET",
        redirect: "error",
        signal,
        headers: {
          Authorization: "Bearer " + token,
          "Notion-Version": "2026-12-01",
          "Content-Type": "application/json"
        },
        body: body ? JSON.stringify(body) : undefined
      });
      if (res.status === 401) fail("auth_expired");
      if (res.status === 429 || res.status === 529) {
        const retry = res.headers.get("retry-after");
        throw new RateLimited(retry && /^\d+$/.test(retry) ? clock() + Number(retry) * 1000 : null);
      }
      if (path === "comments" && body && [400, 403, 404].includes(res.status)) fail("send_failed");
      if (res.status === 404) fail("not_found");
      if (!res.ok) fail("not_connected");
      const result = ((await res.json()) as T | null) ?? fail("not_connected");
      if (!body) partial?.set(path, result);
      return result;
    } catch (error) {
      if (error instanceof Failure) throw error;
      fail(signal.aborted ? "timeout" : "not_connected");
    }
  }
  async function* list<T>(path: string, body?: object) {
    let cursor: string | undefined;
    do {
      const suffix = cursor
        ? (path.includes("?") ? "&" : "?") + "start_cursor=" + encodeURIComponent(cursor)
        : "";
      const page: List<T> = await call(
        body ? path : path + suffix,
        body ? { ...body, start_cursor: cursor } : undefined
      );
      if (!Array.isArray(page.results)) fail("not_connected");
      yield page.results;
      if (!page.has_more) return;
      if (!page.next_cursor || page.next_cursor === cursor) fail("not_connected");
      cursor = page.next_cursor;
    } while (cursor);
  }
  return {
    // 1ページだけで上限を超えても、次の番に続きから読めるようにする。
    resume(cache?: Map<string, unknown>) {
      partial = cache;
    },
    self: () => call<Self>("users/me"),
    user: (id: string) => call<{ name: string | null }>("users/" + encodeURIComponent(id)),
    search: (query?: string, size = 100) =>
      list<Page>("search", {
        query,
        page_size: size,
        filter: { property: "object", value: "page" },
        sort: { timestamp: "last_edited_time", direction: "descending" }
      }),
    page: (id: string) => call<Page>("pages/" + encodeURIComponent(id)),
    markdown: async (id: string) =>
      (await call<{ markdown: string }>("pages/" + encodeURIComponent(id) + "/markdown")).markdown,
    block: (id: string) => call<Block>("blocks/" + encodeURIComponent(id)),
    children: (id: string) => list<Block>("blocks/" + encodeURIComponent(id) + "/children?page_size=100"),
    async comments(id: string) {
      const rows: Comment[] = [];
      for await (const batch of list<Comment>(
        "comments?block_id=" + encodeURIComponent(id) + "&page_size=100"
      ))
        rows.push(...batch);
      return rows;
    },
    async send(target: object, body: string) {
      const rich_text = [];
      for (let start = 0; start < body.length;) {
        let end = Math.min(start + 2000, body.length);
        if (end < body.length && /[\uD800-\uDBFF]/.test(body[end - 1]!)) end--;
        rich_text.push({ type: "text", text: { content: body.slice(start, end) } });
        start = end;
      }
      const result = await call<Ref>("comments", { ...target, display_name: { type: "user" }, rich_text });
      return result.id || fail("not_connected");
    }
  };
}
export type Api = ReturnType<typeof notionApi>;
