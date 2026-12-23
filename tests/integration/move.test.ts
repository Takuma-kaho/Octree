import { expect, it } from "vitest";
import { one, update } from "../../app/main/db";
import { fixture } from "./fixture";

const invalid = { error: { code: "invalid_request" } },
  late = { error: { code: "timeout" } };
const folderOf = (db: Parameters<typeof one>[0], id: string) =>
  one(
    db,
    "SELECT f.path,r.copy_path FROM runs r LEFT JOIN project_folders f ON f.id=r.folder_id WHERE r.item_id=?",
    id
  );
const choice = {
  engine: "claude_code",
  model: "Opus 5.5",
  permission: "auto",
  effort: "medium",
  speed: "standard"
} as const;

it("作業のない案件は、フォルダに関係なく移して、元に戻せる", () => {
  const { call, invoke } = fixture();
  const item_id = "itm_D04";
  const before = call("get_item", { item_id });
  const { item, undo } = call("move_to_project", { item_id, project_id: "prj_03" });
  expect(item.project_id).toBe("prj_03");
  // 同じプロジェクトなら、何もしない
  expect(call("move_to_project", { item_id, project_id: "prj_03" }).undo).toBeNull();
  expect(call("get_item", { item_id }).messages).toEqual(before.messages);
  expect(call("undo", { undo_id: undo!.id }).item.project_id).toBe(before.item.project_id);
  expect(invoke("move_to_project", { item_id, project_id: "bad" })).toMatchObject({
    error: { code: "not_found" }
  });
});
it("作業中と、確認の答えを待っているものは移せない", () => {
  const { call, invoke, db } = fixture();
  for (const item_id of [
    "itm_P01",
    String(one(db, "SELECT item_id FROM requests WHERE state='pending'")?.item_id)
  ]) {
    const from = call("get_item", { item_id });
    const project_id = from.item.project_id === "prj_02" ? "prj_01" : "prj_02";
    expect(invoke("move_to_project", { item_id, project_id }), item_id).toMatchObject(invalid);
    expect(call("get_item", { item_id })).toEqual(from);
  }
});
it("止まっているスレッドは、会話を残して、移した先のフォルダに変わる", () => {
  const { call, invoke, db } = fixture();
  const item_id = "itm_P01",
    to = { item_id, project_id: "prj_02" };
  call("stop_run", { item_id });
  update(db, "runs", "run_P01", { copy_path: "copies/" + item_id });
  const before = call("get_item", { item_id }),
    was = folderOf(db, item_id);
  const { undo } = call("move_to_project", to);
  const path = call("list_projects", {}).projects.find((p) => p.id === "prj_02")!.folders[0]!.path;
  const after = call("get_item", { item_id });
  expect(after.run?.folder_path).toBe(path);
  expect(after.run?.state).toBe("stopped");
  // 別のコピーは、元のフォルダのもの。使い回さない
  expect(folderOf(db, item_id)?.copy_path).not.toBe(was?.copy_path);
  expect(after.messages.slice(0, -1)).toEqual(before.messages);
  expect(after.messages.at(-1)).toMatchObject({
    kind: "work_log",
    author_kind: "system",
    label: "喫茶ミナト",
    body: path,
    work: { kind: "moved" }
  });
  // 元に戻すと、フォルダも記録も戻る
  call("undo", { undo_id: undo!.id });
  expect(call("get_item", { item_id })).toEqual(before);
  expect(folderOf(db, item_id)).toEqual(was);
  // 続きを頼んだあとは、もう戻せない
  const again = call("move_to_project", to).undo;
  call("reply_thread", { item_id, body: "続けて", choice, attachments: [] });
  expect(call("get_item", { item_id }).run?.folder_path).toBe(path);
  expect(invoke("undo", { undo_id: again!.id })).toMatchObject(late);
});
it("フォルダのないプロジェクトには、足すまで移せない", () => {
  const { call, invoke } = fixture();
  const item_id = "itm_P01",
    { project } = call("create_project", { name: "空", icon: "folder", color: "#ffffff", folders: [] });
  call("stop_run", { item_id });
  const to = { item_id, project_id: project.id };
  expect(invoke("move_to_project", to)).toMatchObject(invalid);
  call("update_project", { project_id: project.id, changes: { folders: ["~/Developer/new"] } });
  call("move_to_project", to);
  expect(call("get_item", { item_id }).run?.folder_path).toBe("~/Developer/new");
});
it("移しても、待っている送信は取り消せる", () => {
  const { call } = fixture();
  const item_id = "itm_D04";
  call("set_policy", { connector_id: "con_01", target: "佐藤 美咲", kind: "send_reply", level: "grace" });
  const { undo } = call("decide", { item_id, option_id: "opt_D04_1", draft_body: null });
  call("move_to_project", { item_id, project_id: "prj_03" });
  const { item } = call("undo", { undo_id: undo!.id });
  expect(item).toMatchObject({ state: "needs_decision", project_id: "prj_03" });
});
