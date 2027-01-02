import { lstatSync, readFileSync, statSync } from "node:fs";
import { folderName } from "@shared/model/folder-name";
import { expand } from "../git";
import { staging } from "../git/staging";
import { shortPath } from "../files/last-folders";
import { join } from "node:path";
import type { OpParsed } from "@shared/ops";
import type { Project } from "@shared/model/world";
import { type Db, all, id, insert, one, run, update } from "../db";
import { getSettings } from "../db/settings";
import { projects, rules } from "../db/world";
import { SETTING_DEFAULTS } from "@shared/model/setting-defaults";
import { reindex } from "../db/search";
import { fail, required, type Context } from "./context";
import { services, type Operations } from "./services";

function projectList({ db, events }: Context, key: string) {
  const list = projects(db);
  events.push({ type: "world.changed", lists: { projects: list } });
  return { project: required(list.find((p) => p.id === key)) };
}
function archive(ctx: Context, key: string, state: "active" | "archived") {
  update(ctx.db, "projects", key, { state });
  return projectList(ctx, key);
}
function availablePath(db: Db, base: string) {
  // 未登録の実フォルダも上書きしない。
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? "" : "-" + i;
    const path = base + suffix;
    const disk = expand(path);
    if (
      ((services(db).live || !path.startsWith("~/")) && lstatSync(disk, { throwIfNoEntry: false })) ||
      one(db, "SELECT 1 FROM folder_jobs WHERE path=?", path) ||
      one(
        db,
        "SELECT 1 FROM project_folders WHERE path IN (?,?) UNION ALL SELECT 1 FROM demo_folders WHERE path IN (?,?)",
        path,
        disk,
        path,
        disk
      )
    )
      continue;
    return path;
  }
}

export function repoAddress(url: string) {
  const match = /^https:\/\/([^/]+)\/(.+)$/.exec(url) ?? /^git@([^:]+):(.+)$/.exec(url);
  if (!match) return null;
  const host = match[1]!.toLowerCase();
  if (!host.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(part))) return null;
  const path = match[2]!.replace(/\/$/, "").replace(/\.git$/, "");
  const parts = path.split("/");
  // ブラウザの住所欄から写した、リポジトリの中のページ
  if (host === "github.com" && parts.length !== 2) return null;
  if (
    parts.some(
      (part) => !/^[-.\p{L}\p{N}_]+$/u.test(part) || part.startsWith("-") || part === "." || part === ".."
    )
  )
    return null;
  return { name: parts.at(-1)!, github_repo: host === "github.com" ? path : null };
}

function checkGithub(db: Db) {
  if (services(db).live) return;
  const account = one(
    db,
    `SELECT state FROM connectors WHERE service='github' AND enabled AND state IN ('connected','expired')
      ORDER BY state='connected' DESC LIMIT 1`
  );
  if (!account) fail("not_connected", "Connect GitHub first.");
  if (account.state === "expired") fail("auth_expired", "Reconnect GitHub first.");
}

