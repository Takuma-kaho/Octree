import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { OpParsed } from "@shared/ops";
import { all, insert, one, run, type Db } from "../../db";
import { command } from "../../git/command";
import { repository } from "../../git/publish";
import type { Stream } from "../../engines/runtime-stream";
import type { Workspaces } from "../../engines/types";
import { folderRepos } from "../../ops/projects";
import { linkPull } from "../../ops/code-change";
import { changed, fail, type Context } from "../../ops/context";
import { account } from "../accounts";
import type { Connector } from "../types";
import type { Api } from "./api";

interface Target {
  connector_id: string;
  repo: string;
  secret: string;
}
export function target(db: Db, key: string): Target | undefined {
  const folder = one(
    db,
    `SELECT f.path,f.github_repo FROM runs r JOIN items i ON i.id=r.item_id
    JOIN project_folders f ON f.project_id=i.project_id AND (r.folder_id IS NULL OR f.id=r.folder_id)
    WHERE r.id=? AND i.deleted_at IS NULL AND i.mode='ask_first' ORDER BY f.seq LIMIT 1`,
    key
  );
  if (!folder) return;
  const repos = folderRepos({
    path: String(folder.path),
    github_repo: typeof folder.github_repo === "string" ? folder.github_repo : null
  });
  if (!repos.length) return;
  for (const row of all(
    db,
    `SELECT c.id,c.secret_ref,s.remote_id FROM connectors c JOIN connector_scopes s ON c.id=s.connector_id
    WHERE c.service='github' AND c.state='connected' AND c.enabled AND c.agents_allowed AND s.selected
    ORDER BY c.rowid,s.rowid`
  )) {
    const repo = String(row.remote_id);
    if (/^[\w.-]+\/[\w.-]+$/.test(repo) && repos.includes(repo.toLowerCase()))
      return { connector_id: String(row.id), repo, secret: String(row.secret_ref) };
  }
}
export function workflows(cwd: string) {
  try {
    return readdirSync(join(cwd, ".github/workflows"), { withFileTypes: true }).some(
      (f) => f.isFile() && /\.ya?ml$/i.test(f.name)
    );
  } catch {
    return false;
  }
}
interface RemotePull {
  created_at: string;
  state: string;
  number: number;
  html_url: string;
  head: { ref: string; sha: string; repo?: { full_name: string } };
  base: { ref: string };
}
async function find(api: Api, repo: string, branch: string) {
  const query = new URLSearchParams({ state: "open", head: repo.split("/")[0] + ":" + branch });
  const rows = await api.json<RemotePull[]>("/repos/" + repo + "/pulls?" + query.toString());
  return rows.find(
    (p) =>
      p.head.ref === branch && (!p.head.repo || p.head.repo.full_name.toLowerCase() === repo.toLowerCase())
  );
}
// 作成の返事が届く前に落ちても、別のコピーから送った先の枝を見失わない
async function lastPush(db: Db, s: Stream, repo: string) {
  const row = one(
    db,
    `SELECT json_extract(payload,'$.branch') branch,json_extract(payload,'$.head') head
    FROM run_events WHERE run_id=? AND event_type='pull_push' AND json_extract(payload,'$.repo')=?
    ORDER BY seq DESC LIMIT 1`,
    s.run,
    repo
  );
  if (row && row.head === (await command("git", ["rev-parse", "HEAD"], s.cwd, {}, 5000)))
    return String(row.branch);
}
function save(ctx: Context, s: Stream, t: Target, p: RemotePull, head: string, auto: boolean) {
  const { db, now } = ctx;
  run(db, "DELETE FROM pulls WHERE id=?", s.item);
  insert(db, "pulls", {
    id: s.item,
    connector_id: t.connector_id,
    repo: t.repo,
    number: p.number,
    url: p.html_url,
    branch: p.head.ref,
    base: p.base.ref,
    head,
    state: "checking",
    auto_merge: auto,
    pushed_at: now,
    details: {}
  });
  run(db, "DELETE FROM run_events WHERE run_id=? AND event_type='pull_push'", s.run);
  linkPull(db, s.item);
  s.published = true;
  changed(ctx, s.item, true);
}
const followed = (db: Db, repo: string, number: number) =>
  !!one(
    db,
    `SELECT 1 FROM pulls p JOIN items i ON i.id=p.id WHERE p.repo=? AND p.number=?
     AND p.state NOT IN ('merged','closed') AND i.deleted_at IS NULL`,
    repo,
    number
  );
