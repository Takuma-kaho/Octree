import { Failure } from "../../ops/context";
import type { Incoming, Settled } from "../types";
import type { Api } from "./api";
import type { Notice } from "./thread";

interface Run {
  id: number;
  name: string;
  display_title: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  status: string;
  conclusion: string | null;
}
interface Pull {
  state: string;
  closed_at: string | null;
  merged_at: string | null;
  head: { ref: string };
}
interface Job {
  id: number;
  name: string;
  conclusion: string | null;
  steps?: { name: string; conclusion: string | null }[];
}
// 知らせには題しかない。"CI workflow run failed for main branch"、やり直しなら "CI workflow run, Attempt #2 failed for main branch"
const pattern = /^(.+?) workflow run(?:, Attempt #\d+)? .+ for (.+) branch$/;
const parse = (title: string) => {
  const [, workflow, branch] = pattern.exec(title) ?? [];
  return workflow && branch ? { workflow, branch } : null;
};
// 同じ作業・同じ枝の失敗は、やり直しも含めて、1つの会話にまとめる
export const ciId = (n: Notice) =>
  n.repository.full_name + "@" + n.subject.title.replace(/( workflow run), Attempt #\d+/, "$1");

async function runs(api: Api, repo: string, title: string, failed: boolean) {
  const at = parse(title);
  if (!at) return [];
  const query = new URLSearchParams({
    branch: at.branch,
    per_page: "20",
    ...(failed ? { status: "failure" } : {})
  });
  const { workflow_runs } = await api.json<{ workflow_runs: Run[] }>(
    "/repos/" + repo + "/actions/runs?" + query.toString()
  );
  return workflow_runs.filter((r) => r.name === at.workflow);
}
async function isDefault(api: Api, repo: string, title: string) {
  const { default_branch } = await api.json<{ default_branch: string }>("/repos/" + repo);
  return default_branch === parse(title)?.branch;
}
// 一覧の行に出す、短い原因。分からなければ null
function cause(failed: { job: string; steps: string[]; notes: string[] }[]) {
  const text = failed.flatMap((f) => f.notes).join("\n");
  if (/job was not started because .*(payment|spending limit)/i.test(text))
    return "Didn’t start: GitHub billing problem";
  const files = [...new Set(text.match(/[\w.-]+[._](?:test|spec)\.\w+|\btest_\w+\.py\b/g))];
  if (files[0])
    return "Tests failed in " + files[0] + (files.length > 1 ? " and " + (files.length - 1) + " more" : "");
  const [first] = failed;
  return first ? "Failed at " + (first.steps[0]?.replace(/^Run /, "") ?? first.job).slice(0, 60) : null;
}
export function ciBranch(id: string) {
  return parse(id.slice(id.indexOf("@") + 1))?.branch;
}
async function notesFor(api: Api, repo: string, id: number) {
  const notes = await api.json<{ annotation_level: string; message: string }[]>(
    "/repos/" + repo + "/check-runs/" + id + "/annotations?per_page=20"
  );
  return notes.filter((x) => x.annotation_level === "failure").map((x) => x.message.trim());
}
export async function checkReason(api: Api, repo: string, id: number) {
  const notes = (await notesFor(api, repo, id).catch(unlessBlocked)) ?? [];
  // 実行係が必ず付ける決まり文句は、理由にならない
  const note = notes.find((n) => !/^Process completed with exit code \d+\.?$/.test(n));
  if (note) return note.slice(0, 500);
  const job = await api.json<Job>("/repos/" + repo + "/actions/jobs/" + id).catch(unlessBlocked);
  return job?.steps?.find((s) => s.conclusion === "failure")?.name;
}
async function reasons(api: Api, repo: string, run: Run) {
  const { jobs } = await api.json<{ jobs: Job[] }>("/repos/" + repo + "/actions/runs/" + run.id + "/jobs");
  const failed = [];
  for (const job of jobs.filter((j) => j.conclusion === "failure").slice(0, 5)) {
    failed.push({
      job: job.name,
      steps: job.steps?.filter((s) => s.conclusion === "failure").map((s) => s.name) ?? [],
      notes: await notesFor(api, repo, job.id)
    });
  }
  return {
    line: cause(failed),
    text: failed
      .flatMap((f) => [
        "✕ " + [f.job, ...f.steps].join(" › "),
        ...f.notes.slice(0, 3).map((x) => "  " + x.slice(0, 500))
      ])
      .join("\n")
  };
}
// くわしいことが読めなくても、失敗したことは知らせる。鍵と回数の失敗だけは、あとでやり直す
function unlessBlocked(error: unknown) {
  if (error instanceof Failure && ["auth_expired", "rate_limited"].includes(error.code)) throw error;
}
// notices は同じ会話のもので、新しい順。くわしい理由は、いちばん新しい失敗だけ読む
export async function ciThread(api: Api, notices: Notice[]): Promise<Incoming> {
  const [n] = notices as [Notice, ...Notice[]];
  const repo = n.repository.full_name,
    title = n.subject.title,
    at = parse(title);
  let url = "https://github.com/" + repo + "/actions",
    line: string | null = null,
    main = false,
    broke = false;
  const bodies = new Map<string, string>();
  try {
    const failed = await runs(api, repo, title, true);
    const found = new Set<number>();
    for (const notice of notices) {
      // 知らせより前の、いちばん近い失敗
      const run = failed.find((r) => Date.parse(r.updated_at) <= Date.parse(notice.updated_at) + 60000);
      if (!run) continue;
      found.add(run.id);
      let why = "";
      if (notice === n) {
        url = run.html_url;
        ({ text: why, line } = await reasons(api, repo, run));
      }
      bodies.set(notice.id, [run.display_title, why].filter(Boolean).join("\n\n"));
    }
    const ended = (await runs(api, repo, title, false)).filter((r) =>
      ["success", "failure"].includes(r.conclusion ?? "")
    );
    main = await isDefault(api, repo, title);
    broke = main && ended.some((r, i) => found.has(r.id) && ended[i + 1]?.conclusion === "success");
  } catch (error) {
    unlessBlocked(error);
  }
  return {
    id: ciId(n),
    scope: repo,
    title: at ? at.workflow + " failed on " + at.branch : title,
    url,
    kind: "ci",
    automatic: false,
    line,
    main,
    broke,
    messages: notices
      .map((x) => ({
        id: x.id,
        from: { name: repo.split("/")[1] ?? repo, address: repo },
        mine: false,
        at: Date.parse(x.updated_at),
        body: bodies.get(x.id) || title,
        files: []
      }))
      .reverse(),
    reply: null,
    change: null
  };
}
// もう見なくてよいか。あとの実行が通ったか、その枝の PR が片づいていればよい
export async function settled(api: Api, id: string): Promise<Settled | null> {
  const at = id.indexOf("@"),
    repo = id.slice(0, at),
    title = id.slice(at + 1),
    branch = parse(title)?.branch;
  const last = (await runs(api, repo, title, false)).find((r) => r.status === "completed");
  if (!last || !branch) return null;
  if (last.conclusion === "success") return "passed";
  const query = new URLSearchParams({
    head: repo.split("/")[0] + ":" + branch,
    state: "all",
    per_page: "20"
  });
  const pulls = (await api.json<Pull[]>("/repos/" + repo + "/pulls?" + query.toString())).filter(
    (p) => p.head.ref === branch
  );
  if (!pulls.length || pulls.some((p) => p.state === "open")) return null;
  // PR が片づいたあとに動いたものは、その枝でまだ作業している
  const pr = pulls.find((p) => Date.parse(p.closed_at ?? "") >= Date.parse(last.created_at));
  if (!pr || (await isDefault(api, repo, title))) return null;
  return pr.merged_at ? "merged" : "dropped";
}
// 来たばかりのもの。確かめられなければ、そのまま出す
export const settledNow = (api: Api, id: string) =>
  settled(api, id).catch((error: unknown) => {
    unlessBlocked(error);
    return null;
  });
