import { Effort, Speed } from "@shared/codes";
import { AskTurn, type AttachmentView, type Message } from "@shared/model/item";
import { json, one, update, type Db } from "../db";
import { appendMessage } from "../db/items";
import { storedAttachments } from "./attachments";
import { required, type Context } from "./context";
export function getTurn(db: Db, key: string) {
  const row = required(
    one(
      db,
      `SELECT t.* FROM ask_turns t JOIN items i ON t.item_id=i.id
    WHERE t.id=? AND i.deleted_at IS NULL`,
      key
    )
  );
  return {
    item_id: String(row.item_id),
    effort: Effort.parse(row.effort),
    speed: Speed.parse(row.speed),
    turn: AskTurn.parse({ ...row, attachments: json(row.refs) })
  };
}
export function notifyTurn(ctx: Context, key: string) {
  const value = getTurn(ctx.db, key);
  ctx.events.push({ type: "ask.changed", ...value });
  return { turn: value.turn };
}
export function writeMessage(
  { db, events, now }: Context,
  item_id: string,
  fields: Pick<Message, "kind" | "body" | "author_kind" | "trust"> &
    Partial<
      Pick<
        Message,
        | "id"
        | "comments"
        | "image"
        | "engine"
        | "model"
        | "command"
        | "work"
        | "label"
        | "failed"
        | "headline"
      >
    >
) {
  const message = appendMessage(db, item_id, {
    at: now,
    author_name: null,
    author_color: null,
    author_address: null,
    engine: null,
    model: null,
    label: null,
    headline: null,
    to: null,
    failed: false,
    command: null,
    work: null,
    ...fields
  });
  events.push({ type: "thread.message", item_id, message });
  return message;
}
// 付けたものは1通のIDを使って保存するので、1通を書いたあとに付け、流すできごとの中身も入れ替える
export function withFiles({ db, events }: Context, message: Message, attachments: AttachmentView[]): Message {
  if (!attachments.length) return message;
  const value = { ...message, attachments };
  update(db, "messages", message.id, { attachments: storedAttachments(db, attachments) });
  for (const event of events)
    if (event.type === "thread.message" && event.message.id === message.id) event.message = value;
  return value;
}
