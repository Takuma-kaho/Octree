import { z } from "zod";
import * as C from "../codes";
import { Attachment, DiffComment, ItemSummary, Message, ModelChoice } from "../model/item";
import { Automation, Repeat } from "../model/world";
import { defineOp, HUMAN } from "./define";

const ItemId = z.object({ item_id: z.string() });
const AutomationId = z.object({ automation_id: z.string() });

export const threadOps = {
  start_thread: defineOp({
    about:
      "Start new work with an agent. Say what to do and how to know it is finished. Stay within your permission. Only the user can set repeat. Otherwise pass null.",
    input: z
      .object({
        text: z.string(),
        attachments: z.array(Attachment),
        // null は自動、"none" はプロジェクトなし
        project_id: z.string().nullable().describe("null for Auto, none for no project, or a project ID"),
        // null はプロジェクトのはじめのフォルダ、"all" はすべて
        folder_id: z.string().nullable(),
        separate_copy: z.boolean(),
        // null は Agent decides
        priority: C.Priority.nullable(),
        mode: C.Mode,
        choice: ModelChoice,
        repeat: Repeat.nullable(),
        // くり返しが「似たものが来たとき」のときの条件。null なら、書いた文から決める
        match_text: z.string().nullable()
      })
      .refine((v) => v.text.trim() !== "" || v.attachments.length > 0, "text or attachments"),
    output: z.object({ item: ItemSummary, automation: Automation.nullable() }),
    callers: { human: true, ai: "work", auto: true },
    effect: "reversible",
    errors: ["invalid_request", "not_found", "over_limit", "agent_unavailable", "usage_exhausted"]
  }),
  reply_thread: defineOp({
    about:
      "Continue an active or completed thread immediately. Only the user can resume stopped work or continue an engine thread awaiting a decision. Wait for the user to resolve permission requests and for any undo period to end.",
    input: ItemId.extend({
      body: z.string(),
      attachments: z.array(Attachment),
      comments: z.array(DiffComment).optional(),
      choice: ModelChoice
    }),
    output: z.object({ item: ItemSummary, message: Message }),
    callers: { human: true, ai: "work", auto: false },
    effect: "reversible",
    errors: ["not_found", "invalid_request", "busy", "over_limit", "agent_unavailable", "usage_exhausted"]
  }),
  stop_run: defineOp({
    about: "Stop the work of an item right away. Nothing it queued is sent.",
    input: ItemId,
    output: z.object({ item: ItemSummary }),
    callers: HUMAN,
    effect: "root",
    errors: ["not_found"]
  }),
  resume_run: defineOp({
    about: "Continue stopped work from where it was.",
    // 省略なら今すぐ。時刻なら予約、null なら予約を取り消す
    input: ItemId.extend({ resume_at: z.number().int().nonnegative().nullable().optional() }),
    output: z.object({ item: ItemSummary }),
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "agent_unavailable"]
  }),
  save_automation: defineOp({
    about: "Create or change work that starts by itself. A new one waits for its next time.",
    input: z.object({
      id: z.string().nullable(),
      text: z.string(),
      attachments: z.array(Attachment),
      // 直すとき、残す添付（Automation.attachments の src）
      keep_attachments: z.array(z.string()),
      repeat: Repeat,
      match_text: z.string().nullable(),
      mode: C.Mode,
      choice: ModelChoice,
      project_id: z.string().nullable().describe("null for Auto, none for no project, or a project ID"),
      enabled: z.boolean()
    }),
    output: z.object({ automation: Automation }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found", "invalid_request"]
  }),
  delete_automation: defineOp({
    about: "Delete an automation. Threads it started stay.",
    input: AutomationId,
    output: z.object({}),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  run_automation: defineOp({
    about: "Run an automation now, without changing its next time.",
    input: AutomationId,
    output: z.object({ automation: Automation, item: ItemSummary }),
    callers: { human: true, ai: false, auto: true },
    effect: "reversible",
    errors: ["not_found", "agent_unavailable", "usage_exhausted"]
  })
};
