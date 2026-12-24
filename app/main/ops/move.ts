import { scratchPath } from "../files/scratch";
import type { OpParsed } from "@shared/ops";
import { all, id, one, update } from "../db";
import { callerTrust } from "../policy";
import { currentRun, holds } from "../db/items";
import { changed, fail, getItem, required, type Context } from "./context";
import { writeMessage } from "./messages";
import { saveUndo, type Change } from "./undo";

// プロジェクトを移す。エンジンの作業があるものは、会話を残したまま、次の指示から移した先のフォルダで動かす。
// 元のフォルダのファイルには触らない（処理ロジック 3-5）
export function move(ctx: Context, { item_id, project_id }: OpParsed<"move_to_project">) {
  const { db, now } = ctx;
  const target = project_id === "none" ? null : project_id;
  const item = getItem(db, item_id),
    to = target === null ? null : required(one(db, "SELECT id,name FROM projects WHERE id=?", project_id)),
    session = currentRun(db, item_id);
  if (item.project_id === target) return { item, undo: null };
  const previous: Change = { item: { project_id: item.project_id } };
  if (session) {
    if (holds(db, item_id)) fail("invalid_request", "Stop the work first, then move the thread.");
    const folder = all(
      db,
      "SELECT id,path FROM project_folders WHERE project_id=? ORDER BY seq LIMIT 1",
      project_id
    )[0];
    if (to && !folder) fail("invalid_request", "Add a folder to the project first.");
    const old = required(one(db, "SELECT id,folder_id,copy_path FROM runs WHERE id=?", session.id));
    previous.run = old;
    const scratch = to
      ? null
      : (one(db, "SELECT scratch_path FROM runs WHERE id=?", session.id)?.scratch_path ??
        scratchPath(ctx, item_id, item.title));
    update(db, "runs", session.id, {
      folder_id: folder?.id ?? null,
      ...(!to ? { scratch_path: scratch } : {}),
      // 別のコピーは、元のフォルダから作ったもの。移した先では、新しく作る
      copy_path: !to || old.copy_path === null ? null : `copies/${item_id}-${project_id}`
    });
    previous.message = writeMessage(ctx, item_id, {
      kind: "work_log",
      author_kind: "system",
      label: String(to?.name ?? "No project"),
      body: String(folder?.path ?? scratch ?? ""),
      work: { kind: "moved", count: null },
      trust: callerTrust(ctx.caller)
    }).id;
  }
  update(db, "items", item_id, { project_id: target });
  return {
    item: changed(ctx, item_id, true),
    undo: saveUndo(ctx, item_id, id("undo"), now + 4000, previous)
  };
}
