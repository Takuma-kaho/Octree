import { z } from "zod";
import { EventInfo } from "@shared/model/item";
import { json, one, type Db } from ".";

const Person = z.object({ name: z.string(), address: z.string() });
const Reply = z.object({
  to: z.array(Person),
  cc: z.array(Person),
  meta: z.record(z.string(), z.string())
});
const Conversation = z.object({
  item_id: z.string(),
  connector_id: z.string(),
  // 新しく送るもの（まだ会話がない）は null
  external_id: z.string().nullable(),
  url: z.string().nullable(),
  subject: z.string().nullable(),
  reply: Reply.nullable(),
  cc_off: z.array(z.string()),
  event: EventInfo.nullable(),
  archived: z.boolean(),
  attempts: z.number().int(),
  retry_at: z.number().int(),
  // 仕分けが「聞かずに送ってよい」とした下書き
  routine_body: z.string().nullable()
});
export type Conversation = z.infer<typeof Conversation>;

export function conversation(db: Db, item: string): Conversation | null {
  const row = one(db, "SELECT * FROM conversations WHERE item_id=?", item);
  return row
    ? Conversation.parse({
        ...row,
        reply: json(row.reply),
        cc_off: json(row.cc_off),
        event: json(row.event),
        archived: row.archived === 1
      })
    : null;
}
export function copies(db: Db, item: string) {
  const talk = conversation(db, item);
  return (talk?.reply?.cc ?? []).map((p) => ({ ...p, included: !talk!.cc_off.includes(p.address) }));
}
