import type { ModelChoice } from "@shared/model/item";
import type { Repeat } from "@shared/model/world";
import { z } from "zod";
import * as C from "@shared/codes";
import type { OpDef } from "@shared/ops/define";

export type Caller =
  | { actor: "user" }
  | { actor: "agent"; id: string; permission: C.Permission; trust: C.Trust }
  | { actor: "other_app"; id: string; level: C.AppLevel }
  | { actor: "system" };
export const Rule = z
  .object({
    id: z.string().min(1),
    op: z.enum(["send", "reply", "decide"]),
    level: C.SendLevel,
    target: z.string().min(1).nullable(),
    kind: C.NextKind.nullable(),
    connector_id: z.string().min(1).nullable(),
    project_id: z.string().nullable(),
    covers_untrusted: z.boolean()
  })
  .refine((p) => !p.target || !!p.connector_id);
export type Rule = z.infer<typeof Rule>;
export interface Action {
  op: Rule["op"];
  kind: C.NextKind;
  connector_id: string | null;
  project_id: string | null;
  target: string | null;
  trust: C.Trust;
  original?: { target: string; connector_id: string; unchanged: boolean };
  body?: string;
}
export interface Context {
  caller: Caller;
  definition: Pick<OpDef, "effect" | "callers">;
  engine_request?: boolean;
  creates_automation?: boolean;
  resumes_work?: boolean;
  permission?: C.Permission;
  thread_permission?: C.Permission;
  default_permission?: C.Permission;
  connector?: { id: string; enabled: boolean; agents_allowed: boolean; state: C.ConnectorState } | null;
  action?: Action;
  rules?: Rule[];
}
export type Review = (action: Readonly<Action>, policy: Readonly<Rule>) => boolean;
export type Route =
  | { result: "deny"; code: "human_only" | "over_limit" | "not_allowed" }
  | { result: "allow" | "human_first" }
  | { result: "grace" | "direct"; policy_id: string; trust: C.Trust };
const human = { result: "human_first" } as const;
const deny = (code: "human_only" | "over_limit" | "not_allowed"): Route => ({ result: "deny", code });
const rank = (p: Rule) =>
  8 * Number(!!p.target) + 4 * Number(!!p.kind) + 2 * Number(!!p.project_id) + Number(!!p.connector_id);
export function selectRule(action: Action, rules: Rule[]) {
  const valid = z.array(Rule).safeParse(rules);
  if (!valid.success) return null;
  const matches = valid.data.filter(
    (p) =>
      p.op === action.op &&
      (!p.connector_id || p.connector_id === action.connector_id) &&
      (!p.target || p.target === action.target) &&
      (!p.kind || p.kind === action.kind) &&
      (!p.project_id || p.project_id === action.project_id)
  );
  matches.sort(
    (a, b) => rank(b) - rank(a) || C.SendLevel.options.indexOf(a.level) - C.SendLevel.options.indexOf(b.level)
  );
  const [first, second] = matches;
  if (!first || (second && rank(first) === rank(second) && first.level === second.level)) return null;
  return first;
}
export function callerTrust(caller: Caller): C.Trust {
  switch (caller.actor) {
    case "other_app":
      return "external_untrusted";
    case "agent":
      return caller.trust;
    case "user":
      return "user";
    case "system":
      return "local_workspace";
  }
}
export function weakest(...values: C.Trust[]): C.Trust {
  return values.includes("external_untrusted")
    ? "external_untrusted"
    : values.includes("local_workspace")
      ? "local_workspace"
      : "user";
}

// 承認制御設計4-5。古い設定からの実行でも、受信をきっかけに全権を渡さない。
export function automationChoice(choice: ModelChoice, repeat?: Repeat | null): ModelChoice {
  return repeat?.kind === "similar" && choice.permission === "full"
    ? { ...choice, permission: "auto" }
    : choice;
}

// 処理ロジック5-0。見立てには、決まった規則を通ったものだけ渡す。
export function route(context: Context, review?: Review): Route {
  try {
    const {
      caller,
      definition: { effect, callers },
      engine_request,
      connector,
      action
    } = context;
    if (caller.actor === "user") return callers.human ? { result: "allow" } : deny("not_allowed");
    if (effect === "root" || engine_request || context.creates_automation || context.resumes_work)
      return deny("human_only");
    if (caller.actor === "system") {
      if (!callers.auto) return deny("not_allowed");
    } else {
      if (!callers.ai) return deny("human_only");
      const level = caller.actor === "agent" ? "work" : caller.level;
      if (C.AppLevel.options.indexOf(level) < C.AppLevel.options.indexOf(callers.ai))
        return deny("over_limit");
    }
    const permissions = C.Permission.options;
    const max =
      caller.actor === "agent"
        ? permissions.indexOf(caller.permission)
        : Math.min(permissions.indexOf("auto"), permissions.indexOf(context.default_permission ?? "auto"));
    for (const requested of [context.permission, context.thread_permission]) {
      if (
        requested !== undefined &&
        (!permissions.includes(requested) || permissions.indexOf(requested) > max)
      )
        return deny("over_limit");
    }
    if (
      connector === null ||
      (connector && (!connector.enabled || !connector.agents_allowed || connector.state !== "connected"))
    )
      return deny("not_allowed");
    if (effect === "read" || effect === "reversible") return { result: "allow" };
    if (
      !action ||
      !context.rules ||
      !C.Trust.safeParse(action.trust).success ||
      !C.NextKind.safeParse(action.kind).success
    )
      return human;
    if (effect === "decision" ? action.op !== "decide" : effect !== "external" || action.op === "decide")
      return human;
    if (action.connector_id !== (connector?.id ?? null) || (!action.connector_id && action.op !== "decide"))
      return human;
    const rule = selectRule(action, context.rules);
    if (!rule || rule.level === "human_first") return human;
    const source = callerTrust(caller);
    if (!C.Trust.safeParse(source).success) return human;
    const trust = weakest(action.trust, source);
    if (trust === "external_untrusted") {
      if (
        action.op === "decide" ||
        action.kind !== "send_reply" ||
        !rule.covers_untrusted ||
        !rule.target ||
        rule.kind !== action.kind ||
        action.original?.unchanged !== true ||
        action.original.target !== rule.target ||
        action.original.connector_id !== rule.connector_id
      )
        return human;
    }
    const result: Route = { result: rule.level, policy_id: rule.id, trust };
    return review?.(structuredClone(action), structuredClone(rule)) === true ? result : human;
  } catch {
    return human;
  }
}
