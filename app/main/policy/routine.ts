import type { Review } from ".";
import { one, type Db } from "../db";
import { conversation } from "../db/conversations";
import { inputHash } from "../db/receipts";

// 送信待ちの間に会話や返信用の情報が差し替わっても送らない。
export function routineTarget(db: Db, item: string) {
  const talk = conversation(db, item);
  if (!talk?.external_id || !talk.reply) return null;
  return inputHash({
    id: talk.external_id,
    connector: talk.connector_id,
    reply: talk.reply,
    cc_off: talk.cc_off,
    latest: one(
      db,
      "SELECT id FROM messages WHERE item_id=? AND kind='message' ORDER BY seq DESC LIMIT 1",
      item
    )?.id
  });
}

export function routineReview(db: Db, item: string, run: string): Review {
  return (action, rule) => {
    const talk = conversation(db, item);
    if (
      action.op !== "reply" ||
      !talk?.external_id ||
      !talk.reply ||
      !talk.routine_body ||
      talk.routine_body !== action.body ||
      talk.connector_id !== rule.connector_id
    )
      return false;
    const { to, cc, meta } = talk.reply;
    if (
      to.length !== 1 ||
      cc.length ||
      talk.cc_off.length ||
      Object.keys(meta).some((k) => /^(replyto|cc|bcc|to)$/i.test(k.replace(/[-_ ]/g, "")))
    )
      return false;
    const target = one(
      db,
      `SELECT p.target_address,r.routine_target,c.service FROM policies p
    JOIN connectors c ON c.id=p.connector_id AND c.account_label=p.target_account
    JOIN items i ON i.connector_id=c.id AND i.source=c.service AND i.origin='connector'
    JOIN runs r ON r.item_id=i.id AND r.started_by='automation'
    JOIN messages m ON m.item_id=i.id AND m.kind='draft' AND m.author_kind='agent'
    WHERE p.id=? AND i.id=? AND r.id=? AND m.body=? AND m.original_body=m.body AND m."to"=i.sender_name`,
      rule.id,
      item,
      run,
      action.body
    );
    return (
      !!target &&
      !!target.target_address &&
      (target.service === "gmail" ||
        (target.service === "slack" &&
          /^D[A-Z0-9]+$/.test(meta.channel ?? "") &&
          talk.external_id === meta.channel + ":" + (meta.thread_ts || "dm"))) &&
      to[0]?.address === target.target_address &&
      target.routine_target === routineTarget(db, item)
    );
  };
}
