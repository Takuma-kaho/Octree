import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { afterEach, expect, it } from "vitest";
import { github } from "../../app/main/connectors/github";
import type { Outgoing } from "../../app/main/connectors/types";
import { ArtifactContent } from "../../app/shared/model/artifact";

const server = createServer();
afterEach(() => {
  server.closeAllConnections();
  server.close();
  server.removeAllListeners("request");
});
async function mock(reply: (url: URL, req: IncomingMessage, res: ServerResponse, body: string) => unknown) {
  server.on("request", (req, res) => {
    let body = "";
    req
      .setEncoding("utf8")
      .on("data", (chunk: string) => {
        body += chunk;
      })
      .on("end", () => {
        const result = reply(new URL(req.url ?? "/", "http://localhost"), req, res, body);
        res.end(JSON.stringify(result));
      });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error();
  return github("http://127.0.0.1:" + addr.port);
}
const a = { account: "me", credential: { token: "fake" } };
const out: Outgoing = {
  kind: "comment",
  action: null,
  rsvp: null,
  key: "abc",
  thread: "org/repo#5",
  to: [],
  cc: [],
  meta: {},
  subject: null,
  body: "ok",
  files: []
};
const repository = { full_name: "org/repo" };
const updated_at = "2026-01-02T00:00:00Z";
const pr = {
  id: 10,
  user: { login: "you", type: "User" },
  title: "patch",
  body: "text",
  created_at: updated_at,
  head: { ref: "topic", sha: "seen" },
  base: { ref: "main" },
  additions: 2,
  deletions: 1,
  state: "open"
};
it("polls conditionally, filters CI and parses every hunk", async () => {
  let conditional = "";
  const api = await mock(({ pathname }, req, res) => {
    switch (pathname) {
      case "/user":
        return { login: "me" };
      case "/user/repos":
        return [repository];
      case "/notifications": {
        res.setHeader("X-Poll-Interval", "90");
        res.setHeader("Last-Modified", new Date(updated_at).toUTCString());
        conditional = req.headers["if-modified-since"] ?? "";
        if (conditional) {
          res.statusCode = 304;
          return;
        }
        return [
          {
            id: "1",
            reason: "review_requested",
            repository,
            updated_at,
            subject: {
              type: "PullRequest",
              url: "https://api.github.com/repos/org/repo/pulls/5",
              title: "patch"
            }
          },
          ...["failed", "passed"].map((title, i) => ({
            id: String(i + 2),
            repository,
            updated_at,
            reason: "ci_activity",
            subject: { type: "CheckSuite", title, url: null }
          }))
        ];
      }
      case "/repos/org/repo/pulls/5":
        return pr;
      case "/repos/org/repo/pulls/5/files":
        return [
          { filename: "file", additions: 2, deletions: 1, patch: "@@ -1 +1 @@ fn\n-a\n+b\n@@ -7 +7 @@\n+c" },
          { filename: "bin", additions: 0, deletions: 0 }
        ];
      default:
        return [];
    }
  });
  expect((await api.connect(a.credential)).scopes[0]?.id).toBe("org/repo");
  const request = { feed: "mine" as const, open: [], cursor: null, since: 0, scopes: null };
  const r = await api.fetch(a, request);
  expect(r.wait).toBe(90000);
  const every = await api.fetch(a, { ...request, every: true });
  expect(every.items.filter((x) => x.aside).map((x) => x.title)).toEqual(["passed"]);
  expect(r.items.map((i) => i.id)).toEqual(["org/repo#5", "org/repo@failed"]);
  expect(r.items[1]).toMatchObject({ reply: null, automatic: false, kind: "ci" });
  expect(ArtifactContent.parse(r.items[0]?.change)).toMatchObject({
    files: [
      { hunks: [{ context: "fn" }, { old_start: 7, lines: [{ sign: "+", text: "c" }] }], more: 0 },
      { hunks: [] }
    ]
  });
  expect((await api.fetch(a, { ...request, cursor: r.cursor })).items).toEqual([]);
  expect(conditional).toBe(new Date(updated_at).toUTCString());
});
it("checks existing comments, approval and merge state", async () => {
  const posted: string[] = [];
  const api = await mock(({ pathname }, req, _res, body) => {
    if (req.method !== "GET") {
      posted.push(body);
      return { id: 5, merged: true, sha: "commit" };
    }
    if (pathname.endsWith("/comments"))
      return [{ id: 5, user: { login: "me" }, body: "ok\n\n<!-- octree:abc -->" }];
    if (pathname.endsWith("/reviews"))
      return [{ id: 5, user: { login: "me" }, state: "APPROVED", commit_id: "seen" }];
    if (pathname.endsWith("/5")) return { ...pr, merged: true };
    return { allow_squash_merge: true };
  });
  const meta = { head: "seen" };
  for (const msg of [
    out,
    { ...out, meta, action: "approve" as const },
    { ...out, meta, kind: "merge" as const }
  ]) {
    expect(await api.lookup(a, msg)).toBeTruthy();
    await api.send(a, msg);
  }
  expect(posted.map((x) => JSON.parse(x) as unknown)).toEqual([
    { body: "ok\n\n<!-- octree:abc -->" },
    { event: "APPROVE", commit_id: "seen", body: "ok" },
    { merge_method: "squash", sha: "seen" }
  ]);
});
it("does not follow redirects or expose errors", async () => {
  let calls = 0;
  const api = await mock((_url, _req, res) => {
    calls++;
    res.writeHead(calls === 1 ? 302 : calls === 2 ? 403 : 401, {
      Location: "/other",
      "X-RateLimit-Remaining": "0",
      "X-RateLimit-Reset": "1900000000"
    });
    return { message: "private" };
  });
  await expect(api.connect(a.credential)).rejects.toMatchObject({ code: "not_connected" });
  expect(calls).toBe(1);
  await expect(api.connect(a.credential)).rejects.toMatchObject({
    code: "rate_limited",
    until: 1900000000000
  });
  await expect(api.connect(a.credential)).rejects.toMatchObject({ code: "auth_expired" });
});
it("closes reviewed requests, merged PRs and issues answered outside Octree", async () => {
  const api = await mock(({ pathname }) => {
    if (pathname === "/notifications")
      return [
        {
          id: "42",
          repository,
          reason: "review_requested",
          updated_at,
          subject: { type: "PullRequest", url: "https://api.github.com/repos/org/repo/pulls/5" }
        }
      ];
    if (pathname.endsWith("/5/reviews"))
      return [{ id: 3, user: { login: "me" }, state: "APPROVED", submitted_at: updated_at }];
    if (pathname.endsWith("/5")) return pr;
    if (pathname.endsWith("/6")) return { ...pr, pull_request: {}, merged: true };
    if (pathname.endsWith("/7")) return pr;
    if (pathname.endsWith("/7/comments"))
      return [{ id: 4, user: { login: "me" }, body: "ok", created_at: updated_at }];
    return [];
  });
  const open = ["org/repo#5", "org/repo#6", "org/repo#7"];
  const r = await api.fetch(a, { feed: "mine", cursor: null, since: 0, scopes: null, open });
  expect(r.items).toEqual([]);
  expect(r.closed).toEqual(open);
});
it("does not take an approval of an older version for a new one", async () => {
  const api = await mock(() => [{ id: 5, user: { login: "me" }, state: "APPROVED", commit_id: "old" }]);
  const approve = (head: string) => ({ ...out, action: "approve" as const, meta: { head } });
  expect(await api.lookup(a, approve("new"))).toBeNull();
  expect(await api.lookup(a, approve("old"))).toBe("review:5");
});
it("never approves or merges commits the user has not seen", async () => {
  const posted: string[] = [];
  const api = await mock(({ pathname }, req) => {
    if (req.method !== "GET") posted.push(pathname);
    return { ...pr, head: { ref: "topic", sha: "pushed-later" } };
  });
  for (const msg of [
    { ...out, action: "approve" as const, meta: { head: "seen" } },
    { ...out, kind: "merge" as const, meta: { head: "seen" } },
    // 版を覚える前に取り込んだもの
    { ...out, action: "approve" as const }
  ])
    await expect(api.send(a, msg)).rejects.toMatchObject({ code: "duplicate" });
  expect(posted).toEqual([]);
});
it("shows the new change when commits are added to an open pull request", async () => {
  const api = await mock(({ pathname }) =>
    pathname === "/notifications"
      ? []
      : pathname.endsWith("/files")
        ? [{ filename: "added-later", additions: 1, deletions: 0 }]
        : pathname.endsWith("/5")
          ? { ...pr, pull_request: {} }
          : []
  );
  const request = { feed: "mine" as const, since: 0, scopes: null, open: ["org/repo#5"], cursor: null };
  const stale = await api.fetch(a, { ...request, heads: { "org/repo#5": "old" } });
  expect(stale.items).toEqual([]);
  expect(stale.updated?.[0]).toMatchObject({
    reply: { meta: { head: "seen" } },
    change: { files: [{ path: "added-later" }] }
  });
  expect((await api.fetch(a, { ...request, heads: { "org/repo#5": "seen" } })).updated).toEqual([]);
});
it("checks open threads only now and then", async () => {
  let checks = 0;
  const api = await mock(({ pathname }) => {
    if (pathname === "/notifications") return [];
    checks++;
    return pathname.endsWith("/5") ? pr : [];
  });
  const request = { feed: "mine" as const, since: 0, scopes: null, open: ["org/repo#5"] };
  const first = await api.fetch(a, { ...request, cursor: null });
  const before = checks;
  expect(before).toBeGreaterThan(0);
  const second = await api.fetch(a, { ...request, cursor: first.cursor });
  await api.fetch(a, { ...request, cursor: second.cursor });
  expect(checks).toBe(before);
});
it("puts failures of one branch together with the reason, and closes them once fixed", async () => {
  const notice = (id: string, hour: string) => ({
    id,
    repository,
    reason: "ci_activity",
    updated_at: `2026-01-02T${hour}:00:30Z`,
    subject: { type: "CheckSuite", title: "CI workflow run failed for main branch", url: null }
  });
  const run = (id: number, hour: string, conclusion = "failure") => ({
    id,
    name: "CI",
    display_title: "feat: " + id,
    html_url: "https://github.com/org/repo/actions/runs/" + id,
    created_at: `2026-01-02T${hour}:00:00Z`,
    updated_at: `2026-01-02T${hour}:00:00Z`,
    status: "completed",
    conclusion
  });
  let passed = false;
  const api = await mock(({ pathname, searchParams }) => {
    if (pathname === "/notifications") return passed ? [] : [notice("2", "05"), notice("1", "03")];
    if (pathname.endsWith("/actions/runs")) {
      const failed = [run(20, "05"), run(10, "03")];
      return {
        workflow_runs: searchParams.get("status")
          ? failed
          : passed
            ? [run(30, "06", "success"), ...failed]
            : failed
      };
    }
    if (pathname === "/repos/org/repo") return { default_branch: "main" };
    if (pathname.endsWith("/pulls")) return [];
    if (pathname.endsWith("/jobs"))
      return {
        jobs: [
          { id: 7, name: "check", conclusion: "failure", steps: [{ name: "Test", conclusion: "failure" }] }
        ]
      };
    return [{ annotation_level: "failure", message: "Exit code 1" }];
  });
  const id = "org/repo@CI workflow run failed for main branch";
  const request = { feed: "mine" as const, since: 0, scopes: null, cursor: null, open: [id] };
  const first = await api.fetch(a, request);
  expect(first.items).toMatchObject([
    {
      id,
      kind: "ci",
      title: "CI failed on main",
      line: "Failed at Test",
      main: true,
      broke: false,
      reply: null,
      url: "https://github.com/org/repo/actions/runs/20",
      messages: [
        { id: "1", from: { name: "repo" }, body: "feat: 10" },
        { id: "2", body: "feat: 20\n\n✕ check › Test\n  Exit code 1" }
      ]
    }
  ]);
  expect(first.closed).toEqual([]);
  passed = true;
  expect(await api.fetch(a, request)).toMatchObject({ closed: [id], why: { [id]: "passed" } });
});
// 1つの枝の失敗だけがあるリポジトリ
function ciRepo(o: {
  branch: string;
  title?: string;
  message?: string;
  pulls?: object[];
  before?: string;
  after?: string;
}) {
  const run = (id: number, hour: string, conclusion: string) => ({
    id,
    name: "CI",
    display_title: "change",
    html_url: "https://github.com/org/repo/actions/runs/" + id,
    created_at: `2026-01-02T${hour}:00:00Z`,
    updated_at: `2026-01-02T${hour}:05:00Z`,
    status: "completed",
    conclusion
  });
  const failed = run(2, "05", "failure");
  return mock(({ pathname, searchParams }) => {
    if (pathname === "/notifications")
      return [
        {
          id: "1",
          repository,
          reason: "ci_activity",
          updated_at: "2026-01-02T05:05:30Z",
          subject: {
            type: "CheckSuite",
            title: o.title ?? `CI workflow run failed for ${o.branch} branch`,
            url: null
          }
        }
      ];
    if (pathname.endsWith("/actions/runs"))
      return {
        workflow_runs: searchParams.get("status")
          ? [failed]
          : [
              ...(o.after ? [run(3, "06", o.after)] : []),
              failed,
              ...(o.before ? [run(1, "04", o.before)] : [])
            ]
      };
    if (pathname === "/repos/org/repo") return { default_branch: "main" };
    if (pathname.endsWith("/pulls")) {
      expect(searchParams.get("head")).toBe("org:" + o.branch);
      return o.pulls ?? [];
    }
    if (pathname.endsWith("/jobs"))
      return {
        jobs: [
          {
            id: 7,
            name: "check",
            conclusion: "failure",
            steps: [{ name: "Run pnpm test", conclusion: "failure" }]
          }
        ]
      };
    return [{ annotation_level: "failure", message: o.message ?? "Exit code 1" }];
  }).then((api) => api.fetch(a, { feed: "mine", since: 0, scopes: null, cursor: null, open: [] }));
}
const pull = (closed_at: string | null, merged = true) => ({
  state: closed_at ? "closed" : "open",
  closed_at,
  merged_at: merged ? closed_at : null,
  head: { ref: "topic" }
});
it.each([
  ["merged after the failure", [pull("2026-01-02T05:30:00Z")], "merged"],
  // 落ちる前に取り込んでいても、動きはじめたあとなら、もう見なくてよい
  ["merged while it was running", [pull("2026-01-02T05:01:00Z")], "merged"],
  ["closed without merging", [pull("2026-01-02T05:30:00Z", false)], "dropped"],
  ["still open", [pull(null)], undefined],
  ["reopened as another PR", [pull("2026-01-02T05:30:00Z"), pull(null)], undefined],
  ["pushed again after the merge", [pull("2026-01-02T04:00:00Z")], undefined],
  ["without a PR", [], undefined]
])("settles a failed branch by its PR: %s", async (_, pulls, how) => {
  const id = "org/repo@CI workflow run failed for topic branch";
  const r = await ciRepo({ branch: "topic", pulls });
  expect(r.items).toMatchObject([{ id, title: "CI failed on topic", main: false }]);
  expect(r.closed).toEqual(how ? [id] : []);
  expect(r.why?.[id]).toBe(how);
});
it("never settles the default branch by a PR", async () => {
  const pulls = [{ ...pull("2026-01-02T05:30:00Z"), head: { ref: "main" } }];
  expect((await ciRepo({ branch: "main", pulls })).closed).toEqual([]);
});
it("keeps a retry with the first failure, and closes it when a later run passed", async () => {
  const id = "org/repo@CI workflow run failed for main branch";
  const title = "CI workflow run, Attempt #2 failed for main branch";
  const r = await ciRepo({ branch: "main", title, after: "success" });
  expect(r).toMatchObject({ items: [{ id }], closed: [id], why: { [id]: "passed" } });
});
it.each([
  ["success", "main", true],
  ["failure", "main", false],
  ["success", "topic", false]
])("tells when the default branch has just broken: after %s on %s", async (before, branch, broke) => {
  expect((await ciRepo({ branch, before })).items[0]?.broke).toBe(broke);
});
it.each([
  [
    "The job was not started because recent account payments have failed or your spending limit needs to be increased.",
    "Didn’t start: GitHub billing problem"
  ],
  [
    "1) tests/e2e/voice.spec.ts:213:1 › slow\n2) tests/e2e/voice.spec.ts:9:1",
    "Tests failed in voice.spec.ts"
  ],
  ["FAIL a.test.ts b.test.ts test_api.py", "Tests failed in a.test.ts and 2 more"],
  ["Exit code 1", "Failed at pnpm test"]
])("puts the cause of a failure in one line", async (message, line) => {
  expect((await ciRepo({ branch: "topic", message })).items[0]?.line).toBe(line);
});