export function adoption(db: Db, s: Stream, github: Connector) {
  const t = target(db, s.run);
  if (
    !t ||
    !github.githubApi ||
    one(db, "SELECT 1 FROM pulls WHERE id=? AND state NOT IN ('merged','closed')", s.item)
  )
    return;
  const apiFor = github.githubApi;
  const signal = AbortSignal.timeout(5000);
  return (async () => {
    const branch =
      (await lastPush(db, s, t.repo)) ?? (await repository(s.cwd, t.repo, () => {}, 5000).counterpart());
    if (!branch || signal.aborted || !db.isOpen) return;
    const current = target(db, s.run);
    if (current?.connector_id !== t.connector_id || current.secret !== t.secret || current.repo !== t.repo)
      return;
    const api = await apiFor(account(db, t.connector_id).auth, signal);
    const info = await api.json<{ default_branch: string }>("/repos/" + t.repo);
    if (branch === info.default_branch) return;
    const p = await find(api, t.repo, branch);
    // 同じ枝に前からあった PR や、別の案件が追っている PR を、関係のない回に結び付けない
    const began = Number(one(db, "SELECT started_at FROM runs WHERE id=?", s.run)?.started_at) - 120000;
    if (p && Date.parse(p.created_at) >= began && !followed(db, t.repo, p.number))
      return (ctx: Context) => {
        const current = target(db, s.run);
        if (
          current?.connector_id === t.connector_id &&
          current.secret === t.secret &&
          current.repo === t.repo &&
          !one(db, "SELECT 1 FROM pulls WHERE id=? AND state NOT IN ('merged','closed')", s.item)
        )
          save(ctx, s, t, p, p.head.sha, false);
      };
  })();
}
export interface PreparedPull {
  save(ctx: Context): { number: number; url: string };
}
export async function publishPull(
  db: Db,
  s: Stream,
  option: string,
  input: OpParsed<"open_pull_request">,
  workspaces: Workspaces,
  github: Connector,
  clock: () => number,
  active: () => boolean
): Promise<PreparedPull> {
  const t = target(db, s.run);
  if (!t || !github.githubApi) fail("not_allowed");
  const check = () => {
    if (!active()) fail("not_allowed");
    const current = target(db, s.run);
    const row = one(
      db,
      `SELECT o.pull_action,r.base,r.copy_path FROM options o JOIN decisions d ON d.option_id=o.id
      JOIN runs r ON r.item_id=d.item_id JOIN items i ON i.id=d.item_id
      WHERE o.id=? AND o.connector_id=? AND d.decided_by='user' AND d.undone_at IS NULL
      AND r.id=? AND r.state='working' AND i.state='in_progress' AND i.work_state='working'`,
      option,
      t.connector_id,
      s.run
    );
    if (
      !row?.pull_action ||
      !current ||
      current.connector_id !== t.connector_id ||
      current.secret !== t.secret ||
      current.repo !== t.repo
    )
      fail("not_allowed");
    return row;
  };
  const row = check();
  const old = one(db, "SELECT * FROM pulls WHERE id=? AND state NOT IN ('merged','closed')", s.item);
  if (old && (old.repo !== t.repo || old.connector_id !== t.connector_id)) fail("not_allowed");
  if (s.published && old)
    return {
      save() {
        check();
        return { number: Number(old.number), url: String(old.url) };
      }
    };
  if (!!old !== ["fix", "update"].includes(String(row.pull_action))) fail("not_allowed");
  if (!row.base || !workspaces.changedPaths)
    fail("invalid_request", "Check the changes in the project folder.");
  const api = await github.githubApi(account(db, t.connector_id).auth);
  check();
  const path = "/repos/" + t.repo;
  if (old) {
    // 片づいた PR に送ると、消した枝がよみがえり、直したものも宙に浮く
    const { state } = await api.json<RemotePull>(path + "/pulls/" + String(old.number));
    check();
    if (state !== "open") {
      run(
        db,
        "UPDATE pulls SET state='closed',auto_merge=0 WHERE id=? AND number=?",
        s.item,
        Number(old.number)
      );
      fail(
        "invalid_request",
        "This pull request was already merged or closed on GitHub. Finish with a short summary: Octree then offers a new one."
      );
    }
  }
  const base = old ? String(old.base) : (await api.json<{ default_branch: string }>(path)).default_branch;
  check();
  const prior = old ? undefined : await lastPush(db, s, t.repo);
  const paths = await workspaces.changedPaths(s.cwd, String(row.base));
  check();
  const { branch, head } = await repository(s.cwd, t.repo, check).push(
    input,
    base,
    old ? String(old.branch) : (prior ?? null),
    !!row.copy_path,
    paths,
    s.run
  );
  check();
  // エージェントが自分で送っていれば、先頭の版が変わっている
  if (old && head === old.head) fail("invalid_request", "There are no changes to push.");
  let p: RemotePull | undefined = old
    ? {
        created_at: "",
        state: "open",
        number: Number(old.number),
        html_url: String(old.url),
        base: { ref: base },
        head: { ref: branch, sha: head }
      }
    : await find(api, t.repo, branch);
  if (!p) {
    check();
    insert(db, "run_events", {
      run_id: s.run,
      event_type: "pull_push",
      payload: { repo: t.repo, branch, head },
      at: clock()
    });
    p = await api.json<RemotePull>(path + "/pulls", "POST", {
      base,
      head: branch,
      title: input.title,
      body: input.body
    });
  }
  const pull = p;
  return {
    save(ctx) {
      check();
      save(
        ctx,
        s,
        t,
        pull,
        head,
        row.pull_action === "auto" && pull.head.sha === head && pull.base.ref === base
      );
      return { number: pull.number, url: pull.html_url };
    }
  };
}
