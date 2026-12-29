import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { all, one } from "../../app/main/db";
import { createBackend } from "../../app/main/ops/entry";
import { repoAddress, reserveJob } from "../../app/main/ops/projects";
import { createWorkspaces } from "../../app/main/git";
import { liveDialogs } from "../../app/main/git/dialogs";
import { staging } from "../../app/main/git/staging";

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "octree-git-")));
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}
function repo() {
  const root = join(dir, "repo");
  git(dir, "init", "-b", "main", root);
  mkdirSync(join(root, "sub"));
  writeFileSync(join(root, "sub", "a"), "a");
  git(root, "add", ".");
  git(root, "commit", "-m", "first");
  return root;
}
it("本物の初期状態を全消去後も保ち、どちら向きにも混在を断る", () => {
  const path = join(dir, "app.db");
  const b = createBackend({ mode: "live", path, language: "ja" });
  try {
    for (let i = 0; i < 2; i++) {
      expect(b.call("get_overview", {}).ok).toBe(true);
      for (const table of [
        "items",
        "projects",
        "connectors",
        "rules",
        "mcp_servers",
        "client_apps",
        "automations"
      ])
        expect(one(b.db, "SELECT 1 FROM " + table)).toBeUndefined();
      expect(all(b.db, "SELECT key FROM settings")).toEqual([{ key: "language" }]);
      expect(all(b.db, "SELECT engine,checked_at FROM agents ORDER BY rowid")).toEqual(
        ["claude_code", "codex"].map((engine) => ({ engine, checked_at: null }))
      );
      expect(b.call("delete_all", {}).ok).toBe(true);
    }
  } finally {
    b.close();
  }
  expect(() => createBackend({ path })).toThrow(/本物/);
  const demo = join(dir, "demo.db");
  createBackend({ path: demo }).close();
  expect(() => createBackend({ path: demo, mode: "live" })).toThrow(/本物/);
});
it("作業場所の下のフォルダを保ち、未保存の変更と未統合のコミットを残す", async () => {
  const ws = createWorkspaces(dir);
  const root = repo();
  expect(await ws.createCopy(dir, "plain")).toBeNull();
  const empty = join(dir, "empty");
  git(dir, "init", empty);
  expect(await ws.createCopy(empty, "empty")).toBeNull();
  const copy = await ws.createCopy(join(root, "sub"), "run_1");
  expect(copy?.path).toBe(join(dir, "copies", "run_1", "sub"));
  const file = join(copy!.path, "a");
  writeFileSync(file, "changed");
  expect(await ws.removeCopy(copy!.path)).toBe(false);
  git(copy!.path, "commit", "-am", "change");
  expect(await ws.removeCopy(copy!.path)).toBe(false);
  git(root, "merge", "--ff-only", copy!.branch);
  expect(await ws.removeCopy(copy!.path)).toBe(true);
  expect(await ws.removeCopy(root)).toBe(false);
});
it("予約中もほかの操作ができ、同じIDで二重に作らない", async () => {
  const wait = Promise.withResolvers<void>();
  const b = createBackend({ dialogs: { createFolder: () => wait.promise } });
  try {
    const input = { name: "App", op_id: "same" };
    const first = b.call("create_folder", input);
    expect(b.db.isTransaction).toBe(false);
    expect(b.call("archive_project", { project_id: "prj_01" }).ok).toBe(true);
    expect(await b.call("create_folder", input)).toMatchObject({ error: { code: "duplicate" } });
    const second = b.call("create_folder", { name: "App" });
    wait.resolve();
    expect(await second).toMatchObject({ value: { path: "~/Octree/Projects/App-2" } });
    expect(await b.call("create_folder", input)).toEqual(await first);
  } finally {
    b.close();
  }
});
it("手元の裸のリポジトリを取り込み、失敗した作りかけを消す", async () => {
  const bare = join(dir, "origin.git");
  git(dir, "clone", "--bare", repo(), bare);
  const developerDir = join(dir, "dev");
  const b = createBackend({
    mode: "live",
    projectsDir: developerDir,
    dialogs: {
      cloneRepo: (url, path) => liveDialogs.cloneRepo(url.endsWith("bad") ? bare + "-missing" : bare, path),
      listRepos: () => Promise.resolve([])
    }
  });
  try {
    expect(await b.call("list_repos", {})).toEqual({ ok: true, value: { repos: [] } });
    expect(await b.call("create_folder", { name: "App" })).toMatchObject({ ok: true });
    expect(git(join(developerDir, "App"), "rev-parse", "--is-inside-work-tree")).toBe("true");
    expect(await b.call("clone_repo", { url: "https://example.org/a/app" })).toMatchObject({ ok: true });
    expect(git(join(developerDir, "app-2"), "show", "HEAD:sub/a")).toBe("a");
    expect(await b.call("clone_repo", { url: "https://example.org/a/bad" })).toMatchObject({ ok: false });
    expect(readdirSync(developerDir).sort()).toEqual(["App", "app-2"]);
    for (const url of ["ext::bad", "-bad", "git@host:-bad", "https://github.com/org/-bad"])
      expect(repoAddress(url)).toBeNull();
    // 今回だけの場所と、設定で選んだ場所。なくなっていたら、作り直さない
    const other = join(dir, "other");
    const gone = { error: { code: "not_found" } };
    expect(await b.call("create_folder", { name: "旅行", parent: other })).toMatchObject(gone);
    mkdirSync(other);
    expect(await b.call("create_folder", { name: "旅行", parent: other })).toMatchObject({
      value: { path: join(other, "旅行") }
    });
    b.call("set_setting", { changes: { project_folder: other } });
    expect(await b.call("clone_repo", { url: "https://example.org/a/shop" })).toMatchObject({
      value: { path: join(other, "shop"), name: "shop" }
    });
    rmSync(other, { recursive: true });
    expect(await b.call("create_folder", { name: "x" })).toMatchObject(gone);
    expect(existsSync(other)).toBe(false);
    expect(b.call("set_setting", { changes: { project_folder: "relative" } })).toMatchObject({
      error: { code: "invalid_request" }
    });
  } finally {
    b.close();
  }
});
it("再起動で印のある作りかけだけを片付ける", () => {
  const options = { mode: "live", path: join(dir, "app.db"), projectsDir: join(dir, "dev") } as const;
  const b = createBackend(options);
  const job = reserveJob(b.db, "interrupted", "create_folder", { name: "app" }, 0);
  mkdirSync(staging(join(dir, "dev", "app"), job.token).start());
  mkdirSync(join(dir, "dev", ".octree-other"));
  b.close();
  const reopened = createBackend(options);
  try {
    expect(readdirSync(options.projectsDir)).toEqual([".octree-other"]);
    expect(one(reopened.db, "SELECT 1 FROM folder_jobs")).toBeUndefined();
  } finally {
    reopened.close();
  }
});

