import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { plain, same, type Block, type Comment, type Page, type Self } from "../notion/api";

interface RequestBody {
  start_cursor?: string;
  page_size?: number;
  query?: string;
  filter?: { property: string; value: string };
  sort?: { timestamp: string; direction: string };
  discussion_id?: string;
  parent?: { block_id: string };
  display_name?: { type: string };
  rich_text?: { text: { content: string } }[];
}
export async function fakeNotion(clock = Date.now) {
  const user = randomUUID(),
    bot = randomUUID();
  const self: Self = {
    id: bot,
    type: "bot",
    bot: { owner: { type: "user", user: { id: user } }, workspace_name: "workspace" }
  };
  const pages: Page[] = [],
    blocks: Block[] = [],
    comments: Comment[] = [];
  const users = new Map<string, string>();
  const markdown = new Map<string, string>();
  const requests: { method: string; path: string; id: string | null; size: number[] }[] = [];
  const faults = new Map<string, number>();
  const options = { includeInline: false, editOnComment: false, loseResponse: false, size: 100 };
  function pageId(id: string): string {
    const block = blocks.find((b) => same(b.id, id));
    if (block?.parent.block_id) return pageId(block.parent.block_id);
    return block?.parent.page_id ?? id;
  }
  function add(row: Comment) {
    comments.push(row);
    const page = pages.find((p) => same(p.id, pageId(row.parent.block_id ?? row.parent.page_id!)));
    if (page && options.editOnComment) page.last_edited_time = row.created_time;
    return row;
  }
  const server = createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (raw += String(chunk)));
    req.on("end", () => {
      const { pathname: path, searchParams: q } = new URL(req.url!, "http://127.0.0.1");
      const method = req.method!;
      const body = JSON.parse(raw || "{}") as RequestBody;
      const id = q.get("block_id");
      requests.push({ method, path, id, size: body.rich_text?.map((t) => t.text.content.length) ?? [] });
      function send(data: unknown, status = 200) {
        res.writeHead(status, { "Content-Type": "application/json", "Retry-After": "12" });
        res.end(JSON.stringify(data));
      }
      const missing = () => send({}, 404);
      const list = (rows: unknown[]) => {
        const start = Number(body.start_cursor ?? q.get("start_cursor") ?? 0);
        const end = start + Math.min(options.size, body.page_size ?? Number(q.get("page_size") ?? 100));
        return send({
          results: rows.slice(start, end),
          has_more: end < rows.length,
          next_cursor: end < rows.length ? String(end) : null
        });
      };
      if (req.headers.authorization !== "Bearer token") return send({}, 401);
      if (req.headers["notion-version"] !== "2026-12-01") return send({}, 400);
      const fault = faults.get(method + " " + path);
      if (fault) return send({}, fault);
      const [, , resource, ref = "", part] = path.split("/");
      if (resource === "users") {
        if (ref === "me") return send(self);
        const name = users.get(ref);
        return name ? send({ id: ref, name }) : missing();
      }
      if (path === "/v1/search" && method === "POST") {
        if (
          body.filter?.property !== "object" ||
          body.filter.value !== "page" ||
          body.sort?.timestamp !== "last_edited_time" ||
          body.sort.direction !== "descending"
        )
          return send({}, 400);
        return list(
          pages
            .filter(
              (p) =>
                !p.in_trash &&
                Object.values(p.properties).some((t) => plain(t.title ?? []).includes(body.query ?? ""))
            )
            .sort((x, y) => y.last_edited_time.localeCompare(x.last_edited_time))
        );
      }
      if (resource === "pages") {
        const page = pages.find((p) => same(p.id, ref));
        if (!page) return missing();
        return send(part === "markdown" ? { markdown: markdown.get(page.id) ?? "" } : page);
      }
      if (resource === "blocks") {
        if (part === "children")
          return list(blocks.filter((b) => !b.in_trash && same(b.parent.block_id ?? b.parent.page_id!, ref)));
        const block = blocks.find((b) => same(b.id, ref));
        return block ? send(block) : missing();
      }
      if (path !== "/v1/comments") return missing();
      if (method === "GET" && id) {
        if (![...pages, ...blocks].some((row) => same(row.id, id) && !row.in_trash)) return missing();
        return list(
          comments
            .filter((c) => {
              const p = c.parent.block_id ?? c.parent.page_id!;
              return same(p, id) || (options.includeInline && same(pageId(p), id));
            })
            .sort((x, y) => x.created_time.localeCompare(y.created_time))
        );
      }
      if (
        method !== "POST" ||
        body.display_name?.type !== "user" ||
        !body.rich_text?.length ||
        body.rich_text.some((t) => t.text.content.length > 2000)
      )
        return send({}, 400);
      const parent = body.discussion_id
        ? comments.find((c) => same(c.discussion_id, body.discussion_id!))?.parent
        : body.parent;
      if (!parent) return missing();
      const time = new Date(clock()).toISOString();
      const row = add({
        id: randomUUID(),
        discussion_id: body.discussion_id ?? randomUUID(),
        parent,
        created_by: { id: bot },
        created_time: time,
        last_edited_time: time,
        rich_text: body.rich_text.map((t) => ({ plain_text: t.text.content })),
        display_name: { resolved_name: "user" }
      });
      if (options.loseResponse) return res.destroy();
      return send(row);
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  return {
    url: "http://127.0.0.1:" + address.port,
    self,
    user,
    bot,
    pages,
    blocks,
    comments,
    add,
    users,
    markdown,
    requests,
    faults,
    options,
    close: () => server.close()
  };
}
