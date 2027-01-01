// 片付け：残す期間を過ぎたものを、本当に消す（セキュリティ設計書 7章、導入・運用設計書 4章）
// 1日に1回、少しずつ。使っているもの、まだ手元に変更が残っているものには触らない
import type { OctreeEvent } from "@shared/events";
import { all, one, run, transaction, type Db } from "../db";
import { itemTrust } from "../db/access";
import { getSettings } from "../db/settings";
import { automations, recent, rules } from "../db/world";
import { publish } from "../events";
import { services } from "./services";

const DAY = 86_400_000;
const BATCH = 20;

// 動いている・送っている・決まった時刻に続ける・別のコピーに未統合の変更がある案件は残す。
// 相談の途中か、最近相談したもの、まだ終わっていないスレッドのもとになった案件（結果を届ける先）も残す
const expired = `SELECT i.id,i.rowid n FROM items i WHERE i.rowid>?3 AND (
    (i.deleted_at IS NOT NULL AND i.deleted_at<=?1) OR
    (i.state='hidden' AND i.state_changed_at<=?1) OR
    (i.state='done' AND i.state_changed_at<=?2))
  AND NOT EXISTS(SELECT 1 FROM runs r WHERE r.item_id=i.id AND
    (r.state IN ('queued','working','waiting_user') OR r.resume_at IS NOT NULL OR r.copy_path LIKE '/%'
     OR EXISTS(SELECT 1 FROM effect_outbox e WHERE e.run_id=r.id AND e.status IN ('pending','running'))))
  AND NOT EXISTS(SELECT 1 FROM outbound o WHERE o.item_id=i.id AND o.state IN ('waiting','sending'))
  AND NOT EXISTS(SELECT 1 FROM arrivals a WHERE a.item_id=i.id AND a.started_at IS NULL)
  AND NOT EXISTS(SELECT 1 FROM ask_turns t WHERE t.item_id=i.id AND (t.state='answering' OR t.at>?2))
  AND NOT EXISTS(SELECT 1 FROM items c WHERE c.parent_item_id=i.id AND c.deleted_at IS NULL
    AND c.state IN ('needs_decision','in_progress'))
  ORDER BY i.rowid LIMIT ${BATCH}`;

const mine = "(SELECT id FROM runs WHERE item_id=?1)";
// 参照している側から順に
const steps = [
  "UPDATE items SET parent_item_id=NULL WHERE parent_item_id=?1",
  "UPDATE items SET ask_chat_id=NULL WHERE id=?1",
  "UPDATE automations SET first_item_id=NULL WHERE first_item_id=?1",
  "DELETE FROM demo_answers WHERE turn_id IN (SELECT id FROM ask_turns WHERE item_id=?1)",
  "DELETE FROM demo_messages WHERE run_id IN " + mine,
  "DELETE FROM demo_matches WHERE item_id=?1",
  "DELETE FROM run_events WHERE run_id IN " + mine,
  `DELETE FROM effect_outbox WHERE run_id IN ${mine}
     OR json_extract(payload,'$.outbound_id') IN (SELECT id FROM outbound WHERE item_id=?1)`,
  "DELETE FROM requests WHERE item_id=?1",
  "DELETE FROM app_requests WHERE item_id=?1",
  "DELETE FROM arrivals WHERE item_id=?1",
  "DELETE FROM conversations WHERE item_id=?1",
  "DELETE FROM pins WHERE item_id=?1 OR artifact_id IN (SELECT id FROM artifacts WHERE item_id=?1)",
  "DELETE FROM artifacts WHERE item_id=?1",
  "DELETE FROM ask_turns WHERE item_id=?1",
  "DELETE FROM ask_chats WHERE item_id=?1",
  "DELETE FROM outbound WHERE item_id=?1",
  "DELETE FROM undo_changes WHERE item_id=?1",
  "DELETE FROM decisions WHERE item_id=?1",
  "DELETE FROM options WHERE proposal_id IN (SELECT id FROM proposals WHERE item_id=?1)",
  "DELETE FROM proposals WHERE item_id=?1",
  "DELETE FROM messages WHERE item_id=?1",
  "DELETE FROM runs WHERE item_id=?1",
  "DELETE FROM search_index WHERE item_id=?1",
  "DELETE FROM items WHERE id=?1"
];

// 消せたら true。添付をほかの案件や自動の作業がまだ使っていたら、丸ごと残す
function remove(db: Db, item: string) {
  const { storage } = services(db);
  const shared = Error("shared");
  try {
    transaction(db, () => {
      // 決まりは残る。どこから来た文かを、もとの案件の代わりに覚えておく
      const trust = itemTrust(db, item);
      run(
        db,
        `UPDATE rules SET origin_item_id=NULL,trust=CASE
          WHEN trust='external_untrusted' OR ?='external_untrusted' THEN 'external_untrusted'
          WHEN trust='local_workspace' THEN trust ELSE ? END WHERE origin_item_id=?`,
        trust,
        trust,
        item
      );
      for (const sql of steps) run(db, sql, item);
      if (storage.uses(item)) throw shared;
      storage.removeOwner(item);
    });
    return true;
  } catch (error) {
    if (error === shared) return false;
    throw error;
  }
}

export function createTidy(db: Db, clock: () => number, emit?: (event: OctreeEvent) => void) {
  // 開いた直後の忙しいときを避ける
  let next = clock() + 60_000,
    // いま片付けている途中なら、次に見る案件
    at: number | null = null;
  return function tidy() {
    const now = clock();
    if (at === null) {
      if (now < next) return;
      next = now + DAY;
      at = 0;
      run(db, "DELETE FROM logs WHERE at<=?", now - 14 * DAY);
      run(db, "DELETE FROM op_receipts WHERE accepted_at<=?", now - 30 * DAY);
    }
    const keep = getSettings(db).keep_done;
    const found = all(db, expired, now - 30 * DAY, keep === "forever" ? -1 : now - Number(keep) * DAY, at);
    const gone = found.map((row) => String(row.id)).filter((key) => remove(db, key));
    if (gone.length)
      publish(
        [
          { type: "items.removed", ids: gone },
          {
            type: "world.changed",
            lists: { recent: recent(db), rules: rules(db), automations: automations(db) }
          }
        ],
        emit
      );
    at = found.length === BATCH ? Number(found.at(-1)!.n) : null;
    // 空いた場所を少しずつ返す
    if (gone.length) one(db, "PRAGMA incremental_vacuum(500)");
  };
}
