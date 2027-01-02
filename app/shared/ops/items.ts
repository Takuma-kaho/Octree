import { z } from "zod";
import * as C from "../codes";
import { Artifact } from "../model/artifact";
import { Attachment, DiffComment, ItemDetail, ItemSummary, ModelChoice } from "../model/item";
import { Settings } from "../model/settings";
import { Overview, Rule } from "../model/world";
import { defineOp, HUMAN } from "./define";

const ItemId = z.object({ item_id: z.string() });

// 取り消せるもの。until を過ぎたら取り消せない（操作一覧 4章）
export const Undo = z.object({ id: z.string(), until: z.number().int() });
const Changed = z.object({ item: ItemSummary, undo: Undo.nullable() });
// 学習した決まりができたときは、それも返す
const ChangedAndLearned = Changed.extend({ learned: Rule.nullable() });

// 当たったところ。[始まり, 終わり) を、返した文の中の位置で
const Ranges = z.array(z.tuple([z.number().int(), z.number().int()]));

export const itemOps = {
  get_overview: defineOp({
    about: "Everything the app window needs when it opens.",
    input: z.object({}),
    output: Overview,
    callers: HUMAN,
    effect: "read",
    errors: []
  }),
  list_items: defineOp({
    about:
      "List items by state, newest first. Use this to see what is waiting for the user or in progress. Follow next_cursor for more, and use get_item to read one.",
    input: z.object({
      state: C.ItemState.nullable(),
      project_id: z.string().nullable(),
      cursor: z.string().nullable()
    }),
    output: z.object({ items: z.array(ItemSummary), next_cursor: z.string().nullable() }),
    callers: { human: true, ai: "view", auto: false },
    effect: "read",
    errors: ["invalid_request"]
  }),
  get_item: defineOp({
    about:
      "Read one item: its messages, the open question with its options, the draft, and artifacts. Use it before acting on an item.",
    input: ItemId,
    output: ItemDetail,
    callers: { human: true, ai: "view", auto: false },
    effect: "read",
    errors: ["not_found"]
  }),
  search: defineOp({
    about:
      "Find items by words in the title, sender, messages, drafts and replies. Words separated by spaces must all match. Letter case, width and kana type are ignored.",
    input: z.object({ query: z.string().max(200) }),
    output: z.object({
      items: z.array(
        z.object({
          item: ItemSummary,
          title_ranges: Ranges,
          sender_ranges: Ranges,
          // 題に当たらず本文に当たったとき、その前後の文
          excerpt: z.object({ text: z.string(), ranges: Ranges }).nullable()
        })
      ),
      projects: z.array(z.object({ project_id: z.string(), name_ranges: Ranges }))
    }),
    callers: { human: true, ai: "view", auto: false },
    effect: "read",
    errors: ["invalid_request"]
  }),
  decide: defineOp({
    about:
      "Choose one option of the open question. When the item has a draft, the first option sends it; pass the edited text in draft_body. Permission requests from an engine cannot be answered here.",
    input: ItemId.extend({
      option_id: z.string(),
      draft_body: z.string().nullable(),
      replacement_folder: z.string().optional()
    }),
    output: Changed,
    callers: { human: true, ai: "work", auto: false },
    effect: "decision",
    errors: ["not_found", "duplicate", "invalid_request", "human_only", "not_connected"]
  }),
  answer_request: defineOp({
    about: "Answer a permission request from an engine.",
    input: ItemId.extend({ request_id: z.string(), option_id: z.string() }),
    output: Changed,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "duplicate", "invalid_request"]
  }),
  reply: defineOp({
    about:
      "Reply to an item in your own words. To a person it is sent through the connected service; to an agent it continues the work. For an external app question, the text is the answer. Comments on lines of a diff can go with a reply to an agent.",
    input: ItemId.extend({
      body: z.string(),
      attachments: z.array(Attachment),
      // 差分へのコメント。何か所か書いたものを、まとめて1回で送る。エンジンへの返信だけ
      comments: z.array(DiffComment).default([]),
      // エンジンへの返信だけ。別のエンジンなら、これまでのやり取りを渡して、同じ案件で続ける
      choice: ModelChoice.nullable()
    }),
    output: Changed.extend({ route: C.ReplyRoute, new_item_id: z.string().nullable() }),
    callers: { human: true, ai: "work", auto: false },
    effect: "external",
    errors: ["not_found", "duplicate", "invalid_request", "not_connected", "agent_unavailable"]
  }),
  reply_by_voice: defineOp({
    about: "Send what the user said as a reply.",
    input: ItemId.extend({ body: z.string().min(1) }),
    output: Changed,
    callers: HUMAN,
    effect: "external",
    errors: ["not_found", "duplicate", "not_connected", "agent_unavailable"]
  }),
  save_draft: defineOp({
    about:
      "Write or replace a draft. External apps can only save drafts on their own items. Nothing is sent.",
    input: ItemId.extend({ body: z.string() }),
    output: z.object({ item: ItemSummary }),
    callers: { human: true, ai: "suggest", auto: true },
    effect: "reversible",
    errors: ["not_found", "too_large"]
  }),
  set_cc: defineOp({
    about: "Choose whether one of the people in copy gets the reply.",
    input: ItemId.extend({ address: z.string(), included: z.boolean() }),
    output: z.object({ item: ItemSummary }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found", "duplicate"]
  }),
  mark_done: defineOp({
    about:
      "Close an item that needs nothing more. For the user this also ends work in progress. From an agent this works only on report-only items.",
    input: ItemId,
    output: Changed,
    callers: { human: true, ai: "work", auto: false },
    effect: "reversible",
    errors: ["not_found", "duplicate", "not_allowed"]
  }),
  hide: defineOp({
    about: "Hide an item that did not need the user. A reason becomes a rule for similar items.",
    input: ItemId.extend({ reason: z.string().nullable() }),
    output: ChangedAndLearned,
    callers: { human: true, ai: false, auto: true },
    effect: "reversible",
    errors: ["not_found", "duplicate"]
  }),
  list_hidden: defineOp({
    about: "List hidden items with why each one was hidden, newest first.",
    input: z.object({}),
    output: z.object({
      items: z.array(
        z.object({
          item: ItemSummary,
          // 本人が書いた理由。書かなかったときと、決まりで隠したときは null
          reason: z.string().nullable(),
          by: z.enum(["user", "rule"])
        })
      )
    }),
    callers: HUMAN,
    effect: "read",
    errors: []
  }),
  unhide: defineOp({
    about: "Bring a hidden item back to where it was. A rule learned from the reason stays.",
    input: ItemId,
    output: z.object({ item: ItemSummary }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found", "duplicate"]
  }),
  undo: defineOp({
    about: "Take back the last change while it can still be undone.",
    input: z.object({ undo_id: z.string() }),
    output: z.object({ item: ItemSummary }),
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "timeout"]
  }),
  set_priority: defineOp({
    about: "Change how high an item is listed. Use urgent only when waiting would cause harm.",
    input: ItemId.extend({ priority: C.Priority }),
    output: ChangedAndLearned,
    callers: { human: true, ai: "work", auto: true },
    effect: "reversible",
    errors: ["not_found"]
  }),
  move_to_project: defineOp({
    about:
      "Move an item to another project. Use list_projects to find the project. A thread moves only while its work is stopped, and its next message runs in the new project’s folder.",
    input: ItemId.extend({ project_id: z.string() }),
    output: Changed,
    callers: { human: true, ai: "work", auto: true },
    effect: "reversible",
    errors: ["not_found", "invalid_request"]
  }),
  set_mode: defineOp({
    about: "Change what happens when a thread finishes.",
    input: ItemId.extend({ mode: C.Mode }),
    output: z.object({ item: ItemSummary }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  mark_read: defineOp({
    about: "Mark an item as read when the user opens it.",
    input: ItemId,
    output: z.object({ item: ItemSummary }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  mark_unread: defineOp({
    about: "Mark an item as unread again.",
    input: ItemId,
    output: z.object({ item: ItemSummary }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  mark_project_read: defineOp({
    about: "Mark every item of a project as read.",
    input: z.object({ project_id: z.string() }),
    output: z.object({ changed: z.number().int() }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  list_editors: defineOp({
    about: "List the editors installed on this Mac and Finder.",
    input: z.object({}),
    output: z.object({
      editors: z.array(z.object({ id: z.string(), name: z.string(), icon: z.string().nullable() }))
    }),
    callers: HUMAN,
    effect: "read",
    errors: []
  }),
  open_folder: defineOp({
    about: "Open the thread’s working folder, or one file in it, in an editor or Finder.",
    input: ItemId.extend({
      editor: z.string(),
      // フォルダの中のファイルを開くとき。path は find_files と read_file が返したもの
      file: z
        .object({ path: z.string().min(1).max(2000), line: z.number().int().positive().nullable() })
        .nullable()
        .default(null)
    }),
    output: z.object({}),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  // 答えに出てきたファイル名のうち、作業するフォルダに本当にあるもの。name は聞かれたまま返す
  find_files: defineOp({
    about: "Find which of these file names exist in the thread’s working folder.",
    input: ItemId.extend({ names: z.array(z.string().min(1).max(1000)).max(100) }),
    output: z.object({
      files: z.array(
        z.object({ name: z.string(), path: z.string(), line: z.number().int().positive().nullable() })
      )
    }),
    callers: HUMAN,
    effect: "read",
    errors: ["not_found"]
  }),
  // text：文字のファイル。src：画像（data:）。どちらでもなければ両方 null。more：長いので途中まで
  read_file: defineOp({
    about: "Read one file in the thread’s working folder.",
    input: ItemId.extend({ path: z.string().min(1).max(2000) }),
    output: z.object({
      path: z.string(),
      text: z.string().nullable(),
      src: z.string().nullable(),
      more: z.boolean()
    }),
    callers: HUMAN,
    effect: "read",
    errors: ["not_found"]
  }),
  cancel_auto_merge: defineOp({
    about: "Stop merging by itself when the checks pass. The user is asked instead.",
    input: ItemId,
    output: z.object({ item: ItemSummary }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  open_in_source: defineOp({
    about:
      "Open the item in the app it came from. With reply, open the reply box there with the draft filled in.",
    input: ItemId.extend({ reply: z.boolean().default(false) }),
    output: z.object({}),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found", "not_connected"]
  }),
  set_view: defineOp({
    about: "Change how the Inbox is sorted and grouped.",
    input: z.object({
      changes: Settings.pick({
        sort_to_decide: true,
        sort_others: true,
        group_by: true,
        show_fyi: true
      }).partial()
    }),
    output: z.object({ settings: Settings }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["invalid_request"]
  }),
  get_artifact: defineOp({
    about: "Read one artifact of an item: a diff, a table, a plan, test results and so on.",
    input: z.object({ artifact_id: z.string() }),
    output: Artifact,
    callers: { human: true, ai: "view", auto: false },
    effect: "read",
    errors: ["not_found"]
  }),
  dismiss_notice: defineOp({
    about: "Hide the notice above the Inbox.",
    input: z.object({ notice_id: z.string() }),
    output: z.object({}),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  })
};
