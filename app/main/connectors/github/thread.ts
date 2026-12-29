import type { Incoming, IncomingMessage } from "../types";
import { fail, required } from "../../ops/context";
import type { Api } from "./api";

export interface Notice {
  id: string;
  repository: { full_name: string };
  reason: string;
  updated_at: string;
  subject: { type: string; title: string; url: string | null };
}
interface Author {
  login: string;
  type: string;
}
export interface Comment {
  id: number;
  user: Author | null;
  body: string | null;
  created_at: string;
  submitted_at?: string;
  state?: string;
  commit_id?: string;
}
export interface Issue extends Comment {
  title: string;
  number: number;
  html_url: string;
  repository_url: string;
  pull_request?: object;
  merged?: boolean;
  head?: { ref: string; sha: string };
  base?: { ref: string };
  additions: number;
  deletions: number;
  requested_reviewers?: Author[];
}
interface FileDiff {
  filename: string;
  additions: number;
  deletions: number;
  patch?: string;
}
type Change = NonNullable<Incoming["change"]>;
function diff(f: FileDiff): Change["files"][number] {
  const file = { path: f.filename, added: f.additions, removed: f.deletions };
  if (!f.patch || f.patch.length > 1024 * 1024) return { ...file, hunk: null };
  const [header, ...raw] = f.patch.split("\n");
  const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@\s?(.*)$/.exec(header ?? "");
  if (!match) return { ...file, hunk: null };
  const lines: NonNullable<Change["files"][number]["hunk"]>["lines"] = [];
  let count = 0,
    first = true;
  for (const row of raw) {
    if (row.startsWith("@@")) first = false;
    const sign = row[0];
    if (sign === " " || sign === "+" || sign === "-") {
      count++;
      if (first && lines.length < 200) lines.push({ sign, text: row.slice(1) });
    }
  }
  return {
    ...file,
    hunk: {
      old_start: Number(match[1]),
      new_start: Number(match[2]),
      context: match[3] ?? "",
      lines,
      more: count - lines.length
    }
  };
}
export function parseId(id: string) {
  const [, repo, number] = /^([\w.-]+\/[\w.-]+)#([1-9]\d*)$/.exec(id) ?? [];
  if (!repo || !number || repo.split("/").some((x) => x === "." || x === "..")) fail("not_found");
  return { repo, number };
}
export function noticeId(n: Notice) {
  const repo = n.repository.full_name;
  const number = /\/(?:issues|pulls)\/(\d+)$/.exec(n.subject.url ?? "")?.[1];
  return number && n.reason !== "ci_activity" ? repo + "#" + number : repo + "@" + n.id;
}
export function notice(n: Notice): Incoming {
  const ci = n.reason === "ci_activity" || n.subject.type === "CheckSuite";
  const repo = n.repository.full_name;
  return {
    id: noticeId(n),
    scope: repo,
    title: n.subject.title,
    url: "https://github.com/" + repo + (ci ? "/actions" : ""),
    kind: ci ? "ci" : "notice",
    automatic: !ci,
    messages: [
      {
        id: n.id,
        from: { name: "GitHub", address: "github" },
        mine: false,
        at: Date.parse(n.updated_at),
        body: n.subject.title,
        files: []
      }
    ],
    reply: null,
    change: null
  };
}
export function reviewed(reviews: Comment[], login: string) {
  return reviews.filter((x) => x.user?.login === login && x.state !== "PENDING").at(-1);
}
export async function thread(
  api: Api,
  login: string,
  id: string,
  pull?: boolean,
  reason?: string,
  withDiff = true
) {
  const { repo, number } = parseId(id);
  const path = "/repos/" + repo;
  const issuePath = path + "/issues/" + number,
    prPath = path + "/pulls/" + number;
  const issue = pull ? undefined : await api.json<Issue>(issuePath);
  const pr = pull || issue?.pull_request ? await api.json<Issue>(prPath) : null;
  const subject = required(pr ?? issue);
  const owner = subject.user?.login === login;
  const messages: IncomingMessage[] = [];
  let automatic = true;
  function add(c: Comment, prefix: string) {
    const address = c.user?.login ?? "ghost";
    if (c.user?.type !== "Bot") automatic = false;
    messages.push({
      id: prefix + c.id,
      from: { address, name: address },
      mine: address === login,
      body:
        (c.body ?? "").replace(/\s*<!-- octree:[^>]* -->\s*$/, "") ||
        (prefix === "review:" ? c.state : "") ||
        "",
      at: Date.parse(c.submitted_at ?? c.created_at),
      files: []
    });
  }
  add(subject, "body:");
  const comments = await api.list<Comment>(issuePath + "/comments", 20, true);
  const reviews = pr ? await api.list<Comment>(prPath + "/reviews") : [];
  for (const c of comments) add(c, "comment:");
  for (const c of reviews) if (c.state !== "PENDING") add(c, "review:");
  let change: Change | null = null;
  if (pr) {
    for (const c of await api.list<Comment>(prPath + "/comments", 20, true)) add(c, "inline:");
  }
  if (pr && withDiff) {
    const files = await api.json<FileDiff[]>(prPath + "/files?per_page=30");
    change = {
      kind: "code_change",
      added: pr.additions,
      removed: pr.deletions,
      pull_request: { repo, number: Number(number), head: pr.head?.ref ?? "", base: pr.base?.ref ?? "" },
      files: files.slice(0, 30).map(diff)
    };
  }
  messages.sort((x, y) => x.at - y.at);
  if (messages.length > 21) messages.splice(1, messages.length - 21);
  const last = required(messages.at(-1));
  const done =
    subject.state === "closed" ||
    !!pr?.merged ||
    (last.mine && !last.id.startsWith("body:")) ||
    (!!pr &&
      reason === "review_requested" &&
      !!reviewed(reviews, login) &&
      !pr.requested_reviewers?.some((u) => u.login === login));
  const item: Incoming = {
    id,
    scope: repo,
    title: subject.title,
    url: "https://github.com/" + repo + (pr ? "/pull/" : "/issues/") + number,
    kind: pr ? "review" : "message",
    automatic,
    messages,
    reply: {
      to: [{ name: id, address: id }],
      cc: [],
      meta: { repo, number, pull: pr ? "1" : "0", ...(pr?.head ? { head: pr.head.sha } : {}) }
    },
    task: !pr && subject.state !== "closed",
    change
  };
  return { item, owner, done };
}
