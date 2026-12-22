import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { all, id, insert, one, run, update } from "../db";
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
export const projectOps: Operations<
  "save_project" | "archive_project" | "restore_project" | "choose_folder" | "create_folder"
> = {
  choose_folder({ selectedPath }) {
    return { path: selectedPath ?? null };
  },
  create_folder({ db }, { name, github }) {
    if (!name.trim() || /[/\\\0]/.test(name) || /^\.{1,2}$/.test(name.trim()))
      fail("invalid_request", "Choose a folder name.");
    if (
      github &&
      !one(db, "SELECT 1 FROM connectors WHERE service='github' AND enabled AND state!='disconnected'")
    )
      fail("not_connected", "Connect GitHub first.");
    const base = services(db).dialogs.createFolder(name, github);
    // 日本語だけの名前は同じ候補になる。未登録の実フォルダも上書きしない。
    for (let i = 1; ; i++) {
      const suffix = i === 1 ? "" : "-" + i;
      const path = base.path + suffix;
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
      const folder = { path, github_repo: base.github_repo ? base.github_repo + suffix : null };
      insert(db, "demo_folders", folder);
      return folder;
    }
  },
  save_project(ctx, input) {
    const { db } = ctx;
    const name = input.name.trim(),
      folders = input.folders.map((p) => p.trim());
    if (!name || folders.some((p) => !p || p.includes("\0")) || new Set(folders).size !== folders.length)
      fail("invalid_request", "Check the project name and folders.");
    const key = input.id ?? id("prj"),
      values = { name, color: input.color, icon: input.icon };
    const old = input.id === null ? null : required(projects(db).find((p) => p.id === key));
    if (old) {
      update(db, "projects", key, values);
      // フォルダを並べ替えても、進行中の作業が違う場所を指さないようにする。
      run(db, "UPDATE project_folders SET seq=-seq-1 WHERE project_id=?", key);
      for (const f of old.folders)
        if (!folders.includes(f.path)) {
          run(db, "UPDATE runs SET folder_id=NULL WHERE folder_id=?", f.id);
          run(db, "DELETE FROM project_folders WHERE id=?", f.id);
        }
      if (old.name !== name)
        for (const item of all(db, "SELECT id FROM items WHERE project_id=?", key))
          reindex(db, String(item.id));
    } else
      insert(db, "projects", {
        id: key,
        ...values,
        state: "active",
        sort: one(db, "SELECT coalesce(max(sort),0)+1 n FROM projects")!.n
      });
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
      : /Urgent|High|Low|優先|上げ|下げ/.test(text)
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
