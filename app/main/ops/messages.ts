import { AskTurn, type Message } from "@shared/model/item";
import { json, one, type Db } from "../db";
import { appendMessage } from "../db/items";
import { required, type Context } from "./context";
export function getTurn(db: Db, key: string) {
  const row = required(
    one(
      db,
      `SELECT t.* FROM ask_turns t JOIN items i ON t.item_id=i.id
    WHERE t.id=? AND t.deleted_at IS NULL AND i.deleted_at IS NULL`,
      key
    )
  );
  return { item_id: String(row.item_id), turn: AskTurn.parse({ ...row, attachments: json(row.refs) }) };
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
    Partial<Pick<Message, "engine" | "model" | "command" | "work" | "label">>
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
