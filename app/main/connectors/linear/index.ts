import { createHash } from "node:crypto";
import type { Screen } from "..";
import { fail } from "../../ops/context";
import type {
  Account,
  Connector,
  FetchRequest,
  Fetched,
  Incoming,
  IncomingMessage,
  Outgoing
} from "../types";
import {
  linearApi,
  VIEWER,
  TEAMS,
  NOTICES,
  ISSUE,
  OPEN,
  THREAD,
  SEARCH,
  STATE,
  LOOKUP,
  MOVE,
  CREATE,
  READ,
  type Api,
  type Comment,
  type Issue,
  type Notice,
  type Page,
  type Result,
  type State,
  type Summary
} from "./api";

const assigned = {
  en: "Assigned this issue to you",
  ja: "この Issue の担当になりました",
  "zh-Hans": "此 Issue 已分配给你",
  "zh-Hant": "此 Issue 已指派給你",
  ko: "이 이슈가 나에게 배정되었습니다",
  es: "Se te asignó esta issue",
  pt: "Esta issue foi atribuída a você",
  fr: "Ce ticket vous a été assigné",
  de: "Dir wurde dieses Issue zugewiesen"
};
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const finished = (state: State) => ["completed", "canceled", "duplicate"].includes(state.type);
const ended = (i: Summary) =>
  finished(i.state) &&
  Date.parse(i.comments.nodes[0]?.createdAt ?? i.createdAt) <
    Date.parse(i.completedAt ?? i.canceledAt ?? i.updatedAt);
