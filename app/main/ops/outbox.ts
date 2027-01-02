import { sameTarget, recordSent } from "../connectors/sender";
import { expire } from "../connectors/accounts";
import { Failure } from "./context";
import { routineReview } from "../policy/routine";
import { z } from "zod";
import { Trust } from "@shared/codes";
import {
  afterTransaction,
  all,
  one,
  id,
  insert,
  json,
  run,
  update,
  transaction,
  type Db,
  type Row
} from "../db";
import { services } from "./services";
import { currentRun, messageFromRow, saveDraft } from "../db/items";
import { claim, complete } from "../db/effects";
import { authorize, identify } from "../db/access";
import { arrive, demoReview } from "../demo/arrival";
import { writeMessage } from "./messages";
import { undo } from "./undo";
import { changed, getItem, required, type Context } from "./context";

export interface Delivery {
  idempotency_key: string;
  connector_id: string;
  kind: string;
  to: string;
  payload: unknown;
}
export interface Sender {
  // null は未着が確定。確認できないときは例外にして送らない。
  lookup(key: string): string | null | Promise<string | null>;
  // 受領拒否が確定した場合だけ null。通信断等は例外で区別する。
  send(delivery: Delivery): string | null | Promise<string | null>;
}
export function fakeSender(db: Db): Sender {
  return {
    lookup: (key) =>
      (one(db, "SELECT external_id FROM demo_deliveries WHERE idempotency_key=?", key)?.external_id as
        string | undefined) ?? null,
    send({ idempotency_key }) {
      const existing = this.lookup(idempotency_key);
      if (existing) return existing;
      const external_id = id("demo");
      insert(db, "demo_deliveries", { idempotency_key, external_id });
      return external_id;
    }
  };
}
const metadata = z.object({
  op: z.enum(["reply", "decide"]),
  actor: z.enum(["agent", "other_app"]),
  caller_id: z.string(),
  body: z.string(),
  option_id: z.string().optional()
});
function allowed(ctx: Context, send: Row) {
  const { db } = ctx;
  if (
    services(db).hub &&
    (!one(db, "SELECT 1 FROM connectors WHERE id=? AND enabled AND state='connected'", send.connector_id!) ||
      !sameTarget(db, send))
  )
    return false;
  if (send.decided_by === "user") return true;
  try {
    const meta = metadata.parse(json(send.payload));
    const caller = identify(db, { actor: meta.actor, id: meta.caller_id });
    if (!caller || send.decided_by !== "policy") return false;
    const demo = one(
      db,
      "SELECT id FROM runs WHERE id=? AND item_id=? AND started_by='automation'",
      meta.caller_id,
      send.item_id!
    );
    const route = authorize(
      db,
      caller,
      meta.op,
      { ...meta, item_id: send.item_id },
      ctx.review ??
        (demo
          ? one(db, "SELECT 1 FROM runs WHERE id=? AND routine_target IS NOT NULL", meta.caller_id)
            ? routineReview(db, String(send.item_id), meta.caller_id)
            : demoReview
          : undefined),
      Trust.parse(send.trust)
    );
    if (route.result !== "direct" && route.result !== "grace") return false;
    if (route.result === "grace" && send.level === "direct") return false;
    const target = one(
      db,
      "SELECT i.connector_id,i.sender_name,m.\"to\" destination FROM items i LEFT JOIN messages m ON m.item_id=i.id AND m.kind='draft' WHERE i.id=?",
      send.item_id!
    );
    return (
      route.policy_id === send.policy_id &&
      (meta.op !== "reply" ||
        (target?.connector_id === send.connector_id &&
          (target?.destination ?? target?.sender_name) === send.to))
    );
  } catch {
    return false;
  }
}
const selects = "SELECT o.*,d.decided_by,d.policy_id FROM outbound o JOIN decisions d ON d.id=o.decision_id ";
// 閉じている間に取り消しの機会がなくならないよう、未着手の猶予だけを取り直す（処理ロジック5-1）。
export function restartGrace(db: Db, now: number) {
  const until = now + 30000;
  transaction(db, () => {
    for (const row of all(
      db,
      `SELECT o.id,o.decision_id,e.id effect_id
      FROM outbound o JOIN undo_changes u ON u.id=o.decision_id
      JOIN effect_outbox e ON e.op_id=u.op_id
      WHERE o.level='grace' AND o.state='waiting' AND u.undone_at IS NULL
        AND e.kind='send_outbound' AND e.status='pending'`
    )) {
      update(db, "outbound", String(row.id), { send_after: until });
      update(db, "decisions", String(row.decision_id), { commit_at: until });
      update(db, "undo_changes", String(row.decision_id), { until });
      update(db, "effect_outbox", String(row.effect_id), { available_at: until });
    }
  });
}
export function reviewWaiting(ctx: Context) {
  const returned: string[] = [];
  for (const send of all(
    ctx.db,
    selects + "WHERE o.state='waiting' AND (d.decided_by='policy' OR ?)",
    Number(!!services(ctx.db).hub)
  )) {
    if (!allowed(ctx, send)) returned.push(undo(ctx, String(send.id), true).item.id);
  }
  return returned;
}
function prepare(ctx: Context, owner: string) {
  const { db, now } = ctx;
  const effect = claim(db, now, owner, services(db).live);
  if (!effect) return null;
  const key = String(effect.id);
  const payload = z
    .object({
      item_id: z.string().optional(),
      message_id: z.string().optional(),
      outbound_id: z.string().optional()
    })
    .parse(json(effect.payload));
  if (effect.kind === "demo_arrival") {
    if (one(db, "SELECT 1 FROM outbound WHERE id=? AND state='sent'", required(payload.outbound_id)))
      arrive(ctx, required(payload.item_id));
    complete(db, key, owner, "succeeded", now);
    return true;
  }
  if (effect.kind !== "send_outbound") {
    // 返信の取り消し期間が過ぎるまで、見本のエンジンも動かさない。
    if (effect.kind === "prompt_engine" && payload.message_id && payload.item_id) {
      const session = currentRun(db, payload.item_id);
      const row = one(
        db,
        "SELECT * FROM messages WHERE id=? AND item_id=?",
        payload.message_id,
        payload.item_id
      );
      if (session && session.id === effect.run_id && row)
        return {
          key,
          effect,
          prompt: {
            runId: session.id,
            choice: session.choice,
            message: messageFromRow(row),
            now
          }
        };
    }
    if (effect.run_id)
      insert(db, "run_events", {
        run_id: effect.run_id,
        event_type: effect.kind,
        payload: effect.payload,
        at: now
      });
    complete(db, key, owner, effect.run_id ? "succeeded" : "failed", now);
    return true;
  }
  const send = required(one(db, selects + "WHERE o.id=?", required(payload.outbound_id)));
  if (send.state !== "waiting" && send.state !== "sending") {
    complete(db, key, owner, "cancelled", now);
    return true;
  }
  if (Number(send.send_after) > now) {
    update(db, "effect_outbox", key, {
      status: "pending",
      available_at: send.send_after,
      lease_owner: null,
      lease_expires_at: null
    });
    return true;
  }
  if (send.state === "waiting" && !allowed(ctx, send)) {
    undo(ctx, String(send.id), true);
    complete(db, key, owner, "cancelled", now);
    return true;
  }
  // 初回の照合中は、まだ渡していないので接続解除や停止で取り消せる。
  if (!services(db).hub) update(db, "outbound", String(send.id), { state: "sending" });
  return { key, send };
}

