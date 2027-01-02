import { fail } from "../../ops/context";
import type { Api } from "./api";
import { checkReason } from "./ci";
import type { CodeChange } from "../../ops/code-change";
import { diff, type FileDiff } from "./thread";

interface Pull {
  state: string;
  merged: boolean;
  head: { sha: string; ref: string };
  base: { ref: string };
  draft?: boolean;
  additions: number;
  deletions: number;
  mergeable: boolean | null;
  mergeable_state: string;
}
interface Check {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
}
interface Status {
  context: string;
  state: string;
  description: string | null;
}
interface Row {
  name: string;
  result: string;
  failed?: boolean;
}
export interface Report {
  head: string;
  base: string;
  branch: string;
  state: "merged" | "closed" | "checking" | "failed" | "blocked" | "passed";
  total: number;
  passed: number;
  question?: string;
  fix?: boolean;
  ready?: boolean;
  rows: Row[];
  errors: string[];
  // マージされる中身そのもの
  change?: CodeChange;
}
interface Suite {
  status: string;
  conclusion: string | null;
  latest_check_runs_count: number;
  app?: { slug?: string; name?: string } | null;
}
// 送ってから、チェックがそろうまで待つ長さ
const START_MS = 120000;
// 先のジョブが終わるまで、次のジョブは一覧に出ない。全部通って見えても、ワークフローがまだ続いていれば待つ。
// チェックを1つも出さないアプリのものは、いつまでも終わらないので数えない
const unfinished = (s: Suite, age: number) =>
  s.status !== "completed" &&
  (s.latest_check_runs_count > 0 || (s.app?.slug === "github-actions" && age < START_MS));
// ワークフローの書きまちがいなどで始まりもしなかったものは、チェックには出ない
const unstarted = (s: Suite) =>
  s.latest_check_runs_count === 0 && ["failure", "startup_failure", "timed_out"].includes(s.conclusion ?? "");
function duration(check: Check) {
  if (!check.started_at || !check.completed_at) return "";
  const seconds = Math.round((Date.parse(check.completed_at) - Date.parse(check.started_at)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  return (seconds >= 60 ? Math.floor(seconds / 60) + "m " : "") + (seconds % 60) + "s";
}
async function pages<T>(api: Api, path: string, key: "check_runs" | "statuses") {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const response = await api.request(path + "?per_page=100&page=" + page);
    const data = (await response.json()) as Record<typeof key, T[]> & { total_count?: number };
    rows.push(...data[key]);
    if (!response.headers.get("link")?.includes('rel="next"')) {
      if (data.total_count !== undefined && rows.length < data.total_count) fail("not_connected");
      return rows;
    }
  }
}
export async function inspectPull(
  api: Api,
  repo: string,
  number: number,
  previous: string,
  age: number,
  reread: boolean
): Promise<Report> {
  const path = "/repos/" + repo;
  const pull = await api.json<Pull>(path + "/pulls/" + number);
  const info: Report = {
    head: pull.head.sha,
    base: pull.base.ref,
    branch: pull.head.ref,
    state: "checking",
    total: 0,
    passed: 0,
    rows: [],
    errors: []
  };
  if (pull.merged || pull.state === "closed") {
    info.state = pull.merged ? "merged" : "closed";
    return info;
  }
  if (pull.state !== "open" || !info.head) fail("not_connected");
  if (reread || previous !== info.head) {
    const files = await api.json<FileDiff[]>(path + "/pulls/" + number + "/files?per_page=100");
    info.change = {
      kind: "code_change",
      added: pull.additions,
      removed: pull.deletions,
      pull_request: null,
      files: files.map(diff)
    };
  }
  const commit = path + "/commits/" + encodeURIComponent(info.head);
  const checks = await pages<Check>(api, commit + "/check-runs", "check_runs");
  const statuses = await pages<Status>(api, commit + "/status", "statuses");
  info.total = checks.length + statuses.length;
  const bad: Row[] = [],
    good: Row[] = [];
  for (const c of checks) {
    if (c.status !== "completed" || !c.conclusion) continue;
    const row = { name: c.name, result: duration(c) };
    if (["success", "neutral", "skipped"].includes(c.conclusion)) good.push(row);
    else {
      bad.push({ ...row, failed: true });
      if (info.errors.length < 3) info.errors.push((await checkReason(api, repo, c.id)) || c.name);
    }
  }
  for (const c of statuses) {
    if (c.state === "success") good.push({ name: c.context, result: "" });
    else if (c.state === "failure" || c.state === "error") {
      bad.push({ name: c.context, result: "", failed: true });
      if (info.errors.length < 3) info.errors.push(c.description?.slice(0, 500) || c.context);
    }
  }
  // ほかに気になるものがないときだけ、ワークフロー全体の様子も見る
  const suites =
    bad.length || good.length < info.total
      ? []
      : (await api.json<{ check_suites: Suite[] }>(commit + "/check-suites?per_page=100")).check_suites;
  for (const s of suites.filter(unstarted)) {
    info.total++;
    bad.push({ name: s.app?.name ?? "GitHub Actions", result: "", failed: true });
    if (info.errors.length < 3) info.errors.push((s.conclusion ?? "failure").replaceAll("_", " "));
  }
  info.passed = good.length;
  info.rows = bad.length ? bad : good.slice(0, 20);
  if (pull.mergeable === false || pull.mergeable_state === "dirty") {
    info.state = "blocked";
    info.fix = true;
    info.question = "This conflicts with " + info.base + ". Fix it?";
  } else if (bad.length) {
    info.state = "failed";
    info.fix = true;
    info.question = bad.length === 1 ? "1 check failed. Fix it?" : bad.length + " checks failed. Fix them?";
  } else if (info.total === info.passed && (info.total || (previous === info.head && age >= START_MS))) {
    const state = pull.mergeable_state;
    if (pull.mergeable === null || state === "unknown" || suites.some((s) => unfinished(s, age))) return info;
    // 送ってすぐは、必須のチェックがまだ並んでいないだけのことがある
    if (age < START_MS && !pull.draft && ["blocked", "unstable"].includes(state)) return info;
    if (pull.mergeable_state === "behind") {
      info.state = "blocked";
      info.fix = true;
      info.question = "This is behind " + info.base + ". Fix it?";
    } else if (pull.draft || pull.mergeable_state === "blocked") {
      info.state = "blocked";
      info.question = "GitHub needs a review before merging";
    } else {
      info.state = "passed";
      info.question = info.total ? "All checks passed. Merge?" : "No checks ran. Merge?";
      info.ready =
        !!info.total && pull.mergeable === true && ["clean", "has_hooks"].includes(pull.mergeable_state);
    }
  }
  return info;
}
