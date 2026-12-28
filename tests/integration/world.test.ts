import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createBackend } from "../../app/main/ops/entry";
import { one } from "../../app/main/db";
import type { OpInput, OpOutput } from "@shared/ops";
import { fixture } from "./fixture";

async function folderCall<N extends "create_folder" | "clone_repo" | "list_repos">(
  invoke: ReturnType<typeof createBackend>["call"],
  name: N,
  input: OpInput<N>
): Promise<OpOutput<N>> {
  const result = await invoke(name, input);
  if (!result.ok) throw Error(result.error.hint);
  return result.value as OpOutput<N>;
}

const missing = { error: { code: "not_found" } };
const invalid = { error: { code: "invalid_request" } };
const gmail = {
  service: "gmail",
  method: "app_password",
  fields: { email: "me@example.org", app_password: "valid" }
} as const;
const mcp = {
  id: null,
  name: "new",
  address: "https://example.org",
  local: false,
  enabled: true,
  secret: null
};
it("2つ目の接続、範囲、再接続通知、切断を反映する", () => {
  const { call, invoke, db } = fixture();
  expect(invoke("connect", { ...gmail, fields: { ...gmail.fields, app_password: "123" } })).toMatchObject({
    error: { code: "auth_expired" }
  });
  expect(invoke("connect", { ...gmail, fields: {} })).toMatchObject(invalid);
  const { connector: c } = call("connect", gmail);
  expect(c.account).toBe("hinata.personal@gmail.com");
  expect(
    call("connect", { service: "google_calendar", method: "browser_login", fields: {} }).connector.feed
  ).toBe("invites");
  expect(invoke("connect", gmail)).toMatchObject(invalid);
  const key = { connector_id: c.id };
  expect(
    call("save_connector", { ...key, enabled: false, agents_allowed: false, scopes: ["Inbox"], feed: "all" })
      .connector
  ).toMatchObject({ enabled: false, agents_allowed: false, state: "paused", feed: "all" });
  expect(invoke("save_connector", { ...key, scopes: ["other"] })).toMatchObject(invalid);
  expect(invoke("save_connector", { ...key, feed: "mine" })).toMatchObject(invalid);
  const github = { connector_id: "con_04" };
  expect(invoke("check_connector", github)).toMatchObject({ error: { code: "auth_expired" } });
  expect(call("reconnect", github).connector.state).toBe("connected");
  expect(call("get_overview", {}).notices).toEqual([]);
  expect(call("check_connector", github).connector.checked_at).toBe(1800000000000);
  db.exec("UPDATE sync_state SET state='backoff',retry_at=1900000000000");
  expect(invoke("check_connector", github)).toMatchObject({ error: { code: "rate_limited" } });
  call("disconnect", key);
  for (const op of ["check_connector", "save_connector", "disconnect", "reconnect"])
    expect(invoke(op, key)).toMatchObject(missing);
});
it("鍵をDB・WAL・通知・エラー・受領記録に残さない", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-keys-")),
    events: unknown[] = [];
  const b = createBackend({ path: join(dir, "app.db"), emit: (e) => events.push(e) });
  const secret = "unique-secret-that-must-not-survive";
  try {
    const a = b.call("connect", { ...gmail, fields: { ...gmail.fields, app_password: secret } }),
      m = b.call("save_mcp", { ...mcp, secret });
    const problem = b.call("save_mcp", { ...mcp, secret });
    expect([a.ok, m.ok, problem.ok]).toEqual([true, true, false]);
    b.db.exec("PRAGMA wal_checkpoint(FULL)");
    expect(JSON.stringify([a, m, problem, events])).not.toContain(secret);
    for (const file of readdirSync(dir)) expect(readFileSync(join(dir, file)).includes(secret)).toBe(false);
  } finally {
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
it("エンジンの更新、ログイン状態、モデルと上限を保持する", () => {
  const { call, invoke } = fixture();
  const key = { engine_id: "agt_02" };
  expect(call("check_engines", {}).engines[1]?.usage.map((u) => u.percent)).toEqual([18, 84]);
  expect(
    call("save_engine", { ...key, default_permission: "ask", hidden_models: ["GPT-5.5"], enabled: false })
      .engine.models[0]?.hidden
  ).toBe(true);
  expect(call("sign_out_engine", key).engine.state).toBe("signed_out");
  expect(call("update_engine", key).engine.version).toBe("0.9.4");
  expect(call("sign_in_engine", key).engine).toMatchObject({
    state: "available",
    enabled: false,
    default_permission: "ask"
  });
  for (const op of ["save_engine", "update_engine", "sign_in_engine", "sign_out_engine"])
    expect(invoke(op, { engine_id: "bad" })).toMatchObject(missing);
});
it("検出したMCPの取り込みと独自サーバーの編集", () => {
  const { call, invoke } = fixture();
  const found = call("get_overview", {}).found_mcp_servers;
  for (const x of found)
    expect(call("save_mcp", { ...mcp, ...x }).server.state).toBe(x.local ? "local" : "signed_in");
  expect(call("get_overview", {}).found_mcp_servers).toEqual([]);
  const { server } = call("save_mcp", mcp);
  expect(server.state).toBe("needs_sign_in");
  expect(invoke("save_mcp", mcp)).toMatchObject({ error: { code: "duplicate" } });
  expect(invoke("save_mcp", { ...mcp, secret: "ab" })).toMatchObject(invalid);
  const key = { mcp_id: server.id };
  expect(call("sign_in_mcp", key).server.state).toBe("signed_in");
  expect(call("save_mcp", { ...mcp, id: server.id, enabled: false }).server.enabled).toBe(false);
  call("delete_mcp", key);
  expect(invoke("save_mcp", { ...mcp, id: server.id })).toMatchObject(missing);
  for (const op of ["delete_mcp", "sign_in_mcp"]) expect(invoke(op, key)).toMatchObject(missing);
});
it("外部アプリは、写してから2.4秒後にログインしに来て、許すまで何もできない", () => {
  const { call, invoke, advance, db } = fixture();
  const input = { kind: "codex" } as const;
  const { app, expires_at } = call("connect_app", input);
  expect(app).toMatchObject({ state: "waiting", name: "Codex (Terminal)" });
  expect(expires_at).toBe(1800000600000);
  const id = { app_id: app.id },
    caller = { actor: "other_app", id: app.id } as const,
    read = () => invoke("list_projects", {}, caller),
    state = () => call("get_overview", {}).client_apps.find((c) => c.id === app.id)?.state;
  // まだログインしに来ていないものは、許せない
  expect(invoke("allow_app", { ...id, level: "work" })).toMatchObject(missing);
  advance(2399);
  expect(state()).toBe("waiting");
  advance(1);
  expect(state()).toBe("asking");
  expect(read()).toMatchObject({ error: { code: "not_allowed" } });
  expect(call("allow_app", { ...id, level: "view" }).app).toMatchObject({
    state: "connected",
    level: "view"
  });
  expect(invoke("allow_app", { ...id, level: "work" })).toMatchObject(missing);
  expect(read().ok).toBe(true);
  expect(one(db, "SELECT key_expires_at FROM client_apps WHERE id=?", app.id)?.key_expires_at).toBeNull();
  expect(call("pause_app", { ...id, paused: true }).app.state).toBe("paused");
  expect(read()).toMatchObject({ error: { code: "not_allowed" } });
  expect(call("set_app_level", { ...id, level: "work" }).app.level).toBe("work");
  call("remove_app", id);
  for (const op of ["pause_app", "set_app_level", "remove_app", "allow_app"])
    expect(invoke(op, { ...id, paused: false, level: "view" })).toMatchObject(missing);
});
it("10分のうちに許さなかったアプリは、待つのをやめる", () => {
  const { call, invoke, advance } = fixture();
  const { app } = call("connect_app", { kind: "claude_desktop" });
  advance(2400);
  advance(600000 - 2400);
  expect(call("get_overview", {}).client_apps.some((c) => c.id === app.id)).toBe(false);
  expect(invoke("allow_app", { app_id: app.id, level: "view" })).toMatchObject(missing);
});
it("プロジェクトの保存、フォルダの順序、アーカイブ、復元", async () => {
  const { call, invoke } = fixture();
  const input = { name: "My App" };
  expect(await invoke("choose_folder", {})).toEqual({ ok: true, value: { path: null, short: null } });
  const { path } = await folderCall(invoke, "create_folder", input);
  expect(path).toBe("~/Octree/Projects/My App");
  expect(await folderCall(invoke, "create_folder", input)).toEqual({ path: "~/Octree/Projects/My App-2" });
  // 名前に区切りが入っていても、保存先の外には作らない
  expect(await folderCall(invoke, "create_folder", { name: "../a/b" })).toEqual({
    path: "~/Octree/Projects/a-b"
  });
  expect(await invoke("create_folder", { name: " " })).toMatchObject(invalid);
  call("disconnect", { connector_id: "con_04" });
  expect(await folderCall(invoke, "create_folder", { name: "another" })).toEqual({
    path: "~/Octree/Projects/another"
  });
  const p = { name: "My app", icon: "dot", color: "#ffffff", folders: [path, "~/Other"] };
  const { project } = call("create_project", p);
  const key = { project_id: project.id };
  expect(
    call("update_project", { ...key, changes: { folders: [...p.folders].reverse() } }).project.folders[1]
  ).toEqual(project.folders[0]);
  expect(call("archive_project", key).project.archived).toBe(true);
  expect(call("restore_project", key).project.archived).toBe(false);
  expect(invoke("create_project", { ...p, name: " " })).toMatchObject(invalid);
  expect(invoke("update_project", { project_id: "bad", changes: {} })).toMatchObject(missing);
  for (const op of ["archive_project", "restore_project"])
    expect(invoke(op, { project_id: "bad" })).toMatchObject(missing);
});
it("書いた決まりを分類、編集、停止、削除する", () => {
  const { invoke, call } = fixture();
  const { rule } = call("save_rule", { id: null, text: "広告は出さない", enabled: true });
  expect(rule).toMatchObject({ kind: "hide", origin: "You wrote this" });
  const edit = { id: rule.id, text: "Highにする", enabled: false };
  expect(call("save_rule", edit).rule).toMatchObject({ kind: "priority", enabled: false });
  call("delete_rule", { rule_id: rule.id });
  expect(invoke("delete_rule", { rule_id: rule.id })).toMatchObject(missing);
  expect(invoke("save_rule", edit)).toMatchObject(missing);
  expect(invoke("save_rule", { ...edit, text: " " })).toMatchObject(invalid);
});
it("書き込み失敗時は接続情報も更新の通知も残らない", () => {
  const { db, invoke, events } = fixture();
  db.exec("CREATE TRIGGER reject_write BEFORE INSERT ON logs BEGIN SELECT RAISE(ABORT,'no'); END");
  expect(invoke("connect_app", { kind: "other" })).toMatchObject({ error: { code: "busy" } });
  expect(invoke("update_engine", { engine_id: "agt_02" })).toMatchObject({ error: { code: "busy" } });
  expect(one(db, "SELECT count(*) n FROM client_apps")?.n).toBe(2);
  expect(events).toEqual([]);
});

it("日本語名が重なったときはディスクと登録済みの両方を避けて連番にする", async () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-folder-"));
  const path = join(dir, "新規");
  const b = createBackend({ projectsDir: dir });
  try {
    const input = { name: "新規" };
    expect(await b.call("create_folder", input)).toMatchObject({ ok: true, value: { path } });
    mkdirSync(path + "-2");
    expect(
      b.call("create_project", {
        name: "既存",
        folders: [path + "-3"],
        icon: "dot",
        color: "#ffffff"
      }).ok
    ).toBe(true);
    expect(await b.call("create_folder", input)).toMatchObject({
      ok: true,
      value: { path: path + "-4" }
    });
    expect(await b.call("create_folder", input)).toMatchObject({ ok: true, value: { path: path + "-5" } });
  } finally {
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("接続中だけGitHubの一覧を新しい順で返し、取り込み先が重なっても元の印を保つ", async () => {
  const { call, invoke, events, db } = fixture();
  const key = { connector_id: "con_04" };
  expect(await invoke("list_repos", {})).toMatchObject({ error: { code: "auth_expired" } });
  call("reconnect", key);
  const { repos } = await folderCall(invoke, "list_repos", {});
  const now = call("get_overview", {}).now;
  expect(repos.map((r) => [r.name, r.private, (now - r.updated_at) / 3600000])).toEqual([
    ["memo-app", true, 2],
    ["minato-site", true, 24],
    ["open-notes", false, 168]
  ]);
  const url = repos[0]!.url;
  const clone = await folderCall(invoke, "clone_repo", { url });
  expect(clone).toEqual({ name: "memo-app", path: "~/Octree/Projects/memo-app" });
  const other = await folderCall(invoke, "clone_repo", { url: "git@git.example.org:project/memo-app.git" });
  expect(other.path).toBe("~/Octree/Projects/memo-app-2");
  const { project } = call("create_project", {
    name: clone.name,
    color: "#112233",
    icon: "dot",
    folders: [clone.path, other.path]
  });
  expect(project.folders.map((f) => f.github_repo)).toEqual(["memo-app/memo-app", null]);
  expect(await invoke("clone_repo", { url: "https://someone:private@github.com/foo/bar" })).toMatchObject(
    invalid
  );
  const records = JSON.stringify([events, db.prepare("SELECT * FROM logs").all()]);
  expect(records).not.toContain(url);
  expect(records).not.toContain("someone:private");
  expect(records).not.toContain("git.example.org");
  call("disconnect", key);
  expect(await invoke("list_repos", {})).toMatchObject({ error: { code: "not_connected" } });
});
it("名前と色を別々に変え、検索を更新し、フォルダを並べ替えても作業場所を保つ", () => {
  const { call, invoke, db } = fixture();
  const key = { project_id: "prj_01" };
  const original = call("list_projects", {}).projects[0]!;
  const [first, second] = original.folders;
  db.prepare("UPDATE runs SET folder_id=? WHERE id='run_P01'").run(first!.id);
  const renamed = call("update_project", { ...key, changes: { name: "新しい事業" } }).project;
  expect(renamed).toEqual({ ...original, name: "新しい事業" });
  expect(call("search", { query: "新しい事業 同期のずれ" }).items[0]?.item.id).toBe("itm_D01");
  expect(call("search", { query: "メモアプリ 同期のずれ" }).items).toEqual([]);
  const color = "#112233";
  expect(call("update_project", { ...key, changes: { color } }).project).toEqual({ ...renamed, color });
  const folders = [second!.path, first!.path];
  expect(call("update_project", { ...key, changes: { folders } }).project.folders).toEqual([second, first]);
  expect(call("get_item", { item_id: "itm_P01" }).run?.folder_path).toBe(first!.path);
  expect(
    invoke("update_project", {
      ...key,
      changes: { name: "上書き", folders: [first!.path, " " + first!.path] }
    })
  ).toMatchObject(invalid);
  expect(call("list_projects", {}).projects[0]?.name).toBe(renamed.name);
});