export function reserveJob(
  db: Db,
  key: string,
  name: "create_folder" | "clone_repo" | "list_repos",
  input: Record<string, unknown>,
  now: number
) {
  const { dialogs, projectsDir, live } = services(db);
  function parent() {
    const chosen = typeof input.parent === "string" ? input.parent : getSettings(db).project_folder;
    if (chosen === SETTING_DEFAULTS.project_folder) return projectsDir;
    // 自分で選んだ場所がなくなっていたら（外付けのディスクなど）、作り直さずに知らせる
    if (live && !statSync(expand(chosen), { throwIfNoEntry: false })?.isDirectory())
      fail("not_found", "Choose another place to save in.");
    return chosen;
  }
  const token = id("job");
  let path: string | null = null,
    github_repo: string | null = null;
  if (name === "list_repos") checkGithub(db);
  else if (name === "create_folder") {
    const raw = String(input.name).trim();
    if (!raw) fail("invalid_request", "Choose a folder name.");
    path = availablePath(db, join(parent(), folderName(raw)));
  } else {
    const repo = repoAddress(String(input.url));
    if (!repo) fail("invalid_request", "Use an HTTPS or git@ repository address without credentials.");
    path = availablePath(db, join(parent(), repo.name));
    github_repo = repo.github_repo;
  }
  insert(db, "folder_jobs", { op_id: key, token, path, github_repo });
  const stage = live && path ? staging(path, token) : null;
  return {
    token,
    async prepare() {
      if (!path) return { repos: await dialogs.listRepos(now) };
      const target = stage?.start() ?? path;
      if (name === "create_folder") await dialogs.createFolder(target);
      else await dialogs.cloneRepo(String(input.url), target);
      return { selectedPath: path };
    },
    finish() {
      if (path) insert(db, "demo_folders", { path, github_repo });
      stage?.publish();
    },
    async cleanup() {
      await stage?.cleanup();
      if (db.isOpen) run(db, "DELETE FROM folder_jobs WHERE token=?", token);
    }
  };
}

function setFolders(db: Db, key: string, paths: string[], old?: Project) {
  const folders = paths.map((p) => p.trim());
  if (folders.some((p) => !p || p.includes("\0")) || new Set(folders).size !== folders.length)
    fail("invalid_request", "Check the project folders.");
  if (old) {
    // フォルダを並べ替えても、進行中の作業が違う場所を指さないようにする。
    run(db, "UPDATE project_folders SET seq=-seq-1 WHERE project_id=?", key);
    for (const f of old.folders)
      if (!folders.includes(f.path)) {
        run(db, "UPDATE runs SET folder_id=NULL WHERE folder_id=?", f.id);
        run(db, "DELETE FROM project_folders WHERE id=?", f.id);
      }
  }
  folders.forEach((path, seq) => {
    const existing = old?.folders.find((f) => f.path === path);
    if (existing) update(db, "project_folders", existing.id, { seq });
    else {
      const made = one(db, "SELECT * FROM demo_folders WHERE path=?", path);
      insert(db, "project_folders", {
        id: id("fld"),
        project_id: key,
        path,
        seq,
        created_by_app: !!made,
        github_repo: made?.github_repo ?? null
      });
    }
  });
}

// 古い案件を開いている間に別の場所へ移っていたら、上書きしない。
export function replaceFolder(ctx: Context, project: string, oldPath: string, path: string) {
  const { db } = ctx;
  const old = required(projects(db).find((p) => p.id === project));
  const folder = old.folders.find((f) => f.path === oldPath);
  if (!oldPath && !old.folders.length) setFolders(db, project, [path], old);
  else {
    if (
      !folder ||
      !path.trim() ||
      path.includes("\0") ||
      old.folders.some((f) => f.id !== folder.id && f.path === path)
    )
      fail("invalid_request");
    // 同じ場所で止まったほかの作業も、元の順番とフォルダのIDを保つ。
    if (folder.path !== path)
      update(db, "project_folders", folder.id, { path, created_by_app: false, github_repo: null });
  }
  const updated = projectList(ctx, project).project;
  return folder?.id ?? required(updated.folders[0]).id;
}

function projectName(name: string) {
  return name.trim() || fail("invalid_request", "Choose a project name.");
}

export const projectOps: Operations<
  | "create_project"
  | "update_project"
  | "archive_project"
  | "restore_project"
  | "choose_folder"
  | "create_folder"
  | "list_repos"
  | "clone_repo"
