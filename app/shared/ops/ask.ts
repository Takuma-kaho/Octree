import { z } from "zod";
import { Artifact } from "../model/artifact";
import { AskTurn, Attachment, Message, ModelChoice, Pin } from "../model/item";
import { defineOp, HUMAN } from "./define";

const TurnId = z.object({ turn_id: z.string() });
const ArtifactId = z.object({ artifact_id: z.string() });
const Pins = z.object({ pins: z.array(Pin) });

export const askOps = {
  // 答えは、できごと（ask.changed）で少しずつ届く
  ask: defineOp({
    about: "Ask about an item on the side. Nothing goes to the agent doing the work.",
    input: z.object({
      item_id: z.string(),
      question: z.string(),
      attachments: z.array(Attachment),
      choice: ModelChoice,
      // やり直すときは、置きかえる答え。attachments が空なら、前に付けたものをそのまま使う
      replace_turn_id: z.string().nullable()
    }),
    output: z.object({ turn: AskTurn }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found", "invalid_request", "agent_unavailable", "usage_exhausted"]
  }),
  stop_ask: defineOp({
    about: "Stop an answer. What the user has already seen stays.",
    // 画面に出ていたところまで。考え中に止めたら空
    input: TurnId.extend({ shown_answer: z.string() }),
    output: z.object({ turn: AskTurn }),
    callers: HUMAN,
    effect: "root",
    errors: ["not_found"]
  }),
  resume_ask: defineOp({
    about: "Continue a stopped answer from where it was.",
    input: TurnId,
    output: z.object({ turn: AskTurn }),
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "agent_unavailable"]
  }),
  reset_ask: defineOp({
    about: "Start a new side conversation. Pins of the item are removed too.",
    input: z.object({ item_id: z.string() }),
    output: z.object({}),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  use_as_reply: defineOp({
    about: "Turn an answer into reply text.",
    input: TurnId,
    output: z.object({ body: z.string(), target: z.enum(["draft", "reply"]) }),
    callers: HUMAN,
    effect: "read",
    errors: ["not_found"]
  }),
  add_pin: defineOp({
    about: "Put a pin on a part of an artifact.",
    input: ArtifactId.extend({
      page: z.number().int(),
      path: z.string(),
      fx: z.number(),
      fy: z.number(),
      x: z.number(),
      y: z.number()
    }),
    output: Pins,
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  remove_pin: defineOp({
    about: "Remove a pin that has not been sent.",
    input: z.object({ pin_id: z.string() }),
    output: Pins,
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found", "duplicate"]
  }),
  comment_on_diff: defineOp({
    about: "Comment on one line of a diff. It goes to the agent as an instruction.",
    input: ArtifactId.extend({ path: z.string(), line: z.number().int(), body: z.string().min(1) }),
    output: z.object({ message: Message }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found", "agent_unavailable"]
  }),
  pick_variant: defineOp({
    about: "Choose one of the images made for an artifact.",
    input: ArtifactId.extend({ index: z.number().int().min(0) }),
    output: z.object({ artifact: Artifact }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found", "invalid_request"]
  }),
  make_another: defineOp({
    about: "Make one more image for an artifact and choose it.",
    input: ArtifactId,
    output: z.object({ artifact: Artifact }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found", "agent_unavailable", "usage_exhausted"]
  })
};
