import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { OpParsed } from "@shared/ops";
import type { Project } from "@shared/model/world";
import { type Db, all, id, insert, one, run, update } from "../db";
import { projects, rules } from "../db/world";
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
function reserveFolder(db: Db, base: string, github_repo: string | null) {
  // 日本語だけの名前は同じ候補になる。未登録の実フォルダも上書きしない。
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? "" : "-" + i;
    const path = base + suffix;
    const disk = path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
    if (
      lstatSync(disk, { throwIfNoEntry: false }) ||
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
    insert(db, "demo_folders", { path, github_repo });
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
  if (parts.some((part) => !/^[-.\p{L}\p{N}_]+$/u.test(part) || part === "." || part === "..")) return null;
  return { name: parts.at(-1)!, github_repo: host === "github.com" ? path : null };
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
    return { path: selectedPath ?? null };
  },
  create_folder({ db }, { name }) {
    if (!name.trim() || /[/\\\0]/.test(name) || /^\.{1,2}$/.test(name.trim()))
      fail("invalid_request", "Choose a folder name.");
    return { path: reserveFolder(db, services(db).dialogs.createFolder(name).path, null) };
  },
  list_repos({ db, now }) {
    const account = one(
      db,
      `SELECT state FROM connectors WHERE service='github' AND enabled AND state IN ('connected','expired')
      ORDER BY state='connected' DESC LIMIT 1`
    );
    if (!account) fail("not_connected", "Connect GitHub first.");
    if (account.state === "expired") fail("auth_expired", "Reconnect GitHub first.");
    return { repos: services(db).dialogs.listRepos(now) };
  },
  clone_repo({ db }, { url }) {
    const repo = repoAddress(url);
    if (!repo) fail("invalid_request", "Use an HTTPS or git@ repository address without credentials.");
    const path = reserveFolder(db, "~/Developer/" + repo.name, repo.github_repo);
    services(db).dialogs.cloneRepo(url, path);
    return { name: repo.name, path };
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
    const kind = /出さない|隠す|要らない|非表示/.test(text)
      ? "hide"
      : /Urgent|High|Medium|Low|優先|上げ|下げ|「(?:緊急|高|中|低)」で届く/.test(text)
        ? "priority"
        : "recommendation";
    const state = input.enabled ? "active" : "paused";
    const old = input.id === null ? null : required(rules(db).find((r) => r.id === key));
    const values = { text, kind, state, condition: { text }, effect: { kind } };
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
