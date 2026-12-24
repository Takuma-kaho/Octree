import { expect, it } from "vitest";
import { openCodeEnv, openCodeTool } from "../../app/main/engines/opencode";
import { discovered } from "../../app/main/engines/provider-cli";
import type { SessionStart } from "../../app/main/engines/types";

const start: SessionStart = {
  run_id: "run_1",
  engine: "opencode",
  purpose: "work",
  cwd: "/tmp",
  session_id: null,
  model: "m",
  effort: "low",
  speed: "standard",
  permission: "ask",
  mcp: [],
  instructions: ""
};
type Rules = Record<string, unknown>;
function config(fields: Partial<SessionStart> = {}) {
  const env = openCodeEnv({ ...start, ...fields });
  const { permission, agent } = JSON.parse(env.OPENCODE_CONFIG_CONTENT!) as {
    permission: Rules;
    agent: Record<"build" | "general" | "explore", { permission: Rules }>;
  };
  return { env, helper: permission, agent, main: agent.build.permission };
}

it("OpenCode の許可を、Octree の4段階に合わせる", () => {
  const at = (permission: SessionStart["permission"]) => config({ permission }).main;
  expect(at("ask")).toMatchObject({ "*": "ask", bash: "ask", edit: "ask", task: "deny", glob: "allow" });
  expect(at("edits")).toMatchObject({ bash: "ask", external_directory: "ask", task: "deny" });
  expect(at("auto")).toMatchObject({ bash: "allow", webfetch: "allow", external_directory: "ask" });
  expect(at("full")).toMatchObject({ "*": "allow", bash: "allow", external_directory: "allow" });
  expect(at("auto").read).toMatchObject({ "*": "allow", "*.env": "ask" });
});
it("答えの届かない助手には聞かせない", () => {
  for (const permission of ["ask", "edits", "auto", "full"] as const) {
    const { helper, agent } = config({ permission });
    expect(JSON.stringify([helper, agent.general, agent.explore])).not.toContain('"ask"');
  }
});
it("相談は読むだけ、仕分けは何も使わせず、履歴にも残さない", () => {
  const ask = config({ purpose: "ask", permission: "full" });
  expect(ask.main).toMatchObject({ "*": "deny", read: "allow", bash: "deny", edit: "deny" });
  expect(ask.env.OPENCODE_DB).toBeUndefined();
  const sort = config({ purpose: "ask", run_id: "sort_1" });
  expect(new Set(Object.values(sort.main))).toEqual(new Set(["deny"]));
  expect(sort.env.OPENCODE_DB).toBe(":memory:");
  expect(openCodeEnv().OPENCODE_DB).toBe(":memory:");
});
it("MCP の道具だけを、サーバーの名前で見分ける", () => {
  const name = (title: string, kind = "other") => openCodeTool({ title, kind, name: null }, ["octree"]).name;
  expect(name("octree_ask_decision")).toBe("mcp__octree__ask_decision");
  expect(name("octree_ask_decision", "execute")).toBeNull();
  expect(name("figma_get")).toBeNull();
});
it("OpenCode の設定から MCP サーバーを見つけ、鍵は取り込まない", () => {
  const mcp = {
    figma: { type: "remote", url: "https://mcp.example.com/mcp", headers: { A: "secret" } },
    local: { type: "local", command: ["npx", "-y", "tool@latest"], environment: { KEY: "secret" } },
    broken: { type: "local" }
  };
  expect(discovered("opencode", JSON.stringify({ mcp }))).toEqual([
    { name: "figma", address: "https://mcp.example.com/mcp", local: false },
    { name: "local", address: "npx -y tool@latest", local: true }
  ]);
  expect(discovered("opencode", "{}")).toEqual([]);
});
