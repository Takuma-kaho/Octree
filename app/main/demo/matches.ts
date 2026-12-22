import { id, insert, one, type Db } from "../db";
import { automations } from "../db/world";

// デモの取り込みは追加の写真のメールのみ。条件との照合にだけ使い、外から来た文を指示にしない。
export function matchArrival(db: Db, item: string) {
  const row = one(
    db,
    `SELECT i.title,m.body FROM items i JOIN messages m ON m.item_id=i.id
    JOIN connectors c ON c.id=i.connector_id WHERE i.id=? AND m.author_kind='person'
    AND c.enabled AND c.state='connected' AND c.agents_allowed`,
    item
  );
  if (!row) return;
  const text = String(row.title) + " " + String(row.body);
  for (const job of automations(db)) {
    if (!job.enabled || job.repeat.kind !== "similar") continue;
    const condition = (job.match_text ?? job.text).trim();
    if (!condition) continue;
    if (
      text.includes(condition) ||
      (/写真/.test(condition) && /写真/.test(text) && !/(GitHub|Slack|Discord)/i.test(condition))
    )
      insert(db, "demo_matches", { id: id("match"), automation_id: job.id, item_id: item });
  }
}
