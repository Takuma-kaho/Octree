import { Failure } from "../../ops/context";
import type { Incoming } from "../types";
import type { Api } from "./api";
import type { Notice } from "./thread";

interface Run {
  id: number;
  name: string;
  display_title: string;
  html_url: string;
  updated_at: string;
  status: string;
  conclusion: string | null;
}
interface Job {
  id: number;
  name: string;
  conclusion: string | null;
  steps?: { name: string; conclusion: string | null }[];
}
// 知らせには題しかない。"CI workflow run failed for main branch"
const pattern = /^(.+?) workflow run .+ for (.+) branch$/;
// 同じ作業・同じ枝の失敗は、1つの会話にまとめる
export const ciId = (n: Notice) => n.repository.full_name + "@" + n.subject.title;

async function runs(api: Api, repo: string, title: string, failed: boolean) {
  const [, workflow, branch] = pattern.exec(title) ?? [];
  if (!workflow || !branch) return [];
  const query = new URLSearchParams({ branch, per_page: "20", ...(failed ? { status: "failure" } : {}) });
  const { workflow_runs } = await api.json<{ workflow_runs: Run[] }>(
    "/repos/" + repo + "/actions/runs?" + query.toString()
  );
  return workflow_runs.filter((r) => r.name === workflow);
}
async function reasons(api: Api, repo: string, run: Run) {
  const { jobs } = await api.json<{ jobs: Job[] }>("/repos/" + repo + "/actions/runs/" + run.id + "/jobs");
  const lines: string[] = [];
  for (const job of jobs.filter((j) => j.conclusion === "failure").slice(0, 5)) {
    const steps = job.steps?.filter((s) => s.conclusion === "failure").map((s) => s.name) ?? [];
    const notes = await api.json<{ annotation_level: string; message: string }[]>(
      "/repos/" + repo + "/check-runs/" + job.id + "/annotations?per_page=20"
    );
    const why = notes.filter((x) => x.annotation_level === "failure").slice(0, 3);
    lines.push(
      "✕ " + [job.name, ...steps].join(" › "),
      ...why.map((x) => "  " + x.message.trim().slice(0, 500))
    );
  }
  return lines.join("\n");
}
// notices は同じ会話のもので、新しい順。くわしい理由は、いちばん新しい失敗だけ読む
export async function ciThread(api: Api, notices: Notice[]): Promise<Incoming> {
  const [n] = notices as [Notice, ...Notice[]];
  const repo = n.repository.full_name,
    title = n.subject.title;
  let url = "https://github.com/" + repo + "/actions";
  const bodies = new Map<string, string>();
  try {
    const failed = await runs(api, repo, title, true);
    for (const notice of notices) {
      // 知らせより前の、いちばん近い失敗
      const run = failed.find((r) => Date.parse(r.updated_at) <= Date.parse(notice.updated_at) + 60000);
      if (!run) continue;
      if (notice === n) url = run.html_url;
      const why = notice === n ? await reasons(api, repo, run) : "";
      bodies.set(notice.id, [run.display_title, why].filter(Boolean).join("\n\n"));
    }
  } catch (error) {
    // くわしいことが読めなくても、失敗したことは知らせる
    if (error instanceof Failure && ["auth_expired", "rate_limited"].includes(error.code)) throw error;
  }
  return {
    id: ciId(n),
    scope: repo,
    title,
    url,
    kind: "ci",
    automatic: false,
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
// あとの実行が通っていれば、もう見なくてよい
export async function fixed(api: Api, id: string) {
  const at = id.indexOf("@");
  const last = (await runs(api, id.slice(0, at), id.slice(at + 1), false)).find(
    (r) => r.status === "completed"
  );
  return last?.conclusion === "success";
}