it.each([
  "squash",
  "元の枝の追跡先",
  "別の場所で使用",
  "未追跡",
  "元の枝を変更",
  "無視対象",
  "本人の枝",
  "元の場所がない"
])("コピーの片づけ：%s", async (kind) => {
  const ws = createWorkspaces(dir),
    root = repo();
  const copy = (await ws.createCopy(root, "sample"))!;
  writeFileSync(join(copy.path, "sub", "a"), "b");
  git(copy.path, "commit", "-am", "b");
  if (kind === "squash") {
    writeFileSync(join(copy.path, "sub", "a"), "c");
    git(copy.path, "commit", "-am", "c");
    git(root, "merge", "--squash", copy.branch);
    git(root, "commit", "-m", "squashed");
  } else git(root, "merge", "--ff-only", copy.branch);
  if (kind === "未追跡") writeFileSync(join(copy.path, "draft"), "draft");
  if (kind === "元の枝を変更") git(root, "switch", "-c", "other", "HEAD~1");
  if (kind === "元の枝の追跡先") {
    git(root, "remote", "add", "origin", root);
    git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(root, "branch", "--set-upstream-to=origin/main", "main");
    git(root, "switch", "-c", "other", "HEAD~1");
  }
  if (kind === "別の場所で使用") git(root, "worktree", "add", "--force", join(dir, "other"), copy.branch);
  if (kind === "本人の枝") git(copy.path, "switch", "-c", "mine");
  if (kind === "無視対象") {
    writeFileSync(join(root, ".git", "info", "exclude"), "build\n");
    writeFileSync(join(copy.path, "build"), "ignored");
  }
  if (kind === "元の場所がない") rmSync(root, { recursive: true });
  const remove = kind === "squash" || kind === "無視対象" || kind === "元の枝の追跡先";
  expect(await ws.removeCopy(copy.path)).toBe(remove);
  expect(readdirSync(join(dir, "copies")).includes("sample")).toBe(!remove);
  if (kind !== "元の場所がない") expect(git(root, "branch", "--list", copy.branch) === "").toBe(remove);
});