// 選ぶまでに、カレンダーのほうが変わっていた。古い案は引っこめて、見直すかを聞く
function outdated(ctx: Context, item_id: string) {
  const { db, now } = ctx;
  const headline = "The calendar changed, so nothing was done";
  const choice = currentRun(db, item_id)?.choice;
  const { seq } = writeMessage(ctx, item_id, {
    kind: "question",
    author_kind: "agent",
    engine: choice?.engine ?? null,
    model: choice?.model ?? null,
    failed: true,
    headline,
    body: null,
    trust: "local_workspace"
  });
  run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", item_id);
  const proposal_id = id("prp");
  insert(db, "proposals", { id: proposal_id, item_id, question: headline, state: "open", created_at: now });
  const options = [
    ["Check the event again", "continue_work", "in_progress", "Working"],
    ["Leave it", "other", "done", "Not changed"]
  ] as const;
  options.forEach(([label, next_kind, next_state, result_text], i) =>
    insert(db, "options", {
      id: id("opt"),
      proposal_id,
      seq: i + 1,
      label,
      next_kind,
      next_state,
      result_text,
      recommended: !i
    })
  );
  update(db, "items", item_id, { ai_line: headline, current_from_seq: seq, unread: true });
  changed(ctx, item_id, true);
}

// 処理ロジック5-2。送信の前後でコミットを分け、期限切れの担当者には結果を書かせない。
export function processOne(ctx: Context, sender: Sender, clock: () => number) {
  const { db, now, events } = ctx;
  const owner = id("worker");
  const task = transaction(db, () => prepare(ctx, owner));
  if (!task || task === true) return !!task;
  if ("effect" in task && task.effect) {
    let success = false;
    try {
      services(db).engine.prompt(task.prompt);
      success = true;
    } catch {
      // 受け取ったか不明な依頼は再送せず、ほかの送信を進める。
    }
    transaction(db, () => {
      if (complete(db, task.key, owner, success ? "succeeded" : "failed", now))
        insert(db, "run_events", {
          run_id: task.effect.run_id,
          event_type: task.effect.kind,
          payload: task.effect.payload,
          at: now
        });
    });
    return true;
  }
  const { key, send } = task;
  const token = String(send.idempotency_key);
  const hub = services(db).hub;
  const ref = one(db, "SELECT secret_ref FROM connectors WHERE id=?", send.connector_id!)?.secret_ref;
  let timedOut = false;
  const owns = () =>
    !timedOut &&
    db.isOpen &&
    clock() < now + 25000 &&
    !!one(
      db,
      `SELECT 1 FROM effect_outbox e,items i,connectors c WHERE e.id=? AND e.status='running' AND e.lease_owner=? AND i.id=? AND i.deleted_at IS NULL AND c.id=? AND c.secret_ref IS ?`,
      key,
      owner,
      send.item_id!,
      send.connector_id!,
      ref ?? null
    );
  const finish = (external: string | null, code: string | null = null) => {
    if (!owns()) return;
    const now = clock();
    ctx.now = now;
    transaction(db, () => {
      if (!complete(db, key, owner, external ? "succeeded" : "failed", now)) return;
      if (code === "auth_expired" && hub) expire(ctx, String(send.connector_id));
      const result = external ? "sent" : "failed";
      const itemId = String(send.item_id);
      const payload = z
        .object({
          op: z.string(),
          body: z.string(),
          result_text: z.string(),
          outcome: z.string().nullable()
        })
        .parse(json(send.payload));
      if (!external) {
        // 判断を戻すと返信文は履歴から消えるため、先に本人の文を下書きに残す。
        if (send.decided_by === "user" && send.kind === "send_reply" && payload.body)
          saveDraft(db, getItem(db, itemId), payload.body, now, { actor: "user" });
        update(db, "outbound", String(send.id), { state: "waiting" });
        undo(ctx, String(send.id), true, true);
        if (send.kind === "merge") update(db, "pulls", itemId, { checked_at: null, auto_merge: false });
        if (code === "duplicate") {
          if (one(db, "SELECT 1 FROM connectors WHERE id=? AND service='github'", send.connector_id!))
            afterTransaction(db, (ok) => ok && hub?.reread(itemId));
          else outdated(ctx, itemId);
        }
      } else if (send.decided_by === "policy" || payload.op === "reply_by_voice") {
        update(db, "items", itemId, {
          state: "done",
          work_state: null,
          state_changed_at: now,
          ai_line: payload.result_text,
          outcome: payload.outcome
        });
        changed(ctx, itemId, true);
      }
      if (external && hub) {
        if (send.kind === "merge") {
          update(db, "pulls", itemId, { state: "merged", auto_merge: false });
          // 次に変えるものは、新しい変更として数えはじめる
          run(db, "UPDATE runs SET base=NULL WHERE item_id=?", itemId);
        }
        recordSent(db, send, external, now);
        const fresh = one(
          db,
          `SELECT seq FROM messages WHERE item_id=? AND author_kind='person' AND seq>json_extract(?, '$.through') ORDER BY seq LIMIT 1`,
          itemId,
          send.destination!
        );
        if (fresh)
          update(db, "items", itemId, {
            state: "needs_decision",
            current_from_seq: fresh.seq,
            outcome: null,
            ai_line: null,
            prep: "none",
            work_state: null,
            state_changed_at: now
          });
        changed(ctx, itemId, true);
      }
      update(db, "outbound", String(send.id), {
        state: result,
        external_id: external || null,
        error: external ? null : "send_failed",
        sent_at: external ? now : null
      });
      insert(db, "logs", {
        id: id("log"),
        actor: "system",
        op: external ? "sent" : "send_failed",
        target_kind: "outbound",
        target_id: send.id,
        at: now
      });
      events.push({
        type: "send.ended",
        outbound_id: String(send.id),
        item_id: String(send.item_id),
        result
      });
    });
  };
  const failed = (error: unknown) => {
    // 未着を確かめられないときは、次の担当が照合からやり直す。まだ渡していないものは、10分で諦めて判断待ちに戻す
    const code = error instanceof Failure ? error.code : null;
    const handed = one(db, "SELECT state FROM outbound WHERE id=?", send.id!)?.state === "sending";
    if (
      ["auth_expired", "send_failed", "invalid_request", "not_found", "duplicate"].includes(code ?? "") ||
      (!handed && clock() - Number(send.send_after) > 600000)
    )
      finish(null, code);
  };
  const deliver = (found: string | null) => {
    if (!owns()) return;
    if (found) return finish(found);
    const stopped = one(
      db,
      "SELECT json_extract(payload,'$.stopped') stopped FROM effect_outbox WHERE id=?",
      key
    )?.stopped;
    if (stopped || !allowed(ctx, send)) {
      transaction(db, () => {
        if (!complete(db, key, owner, "cancelled", clock())) return;
        update(db, "outbound", String(send.id), { state: "waiting" });
        undo(ctx, String(send.id), true);
      });
      return;
    }
    if (hub) update(db, "outbound", String(send.id), { state: "sending" });
    const result = sender.send({
      idempotency_key: token,
      connector_id: String(send.connector_id),
      kind: String(send.kind),
      to: String(send.to),
      payload: json(send.payload)
    });
    if (result instanceof Promise) return result.then((value) => finish(value));
    finish(result);
  };
  try {
    const lookup = hub || send.state === "sending" ? sender.lookup(token) : null;
    const pending = lookup instanceof Promise ? lookup.then(deliver) : deliver(lookup);
    if (pending) {
      let timer: ReturnType<typeof setTimeout>;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          resolve();
        }, 25000);
        timer.unref();
      });
      return Promise.race([pending.catch(failed), timeout]).finally(() => clearTimeout(timer));
    }
  } catch (error) {
    failed(error);
  }
  return true;
}
