import { conversation } from "../db/conversations";
import { startedFrom } from "../connectors/sender";
import { one, type Db } from "../db";

// 届いた Issue から始めたスレッドが終わったとき、元の Issue にすること。Linear は状態を進め、GitHub はコメントする
export function finishIssue(db: Db, item: string) {
  const source = one(
    db,
    `SELECT i.id,i.source,i.connector_id FROM items i JOIN connectors c ON c.id=i.connector_id
    WHERE i.id=? AND i.deleted_at IS NULL AND c.enabled AND c.state='connected'`,
    startedFrom(db, item)
  );
  const meta = source && conversation(db, String(source.id))?.reply?.meta;
  if (!meta) return null;
  const option = { next_kind: "comment", connector_id: source.connector_id, recommended: false };
  if (meta.done && meta.done_name)
    return {
      ...option,
      label: "Move to " + meta.done_name,
      result_text: "Moved to " + meta.done_name,
      next_state: "done",
      move: meta.done
    };
  if (source.source !== "github") return null;
  return { ...option, label: "Comment on the issue", result_text: "", next_state: "needs_decision" };
}
