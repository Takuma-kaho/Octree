import { once } from "node:events";
import { createServer } from "node:http";
import type { Issue, Notice } from "../linear/api";

interface Variables {
  id: string;
  ids: string[];
  roots: string[];
  user: string;
  stateId: string;
  term: string;
  first: number;
  after?: string;
  filter: { createdAt: { gt: string; lte: string }; id?: { in: string[] } };
  input: { id: string; issueId: string; body: string; parentId?: string };
}
interface Fault {
  status?: number;
  code?: string;
  headers?: Record<string, string>;
  invalid?: boolean;
}
function page<T>(rows: T[], after?: string) {
  const start = Number(after ?? 0),
    end = start + 50;
  return {
    nodes: rows.slice(start, end),
    pageInfo: { hasNextPage: end < rows.length, endCursor: String(end) }
  };
}
export async function fakeLinear(rows: Issue[] = [], notifications: Notice[] = [], clock = Date.now) {
  const viewer = { id: "me", name: "Me", email: "me@example.test", app: false };
  const issues = new Map(rows.map((i) => [i.id, i]));
  const teams = [...new Map(rows.map((i) => [i.team.id, i.team])).values()];
  const writes: (
    | ({ method: "commentCreate" } & Variables["input"])
    | { method: "issueUpdate"; id: string; stateId: string }
  )[] = [];
  // 既読にした Issue
  const read: string[] = [];
  const faults = new Map<string, Fault>();
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += String(chunk)));
    req.on("end", () => {
      const send = (data: unknown) => res.end(JSON.stringify({ data }));
      const error = (code: string) => res.end(JSON.stringify({ errors: [{ extensions: { code } }] }));
      if (req.url !== "/graphql" || req.method !== "POST") {
        res.writeHead(404);
        return res.end();
      }
      if (req.headers.authorization !== "token") {
        res.writeHead(401);
        return res.end();
      }
      const { query, variables: v } = JSON.parse(raw) as { query: string; variables: Variables };
      const op = query.split(/[ (]/)[1]!;
      const fault = faults.get(op);
      if (fault) {
        res.writeHead(fault.status ?? 200, fault.headers);
        return fault.invalid ? res.end("{") : error(fault.code ?? "ERROR");
      }
      const all = [...issues.values()];
      const find = (id: string) => issues.get(id) ?? all.find((i) => i.identifier === id);
      const comments = all.flatMap((i) => i.comments.nodes);
      switch (op) {
        case "Viewer":
          return send({ viewer, organization: { urlKey: "octree" } });
        case "Teams":
          return send({ teams: page(teams, v.after) });
        case "Notices":
          return send({
            notifications: page(
              notifications
                .filter(
                  (n) =>
                    n.createdAt > v.filter.createdAt.gt &&
                    n.createdAt <= v.filter.createdAt.lte &&
                    (!v.filter.id || v.filter.id.in.includes(n.id))
                )
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
              v.after
            )
          });
        case "Detail":
        case "Current": {
          const i = issues.get(v.id);
          return send({
            issues: { nodes: i ? [{ ...i, comments: { nodes: i.comments.nodes.slice(0, 50) } }] : [] }
          });
        }
        case "Open":
          return send({
            issues: {
              nodes: all
                .filter((i) => v.ids.includes(i.id))
                .map((i) => ({ ...i, comments: { nodes: i.comments.nodes.slice(0, 1) } }))
            }
          });
        case "Participation":
          return send({
            comments: {
              nodes: comments
                .filter((c) => c.user?.id === v.user && v.roots.includes(c.parent?.id ?? c.id))
                .slice(0, 1)
            }
          });
        case "Lookup":
          return send({ comments: { nodes: comments.filter((c) => c.id === v.id) } });
        case "Search":
          return send({
            searchIssues: { nodes: all.filter((i) => i.title.includes(v.term)).slice(0, v.first) }
          });
        case "Move": {
          const i = find(v.id),
            state = i?.team.states.nodes.find((s) => s.id === v.stateId);
          if (!i || !state) return error("INVALID_INPUT");
          i.state = state;
          i.updatedAt = new Date(clock()).toISOString();
          if (state.type === "completed") i.completedAt = i.updatedAt;
          writes.push({ method: "issueUpdate", id: i.id, stateId: state.id });
          return send({ issueUpdate: { success: true } });
        }
        case "Read":
          read.push(v.id);
          return send({ notificationMarkReadAll: { success: true } });
        case "Create": {
          const { id, issueId, body, parentId } = v.input;
          const i = find(issueId);
          if (!i || (parentId && !i.comments.nodes.some((c) => c.id === parentId)))
            return error("INVALID_INPUT");
          if (!comments.some((c) => c.id === id)) {
            i.comments.nodes.unshift({
              id,
              body,
              user: viewer,
              parent: parentId ? { id: parentId } : null,
              createdAt: new Date(clock()).toISOString()
            });
            writes.push({ method: "commentCreate", ...v.input });
          }
          return send({ commentCreate: { success: true, comment: { id } } });
        }
        default:
          return error("UNKNOWN_QUERY");
      }
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  return {
    url: "http://127.0.0.1:" + address.port,
    viewer,
    issues,
    teams,
    notifications,
    writes,
    read,
    faults,
    close: () => server.close()
  };
}
