import { expect, it } from "vitest";
import { route, type Caller, type Rule } from "../../app/main/policy";
import { SendLevel, Trust } from "@shared/codes";

const callers: Caller[] = [
  { actor: "user" },
  { actor: "system" },
  { actor: "agent", id: "run", trust: "user", permission: "auto" },
  ...(["view", "suggest", "work"] as const).map((level) => ({
    actor: "other_app" as const,
    id: "cli",
    level
  }))
];
it("主体×操作の効果×任せる段階×出どころの全組合せ", () => {
  for (const caller of callers)
    for (const effect of ["read", "reversible", "root", "external", "decision"] as const)
      for (const level of SendLevel.options)
        for (const trust of Trust.options) {
          const op = effect === "decision" ? "decide" : "reply";
          const rule: Rule = {
            id: "pol",
            op,
            kind: "send_reply",
            target: "A",
            connector_id: "c",
            project_id: null,
            level,
            covers_untrusted: true
          };
          const actual = route(
            {
              caller,
              definition: {
                effect,
                callers: { human: true, ai: effect === "read" ? "view" : "work", auto: true }
              },
              connector: { id: "c", enabled: true, agents_allowed: true, state: "connected" },
              action: {
                ...rule,
                kind: "send_reply",
                trust,
                original: { target: "A", connector_id: "c", unchanged: true }
              },
              rules: [rule]
            },
            () => true
          );
          const expected =
            caller.actor === "user"
              ? "allow"
              : effect === "root"
                ? "human_only"
                : effect === "read"
                  ? "allow"
                  : caller.actor === "other_app" && caller.level !== "work"
                    ? "over_limit"
                    : effect === "reversible"
                      ? "allow"
                      : effect === "decision" &&
                          (caller.actor === "other_app" || trust === "external_untrusted")
                        ? "human_first"
                        : level;
          expect(
            actual.result === "deny" ? actual.code : actual.result,
            JSON.stringify({ caller, effect, level, trust })
          ).toBe(expected);
        }
});
