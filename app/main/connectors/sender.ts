import { z } from "zod";
import { all, one, json, run, type Db, type Row } from "../db";
import { conversation } from "../db/conversations";
import { readAttachment, imageType } from "../files/storage";
import { outsideAttachment, replyViews } from "../ops/attachments";
import { fail, required } from "../ops/context";
import type { Sender } from "../ops/outbox";
import { services } from "../ops/services";
import { account } from "./accounts";
import { EventPlan, type Outside, type Outgoing } from "./types";

const person = z.object({ name: z.string(), address: z.string() });
const target = z.object({
  thread: z.string().nullable(),
  subject: z.string().nullable(),
  to: person.array(),
  cc: person.array(),
  meta: z.record(z.string(), z.string())
});
// 予定の案は、会話への返事ではないので、宛先を持たない（だれに届くかは案の中にある）
function planned(db: Db, key: string, option: unknown) {
  return (
    typeof option === "string" &&
    !!one(db, "SELECT 1 FROM options WHERE id=? AND connector_id=? AND event IS NOT NULL", option, key)
  );
}
export const startedFrom = (db: Db, item: string) =>
  String(one(db, "SELECT parent_item_id id FROM items WHERE id=? AND automation_id IS NULL", item)?.id ?? "");
export function destination(db: Db, item: string, key: string, option?: string) {
  if (planned(db, key, option)) return { thread: null, subject: null, to: [], cc: [], meta: {} };
  if (option) {
    const pull = one(
      db,
      `SELECT p.*,c.agents_allowed,s.selected FROM pulls p JOIN options o ON p.proposal_id=o.proposal_id
      JOIN connectors c ON c.id=p.connector_id LEFT JOIN connector_scopes s ON s.connector_id=c.id AND s.remote_id=p.repo
      WHERE p.id=? AND p.connector_id=? AND o.id=? AND o.next_kind='merge'`,
      item,
      key,
      option
    );
    if (pull && (!pull.agents_allowed || !pull.selected)) return null;
    if (pull)
      return {
        thread: String(pull.repo) + "#" + String(pull.number),
        subject: null,
        to: [],
        cc: [],
        meta: { repo: String(pull.repo), number: String(pull.number), head: String(pull.head) }
      };
  }
  // Issue から始めたスレッドの「Done に移す」「コメントする」は、元の Issue に届ける
  const talk = conversation(db, item) ?? conversation(db, startedFrom(db, item));
  if (!talk || talk.connector_id !== key) return null;
  return {
    thread: talk.external_id,
    subject: talk.subject,
    to: talk.reply?.to ?? [],
    cc: talk.reply?.cc.filter((p) => !talk.cc_off.includes(p.address)) ?? [],
    meta: talk.reply?.meta ?? {}
  };
}
const payload = z.object({
  body: z.string(),
  option_id: z.string().optional(),
  attachments: outsideAttachment.array().default([])
});
export function sameTarget(db: Db, send: Row) {
  const { option_id } = payload.parse(json(send.payload));
  if (planned(db, String(send.connector_id), option_id)) return true;
  const old = target.safeParse(json(send.destination));
  const current = destination(db, String(send.item_id), String(send.connector_id), option_id);
  if (send.kind === "merge" && old.success && old.data.meta.head !== current?.meta.head) return false;
  if (!old.success || !current) return false;
  const addresses = (t: z.infer<typeof target>) =>
    JSON.stringify([t.thread, t.to.map((p) => p.address), t.cc.map((p) => p.address)]);
  return addresses(old.data) === addresses(current);
}
// 添付だけが先に届く相手で、送り直しても添付を2回共有しないための印
function sharing(db: Db, id: string): NonNullable<Outgoing["shared"]> {
  const set = (value: string | null, was: string | null) =>
    db.isOpen &&
    !!run(
      db,
      "UPDATE outbound SET destination=json_set(destination,'$.files',?) WHERE id=? AND json_extract(destination,'$.files') IS ?",
      value,
      id,
      was
    ).changes;
  const row = one(db, "SELECT json_extract(destination,'$.files') state FROM outbound WHERE id=?", id);
  return {
    state: row?.state === "sharing" || row?.state === "shared" ? row.state : null,
    claim: () => set("sharing", null),
    done: (ok) => void set(ok ? "shared" : null, "sharing")
  };
}
export function liveSender(db: Db, outside: Outside): Sender {
  function deliver(key: string, method: "lookup" | "send") {
    const send = required(
      one(db, "SELECT * FROM outbound WHERE idempotency_key=? AND state IN ('waiting','sending')", key)
    );
    const { service, auth } = account(db, String(send.connector_id));
    const data = payload.parse(json(send.payload));
    const option = data.option_id
      ? one(db, "SELECT action,rsvp,event,move FROM options WHERE id=?", data.option_id)
      : undefined;
    const item = String(send.item_id);
    const views = replyViews(db, item, data.attachments);
    if (views.length !== data.attachments.length) fail("send_failed");
    const out: Outgoing = {
      key,
      ...target.parse(json(send.destination)),
      kind: z.enum(["send_reply", "post", "comment", "merge"]).parse(send.kind),
      action: option?.action === "approve" ? "approve" : null,
      rsvp: z.enum(["accepted", "declined", "tentative"]).nullish().parse(option?.rsvp) ?? null,
      change: option?.event ? EventPlan.parse(json(option.event)) : null,
      move: typeof option?.move === "string" ? option.move : null,
      body: data.body,
      files: views.map((v) => {
        if (!v.src?.startsWith("file:")) fail("send_failed");
        const data = readAttachment(services(db).storage.root, v.src.slice(5));
        const image = imageType(data);
        return { name: v.name, data, mime: image ? "image/" + image : "application/octet-stream" };
      }),
      since: Number(send.send_after),
      sent: all(
        db,
        "SELECT external_id FROM outbound WHERE item_id=? AND state='sent' AND external_id IS NOT NULL",
        item
      ).map((r) => String(r.external_id)),
      shared: sharing(db, String(send.id))
    };
    return outside.connectors[service][method](auth, out);
  }
  return { lookup: (key) => deliver(key, "lookup"), send: (d) => deliver(d.idempotency_key, "send") };
}

export function recordSent(db: Db, send: Row, external: string, now: number) {
  if (send.kind !== "send_reply" && send.kind !== "comment") return;
  const item = String(send.item_id),
    data = payload.parse(json(send.payload));
  run(db, "DELETE FROM messages WHERE item_id=? AND kind='draft'", item);
  if (!data.body && !data.attachments.length) return;
  const attachments = replyViews(db, item, data.attachments);
  run(
    db,
    `INSERT INTO messages(id,item_id,seq,external_id,author_kind,kind,body,at,failed,trust,attachments)
 SELECT ?,?,coalesce(max(seq),0)+1,?,'user','message',?,?,0,'external_untrusted',? FROM messages WHERE item_id=?
 ON CONFLICT(item_id,external_id) WHERE external_id IS NOT NULL DO NOTHING`,
    "msg_" + String(send.id),
    item,
    external,
    data.body,
    now,
    JSON.stringify(attachments),
    item
  );
}
