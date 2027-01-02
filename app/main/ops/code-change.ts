// 作業の差分（成果物 <作業のID>_code_change）。案件に1つだけで、変わるたびに入れ替える
import type { ArtifactContent } from "@shared/model/artifact";
import { id, insert, json, one, run, update, type Db } from "../db";
import type { Context } from "./context";

export type CodeChange = Extract<ArtifactContent, { kind: "code_change" }>;
export const changeKey = (run_id: string) => run_id + "_code_change";

// 差分を指しているところ。どれも JSON で、ID は引用符に囲まれている
const REFERS = [
  ["messages", "comments"],
  ["messages", "attachments"],
  ["ask_turns", "refs"]
] as const;
// 送ったコメント・ピン・付けたものの参照先だけは、その時点の内容を別に残す
function keep(db: Db, item: string, key: string) {
  const quoted = JSON.stringify(key);
  const used =
    !!one(db, "SELECT 1 FROM pins WHERE artifact_id=?", key) ||
    REFERS.some(([table, column]) =>
      one(db, `SELECT 1 FROM ${table} WHERE item_id=? AND instr(${column},?)`, item, quoted)
    );
  if (!used) return;
  const copy = id("art");
  insert(db, "artifacts", { ...one(db, "SELECT * FROM artifacts WHERE id=?", key), id: copy });
  run(db, "UPDATE pins SET artifact_id=? WHERE artifact_id=?", copy, key);
  for (const [table, column] of REFERS)
    run(
      db,
      `UPDATE ${table} SET ${column}=replace(${column},?,?) WHERE item_id=? AND instr(${column},?)`,
      quoted,
      JSON.stringify(copy),
      item,
      quoted
    );
  update(db, "artifacts", key, { message_id: null });
}
// 差分に付ける PR。片づいたものには、もう足さない
function openPull(db: Db, item: string) {
  return json(
    one(
      db,
      `SELECT json_object('repo',repo,'number',number,'head',branch,'base',base) pull FROM pulls
       WHERE id=? AND state NOT IN ('merged','closed')`,
      item
    )?.pull
  ) as CodeChange["pull_request"];
}
// change が空なら外す
export function setChange(
  { db, events }: Pick<Context, "db" | "events">,
  target: { item: string; run: string; trust: string },
  change: CodeChange
) {
  const { item, trust } = target,
    key = changeKey(target.run);
  const row = one(db, "SELECT * FROM artifacts WHERE id=?", key);
  const data = { ...change, pull_request: openPull(db, item) };
  if (!row && !data.files.length) return;
  if (row && data.files.length && JSON.stringify(data) === row.data) return;
  if (row) keep(db, item, key);
  if (!data.files.length) run(db, "DELETE FROM artifacts WHERE id=?", key);
  else if (row) update(db, "artifacts", key, { data, trust });
  else insert(db, "artifacts", { id: key, item_id: item, kind: "code_change", name: "", data, trust });
  events.push({ type: "item.detail_changed", item_id: item });
}
// PR を作ったとき。片づいたあとも、マージした差分の番号は残す
export function linkPull(db: Db, item: string) {
  const pull = openPull(db, item);
  if (!pull) return;
  run(
    db,
    `UPDATE artifacts SET data=json_set(data,'$.pull_request',json(?)) WHERE item_id=? AND id IN
     (SELECT id||'_code_change' FROM runs WHERE item_id=?)`,
    JSON.stringify(pull),
    item,
    item
  );
}