const link = (url: string) => (URL.canParse(url) && new URL(url).protocol === "https:" ? url : null);
const title = (i: Result) => i.identifier + " " + i.title;
function person(user: Result["creator"], source: Result | Comment | Notice) {
  return {
    name: user?.name || source.externalUser?.name || source.botActor?.name || "Linear",
    address: user?.email || source.externalUser?.email || ""
  };
}
const waiting = (state: State) => ["triage", "backlog", "unstarted"].includes(state.type);
// 本人が担当の Issue で、これから進められる状態。それぞれ、チームの並びでいちばん前のもの
function moves(i: Issue, user: string) {
  if (i.assignee?.id !== user || finished(i.state)) return null;
  const first = (type: string) => {
    const s = i.team.states.nodes.filter((s) => s.type === type).sort((a, b) => a.position - b.position)[0];
    return s ? { id: s.id, name: s.name } : null;
  };
  return { start: waiting(i.state) ? first("started") : null, done: first("completed") };
}
function incoming(i: Issue, user: string, kind: Incoming["kind"], text: string, notice?: Notice): Incoming {
  const comments = i.comments.nodes.slice(0, 20).reverse();
  const target = i.comments.nodes.find((c) => c.user?.id !== user);
  const messages: IncomingMessage[] = [
    {
      id: "issue:" + i.id,
      from: person(i.creator, i),
      mine: i.creator?.id === user,
      body: i.description?.trim() ? i.description : i.title,
      at: Date.parse(i.createdAt),
      files: []
    },
    ...comments.map((c) => ({
      id: c.id,
      from: person(c.user, c),
      mine: c.user?.id === user,
      body: c.body,
      at: Date.parse(c.createdAt),
      files: []
    }))
  ];
  const last = messages.at(-1)!;
  // 同じ通知は読み直すことがある。担当になったあとに本人が返していれば、もう足さない
  if (notice && Date.parse(notice.createdAt) > last.at + (last.mine ? 0 : 60000))
    messages.push({
      id: "assigned:" + notice.id,
      from: person(notice.actor, notice),
      mine: false,
      body: text,
      at: Date.parse(notice.createdAt),
      files: []
    });
  const mine = moves(i, user);
  const others = [{ user: i.creator, botActor: i.botActor }, ...comments].filter((c) => c.user?.id !== user);
  return {
    id: i.id,
    title: title(i),
    scope: i.team.id,
    url: link(i.url),
    kind,
    messages,
    change: null,
    move: (waiting(i.state) ? mine?.start : mine?.done) ?? null,
    task: !!mine,
    automatic: kind !== "assigned" && others.length > 0 && others.every((c) => c.user?.app || c.botActor),
    reply: {
      to: [{ name: i.identifier, address: i.identifier }],
      cc: [],
      meta: {
        issue: i.id,
        parent: target?.parent?.id ?? target?.id ?? "",
        ...(mine?.start ? { start: mine.start.id } : {}),
        ...(mine?.done ? { done: mine.done.id, done_name: mine.done.name } : {})
      }
    }
  };
}
async function scopes(api: Api) {
  const rows = [];
  let after: string | null = null;
  do {
    const { teams }: { teams: Page<{ id: string; name: string }> } = await api(TEAMS, { after });
    rows.push(...teams.nodes.map(({ id, name }) => ({ id, name, selected: true })));
    after = teams.pageInfo.hasNextPage ? teams.pageInfo.endCursor : null;
  } while (after);
  return rows;
}
async function detail(api: Api, id: string) {
  const { issues } = await api<{ issues: { nodes: Issue[] } }>(ISSUE, { id });
  const issue = issues.nodes[0];
  return issue && !issue.trashed ? issue : null;
}
async function related(api: Api, i: Issue, user: string, notices: Notice[]) {
  const replies = notices.filter((n) => n.category === "commentsAndReplies");
  if (!replies.length) return false;
  if (i.assignee?.id === user || i.creator?.id === user) return true;
  const roots = replies.flatMap((n) => (n.comment ? [n.comment.parent?.id ?? n.comment.id] : []));
  if (!roots.length) return false;
  // 古い参加記録は最新50件にないことがある。
  const { comments } = await api<{ comments: { nodes: { id: string }[] } }>(THREAD, { roots, user });
  return comments.nodes.length > 0;
}
async function batches<T>(rows: T[], run: (row: T) => Promise<void>) {
  for (let n = 0; n < rows.length; n += 5) await Promise.all(rows.slice(n, n + 5).map(run));
}
const pace = 300000;
interface Cursor {
  since: number;
  until?: number;
  remaining?: string[][];
  pending?: string[];
  assigned?: [string, number][];
}
async function sync(api: Api, user: string, r: FetchRequest, now: number, text: string): Promise<Fetched> {
  const cursor: Cursor = r.cursor ? (JSON.parse(r.cursor) as Cursor) : { since: r.since };
  const until = cursor.until ?? now;
  const seen = r.cursor ? cursor.since + pace : 0;
  const selected = (i: Summary) => !r.scopes || r.scopes.includes(i.team.id);
  const items = new Map<string, Incoming>(),
    closed: string[] = [],
    gone: string[] = [];
  // 担当の通知が検索期間から外れても、それ以前の本人の返信では閉じない。
  const assignedAt = new Map(cursor.assigned);
  if (cursor.until === undefined) {
    const open = new Set(r.open);
    for (const id of assignedAt.keys()) if (!open.has(id)) assignedAt.delete(id);
  }
  const page = (next: Cursor): Fetched => ({
    items: [...items.values()],
    closed,
    gone,
    wait: null,
    pace,
    more: next.until !== undefined,
    cursor: JSON.stringify({ ...next, assigned: assignedAt.size ? [...assignedAt] : undefined })
  });
  if (!cursor.pending) {
    // ページをまたぐ同じ Issue も、担当・メンションの優先順を決めてから1件にする。
    // 次回に回す分は通知の ID だけ残し、担当にした人の名前は保存しない。
    const remaining = cursor.remaining ?? [];
    const ids = cursor.remaining ? remaining.splice(0, 50).flat() : undefined;
    const notices: Notice[] = [];
    let after: string | null = null;
    do {
      const { notifications }: { notifications: Page<Notice> } = await api(NOTICES, {
        after,
        filter: {
          createdAt: { gt: new Date(cursor.since).toISOString(), lte: new Date(until).toISOString() },
          ...(ids ? { id: { in: ids } } : {})
        }
      });
      notices.push(...notifications.nodes.filter((n) => n.__typename === "IssueNotification"));
      const info: Page<Notice>["pageInfo"] = notifications.pageInfo;
      if (!info.hasNextPage) break;
      if (!info.endCursor || after === info.endCursor) fail("not_connected");
      after = info.endCursor;
    } while (after);
    const groups = [...Map.groupBy(notices, (n) => n.issueId)];
    for (const [, rows] of groups.slice(50)) remaining.push(rows.map((n) => n.id));
    await batches(groups.slice(0, 50), async ([id, rows]) => {
      const fresh = rows.some(
        (n) => ["mentions", "commentsAndReplies"].includes(n.category) && Date.parse(n.createdAt) > seen
      );
      // 前にも見た担当の知らせは、新しいメンションやコメントがあれば、そちらを優先する
      const assignment = rows.find(
        (n) =>
          n.category === "assignments" &&
          n.type !== "issueUnassignedFromYou" &&
          !(fresh && Date.parse(n.createdAt) <= seen)
      );
      const mention = rows.some((n) => n.category === "mentions");
      if (!assignment && !mention && !r.every && !rows.some((n) => n.category === "commentsAndReplies"))
        return;
      const i = await detail(api, id);
      if (!i || !selected(i) || ended(i)) return;
      const aside = !assignment && !mention && !(await related(api, i, user, rows));
      if (aside && !r.every) return;
      const item = incoming(
        i,
        user,
        assignment ? "assigned" : mention ? "mention" : "message",
        text,
        assignment
      );
      if (aside) item.aside = true;
      if (assignment && item.messages.at(-1)?.id.startsWith("assigned:"))
        assignedAt.set(id, Math.max(assignedAt.get(id) ?? 0, Date.parse(assignment.createdAt)));
      items.set(id, item);
    });
    if (remaining.length) return page({ since: cursor.since, until, remaining });
  }
  const open = cursor.pending ?? r.open;
  for (let n = 0; n < open.length; n += 50) {
    const ids = open.slice(n, n + 50);
    const { issues } = await api<{ issues: { nodes: Summary[] } }>(OPEN, { ids });
    const byId = new Map(issues.nodes.map((i) => [i.id, i]));
    const replies: string[] = [];
    for (const id of ids) {
      const i = byId.get(id);
      if (!i || i.trashed) {
        gone.push(id);
        items.delete(id);
        continue;
      }
      if (!selected(i)) continue;
      const last = i.comments.nodes[0];
      if (last?.user?.id === user && Date.parse(last.createdAt) > (assignedAt.get(id) ?? 0)) replies.push(id);
      else if (ended(i)) closed.push(id);
    }
    // 返信を含めても1回50件に収める。次の呼び出しでは未確認分だけを読む。
    const extra = replies.filter((id) => !items.get(id)?.messages.at(-1)?.mine);
    const ready = extra.splice(0, 50 - items.size);
    for (const id of replies) if (items.get(id)?.messages.at(-1)?.mine) closed.push(id);
    await batches(ready, async (id) => {
      const i = await detail(api, id);
      if (!i) {
        gone.push(id);
        return;
      }
      if (!selected(i) || i.comments.nodes[0]?.user?.id !== user) return;
      items.set(id, incoming(i, user, "message", text));
      closed.push(id);
    });
    if (extra.length)
      return page({
        since: cursor.since,
        until,
        pending: [...extra, ...open.slice(n + 50)]
      });
  }
  return page({ since: until - pace });
}
function commentId(key: string) {
  const bytes = createHash("sha256").update(key).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
function target(out: Outgoing) {
  const id = out.meta.issue || out.thread || out.to[0]?.address || "";
  if (!uuid.test(id) && !/^\p{L}[\p{L}\d_]*-\d+$/u.test(id)) fail("send_failed");
  return id;
}
async function current(api: Api, id: string) {
  const { issues } = await api<{ issues: { nodes: { state: State; trashed: boolean | null }[] } }>(STATE, {
    id
  });
  const issue = issues.nodes[0];
  if (!issue || issue.trashed) fail("not_found");
  return issue.state;
}
export function linear(screen: Screen, base = "https://api.linear.app/graphql", clock = Date.now): Connector {
  const apiFor = (a: Account) => linearApi(base, a.credential.token!, clock);
  return {
    async connect(fields) {
      const token = fields.token?.trim();
      if (!token || /\s/.test(token)) fail("auth_expired");
      const api = linearApi(base, token, clock);
      const { viewer, organization } = await api<{
        viewer: { id: string };
        organization: { urlKey: string };
      }>(VIEWER);
      if (!viewer?.id || !organization?.urlKey) fail("auth_expired");
      return {
        account: organization.urlKey,
        credential: { token, user: viewer.id },
        scopes: await scopes(api)
      };
    },
    scopes: (a) => scopes(apiFor(a)),
    fetch: (a, r) => sync(apiFor(a), a.credential.user!, r, clock(), assigned[screen.language()]),
    async read(a, id) {
      if (!uuid.test(id)) fail("not_found");
      const i = await detail(apiFor(a), id);
      if (!i || i.id.toLowerCase() !== id.toLowerCase()) fail("not_found");
      return incoming({ ...i, id }, a.credential.user!, "message", assigned[screen.language()]);
    },
    async search(a, term, first) {
      const { searchIssues } = await apiFor(a)<{ searchIssues: { nodes: Result[] } }>(SEARCH, {
        term,
        first
      });
      return searchIssues.nodes.map((i) => ({
        id: i.id,
        title: title(i),
        from: person(i.creator, i).name,
        excerpt: i.description?.slice(0, 200) ?? "",
        at: Date.parse(i.updatedAt),
        url: link(i.url)
      }));
    },
    async start(a, id, stateId) {
      const api = apiFor(a);
      // 頼んだあとに、ほかの人が進めたり終わらせたりしていれば、戻さない
      if (!waiting(await current(api, id))) return;
      const { issueUpdate } = await api<{ issueUpdate: { success: boolean } }>(MOVE, { id, stateId });
      if (!issueUpdate?.success) fail("not_connected");
    },
    async archive(a, id, done) {
      // 新しい返信で戻ってきたものは、その知らせがもう未読になっている
      if (!done) return;
      const { notificationMarkReadAll: read } = await apiFor(a)<{
        notificationMarkReadAll: { success: boolean };
      }>(READ, { id, at: new Date(clock()).toISOString() });
      if (!read?.success) fail("not_connected");
    },
    async lookup(a, out) {
      const api = apiFor(a);
      if (out.move) return (await current(api, target(out))).id === out.move ? "state:" + out.move : null;
      const id = commentId(out.key);
      const { comments } = await api<{ comments: { nodes: { id: string }[] } }>(LOOKUP, { id });
      return comments.nodes[0]?.id ?? null;
    },
    async send(a, out) {
      if (out.files.length || !["comment", "send_reply"].includes(out.kind)) fail("send_failed");
      const api = apiFor(a),
        issueId = target(out);
      if (out.move) {
        const state = await current(api, issueId);
        if (state.id !== out.move) {
          if (finished(state)) fail("send_failed");
          const { issueUpdate } = await api<{ issueUpdate: { success: boolean } }>(MOVE, {
            id: issueId,
            stateId: out.move
          });
          if (!issueUpdate?.success) fail("not_connected");
        }
        return "state:" + out.move;
      }
      if (!out.body.trim()) fail("send_failed");
      const input = {
        issueId,
        id: commentId(out.key),
        body: out.body,
        parentId: out.meta.parent || undefined
      };
      const { commentCreate } = await api<{ commentCreate: { success: boolean; comment: { id: string } } }>(
        CREATE,
        { input }
      );
      if (!commentCreate?.success || !commentCreate.comment?.id) fail("not_connected");
      return commentCreate.comment.id;
    }
  };
}
