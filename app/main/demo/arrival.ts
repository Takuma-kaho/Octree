import { matchArrival } from "./matches";
import { record } from "../db/receipts";
import { OPS } from "@shared/ops";
import { id, insert, update } from "../db";
import { authorize } from "../db/access";
import { getItem, changed, type Context } from "../ops/context";
import { decide } from "../ops/decisions";
import type { Review } from "../policy";

import { items, messages, options } from "./items";

const reply =
  "佐藤さん、追加の写真も受け取りました。トップの2枚目に入れて、あわせて確認用のリンクをお送りします。";
// 見立ての代役はこの見本の組だけ。実際の呼び出しには使わない。
export const demoReview: Review = (a) =>
  a.op === "reply" && a.connector_id === "con_01" && a.target === "佐藤 美咲" && a.body === reply;
export function arrive(ctx: Context, sourceId: string) {
  const { db, now } = ctx;
  const source = getItem(db, sourceId);
  const item = items.find((x) => x.id === "itm_D04")!;
  const key = id("itm"),
    runId = id("run"),
    proposalId = id("prp");
  insert(db, "items", {
    id: key,
    source: "gmail",
    origin: "connector",
    connector_id: source.connector_id,
    sender_name: source.sender,
    project_id: source.project_id,
    title: "写真をもう1枚送りました",
    ai_line: "返信の下書きあり",
    state: "needs_decision",
    reason: "reply_needed",
    prep: "drafted",
    priority: "high",
    priority_source: "learned",
    unread: true,
    arrived_at: now,
    state_changed_at: now,
    ask_reads: item.ask_reads,
    ask_suggestions: item.ask_suggestions
  });
  for (const m of messages.filter((m) => m.item_id === item.id)) {
    const draft = m.kind === "draft";
    const body = draft
      ? reply
      : "さっきの写真に加えて、テラス席の写真も1枚送ります。使えそうならお願いします。";
    insert(db, "messages", {
      id: id("msg"),
      item_id: key,
      seq: m.seq,
      author_kind: m.author_kind,
      author_name: draft ? null : source.sender,
      author_color: m.author_color ?? null,
      author_address: m.author_address ?? null,
      engine: m.engine ?? null,
      kind: m.kind,
      failed: false,
      trust: "external_untrusted",
      at: now,
      body,
      original_body: draft ? body : null,
      to: draft ? source.sender : null,
      send_label: m.send_label ?? null
    });
  }
  matchArrival(db, key);
  insert(db, "proposals", {
    id: proposalId,
    item_id: key,
    question: "写真をもう1枚送りました",
    state: "open",
    created_at: now
  });
  for (const o of options.filter((o) => o.proposal_id === "prp_D04"))
    insert(db, "options", {
      ...o,
      id: id("opt"),
      proposal_id: proposalId,
      connector_id: source.connector_id
    });
  insert(db, "runs", {
    id: runId,
    item_id: key,
    agent_id: "agt_01",
    started_by: "automation",
    model: "Opus 5.5",
    effort: "medium",
    speed: "standard",
    permission: "auto",
    trust: "external_untrusted",
    state: "working",
    started_at: now
  });
  const caller = { actor: "agent", id: runId, permission: "auto", trust: "external_untrusted" } as const;
  const input = OPS.reply.input.parse({ item_id: key, body: reply, attachments: [], choice: null });
  const route = authorize(db, caller, "reply", input, ctx.review ?? demoReview);
  if (route.result === "grace" || route.result === "direct") {
    const result = decide({ ...ctx, caller, route, opId: ctx.opId }, { name: "reply", input });
    record(db, ctx.opId, caller, route, "reply", input, OPS.reply.output.parse(result), now, false);
  } else {
    changed(ctx, key, true);
    update(db, "runs", runId, { state: "waiting_user" });
  }
}
