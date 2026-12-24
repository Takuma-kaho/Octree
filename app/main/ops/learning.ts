import { z } from "zod";
import { RequestAnswer, type Priority } from "@shared/codes";
import type { Rule } from "@shared/model/world";
import type { ItemSummary } from "@shared/model/item";
import { insert, id, all, one, json } from "../db";
import { count, setCount, streakKey } from "../db/learning";
import { sourceName } from "../db/search";
import { getSettings } from "../db/settings";
import { rules } from "../db/world";
import type { Context } from "./context";

export interface Learning {
  counter?: string;
  before?: number;
  rule_id?: string;
}
export function remember(ctx: Context, change: Learning, key: string, n: number) {
  change.counter = key;
  change.before = count(ctx.db, key);
  setCount(ctx.db, key, n);
}
function learn(
  ctx: Context,
  item: ItemSummary,
  change: Learning,
  rule: Pick<Rule, "kind" | "source" | "text" | "origin">,
  condition: object,
  effect: object
) {
  const { db, events, now } = ctx;
  change.rule_id = id("lrn");
  insert(db, "rules", {
    id: change.rule_id,
    ...rule,
    condition,
    effect,
    state: "active",
    hits: 0,
    origin_item_id: item.id,
    created_at: now
  });
  const list = rules(db);
  events.push({ type: "world.changed", lists: { rules: list } });
  return list.find((r) => r.id === change.rule_id) ?? null;
}
export function learnPriority(ctx: Context, item: ItemSummary, change: Learning, priority: Priority) {
  const { learn: enabled, language } = getSettings(ctx.db);
  if (!enabled || ctx.caller.actor !== "user" || item.priority === priority) return null;
  const who = item.sender ?? sourceName(item);
  const key = JSON.stringify(["priority", who, priority]);
  const n = count(ctx.db, key) + 1;
  remember(ctx, change, key, n);
  if (n !== 2) return null;
  const ja = language === "ja";
  const label = ja
    ? { urgent: "緊急", high: "高", medium: "中", low: "低" }[priority]
    : priority.charAt(0).toUpperCase() + priority.slice(1);
  return learn(
    ctx,
    item,
    change,
    {
      kind: "priority",
      source: "priority_change",
      text: ja ? `${who}${item.sender ? "さん" : ""}は「${label}」で届く` : `${who} arrives as ${label}`,
      origin: ja ? `2回「${label}」に変えた` : `Changed to ${label} twice`
    },
    { sender: who },
    { priority }
  );
}
export function learnHide(ctx: Context, item: ItemSummary, change: Learning, text: string) {
  const { learn: enabled, language } = getSettings(ctx.db);
  if (!text || !enabled || ctx.caller.actor !== "user") return null;
  return learn(
    ctx,
    item,
    change,
    {
      kind: "hide",
      source: "hide_reason",
      text,
      origin:
        language === "ja"
          ? `「${item.title}」を非表示にしたときの理由`
          : `Your reason for hiding “${item.title}”`
    },
    { sender: item.sender, source: item.source, reason: text },
    { hide: true }
  );
}
export function recordSend(ctx: Context, item: ItemSummary, change: Learning, unchanged: boolean) {
  if (!item.connector_id || !item.sender || ctx.caller.actor !== "user") return;
  const key = streakKey(item.connector_id, item.sender);
  remember(ctx, change, key, unchanged ? count(ctx.db, key) + 1 : 0);
}

// 処理ロジック6章。同じ確認への直近5回の答えを見れば、取り消した分も自然に除ける。
export function learnAnswer(
  ctx: Context,
  item: ItemSummary,
  change: Learning,
  requestId: string,
  label: string
) {
  const { learn: enabled, language } = getSettings(ctx.db);
  if (!enabled || ctx.caller.actor !== "user") return null;
  const request = one(ctx.db, "SELECT kind,detail,answer FROM requests WHERE id=?", requestId);
  if (!request?.answer) return null;
  const answers = all(
    ctx.db,
    `SELECT answer FROM requests WHERE kind=? AND json_remove(detail,'$.temporary_high')=json_remove(?,'$.temporary_high') AND state='answered' AND answered_by='user' ORDER BY created_at DESC,rowid DESC LIMIT 6`,
    request.kind!,
    request.detail!
  );
  if (
    answers.length < 5 ||
    !answers.slice(0, 5).every((a) => a.answer === request.answer) ||
    answers[5]?.answer === request.answer
  )
    return null;
  const detail = json(request.detail);
  const text = z.object({ text: z.string() }).safeParse(detail);
  const subject = text.success ? text.data.text : item.title;
  const ja = language === "ja";
  const answer = ja
    ? { allow_once: "今回だけ許可", allow_session: "この作業のあいだ許可", deny: "許可しない" }[
        RequestAnswer.parse(request.answer)
      ]
    : label;
  return learn(
    ctx,
    item,
    change,
    {
      kind: "recommendation",
      source: "decision_history",
      text: ja ? `${subject}の確認には「${answer}」をすすめる` : `Recommend “${answer}” for ${subject}`,
      origin: ja ? `5回中5回「${answer}」` : `Chose “${answer}” 5 times in a row`
    },
    { kind: request.kind, detail },
    { answer: request.answer }
  );
}