> = {
  choose_folder({ selectedPath }) {
    const path = selectedPath ?? null;
    return { path, short: path && shortPath(path) };
  },
  create_folder({ selectedPath }) {
    return { path: required(selectedPath) };
  },
  list_repos({ db, repos }) {
    checkGithub(db);
    return { repos: required(repos) };
  },
  clone_repo({ selectedPath }, { url }) {
    return { name: required(repoAddress(url)).name, path: required(selectedPath) };
  },
  create_project(ctx, { name, color, icon, folders }) {
    const { db } = ctx;
    const key = id("prj");
    insert(db, "projects", {
      id: key,
      name: projectName(name),
      color,
      icon,
      state: "active",
      sort: one(db, "SELECT coalesce(max(sort),0)+1 n FROM projects")!.n
    });
    setFolders(db, key, folders);
    return projectList(ctx, key);
  },
  update_project(ctx, { project_id: key, changes }) {
    const { db } = ctx;
    const old = required(projects(db).find((p) => p.id === key));
    const { name, color, icon, folders } = changes;
    const values: Partial<OpParsed<"create_project">> = {};
    if (name !== undefined) values.name = projectName(name);
    if (color !== undefined) values.color = color;
    if (icon !== undefined) values.icon = icon;
    if (Object.keys(values).length) update(db, "projects", key, values);
    if (folders !== undefined) setFolders(db, key, folders, old);
    if (values.name !== undefined && old.name !== values.name)
      for (const item of all(db, "SELECT id FROM items WHERE project_id=?", key))
        reindex(db, String(item.id));
    return projectList(ctx, key);
  },
  archive_project: (ctx, { project_id }) => archive(ctx, project_id, "archived"),
  restore_project: (ctx, { project_id }) => archive(ctx, project_id, "active")
};
export const ruleOps: Operations<"save_rule" | "delete_rule"> = {
  save_rule(ctx, input) {
    const { db, now } = ctx;
    const text = input.text.trim(),
      key = input.id ?? id("lrn");
    if (!text) fail("invalid_request", "Write a rule.");
    const old = input.id === null ? null : required(rules(db).find((r) => r.id === key));
    const kind =
      old?.source === "priority_change"
        ? "priority"
        : /出さない|隠す|要らない|非表示/.test(text)
          ? "hide"
          : /Urgent|High|Medium|Low|優先|上げ|下げ|「(?:緊急|高|中|低)」/.test(text)
            ? "priority"
            : "recommendation";
    const state = input.enabled ? "active" : "paused";
    // 書き直しても、すでに学んだ案件をもう一度使わない。
    const used =
      old?.source === "priority_change" &&
      one(db, "SELECT json_extract(condition,'$.items') items FROM rules WHERE id=?", key)?.items;
    const values = { text, kind, state, ...(used ? {} : { condition: { text } }), effect: { kind } };
    if (old) update(db, "rules", key, old.text === text ? { state } : values);
    else
      insert(db, "rules", {
        id: key,
        ...values,
        source: "written",
        origin: "You wrote this",
        hits: 0,
        created_at: now
      });
    const list = rules(db);
    ctx.events.push({ type: "world.changed", lists: { rules: list } });
    return { rule: required(list.find((r) => r.id === key)) };
  },
  delete_rule({ db, events }, { rule_id }) {
    if (!run(db, "UPDATE rules SET state='deleted' WHERE id=? AND state!='deleted'", rule_id).changes)
      fail("not_found");
    events.push({ type: "world.changed", lists: { rules: rules(db) } });
    return {};
  }
};

// 同じリポジトリのフォルダを持つか。自分で選んだフォルダは、Git の設定を見る
export function folderRepos(folder: { path: string; github_repo: string | null }) {
  if (folder.github_repo) return [folder.github_repo.toLowerCase()];
  try {
    const config = readFileSync(join(expand(folder.path), ".git", "config"), "utf8").toLowerCase();
    return [...config.matchAll(/github\.com[:/]([^\s]+?)(?:\.git)?\s*$/gm)].map((m) => m[1]!);
  } catch {
    return [];
  }
}
export function holdsRepo(folder: { path: string; github_repo: string | null }, repo: string | null) {
  return !!repo && folderRepos(folder).includes(repo.toLowerCase());
}
