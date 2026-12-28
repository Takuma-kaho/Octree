import { expect, it } from "vitest";
import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";
import type { EngineInfo } from "@shared/model/world";
import { effortsOf, limitsOf, ranOut } from "@shared/engines";
import {
  antigravityArgs,
  antigravityTool,
  antigravityUpdate,
  readUsage
} from "../../app/main/engines/antigravity";
import { TurnEvents } from "../../app/main/engines/events";
import { discovered } from "../../app/main/engines/provider-cli";
import type { SessionStart } from "../../app/main/engines/types";

const start = { purpose: "work", permission: "full" } as SessionStart;
it("確認なしで動かすのは、作業で「すべて任せる」を選んだときだけ", () => {
  expect(antigravityArgs(start)).toEqual(["acp", "--dangerously-skip-permissions"]);
  for (const permission of ["ask", "edits", "auto"] as const)
    expect(antigravityArgs({ ...start, permission })).toEqual(["acp"]);
  expect(antigravityArgs({ ...start, purpose: "ask" })).toEqual(["acp"]);
  expect(antigravityArgs()).toEqual(["acp"]);
});
it("コマンドは、出力の前の説明を除いて、ほかのエンジンと同じ形にする", () => {
  const tool = (output: string, exit_code: number) =>
    new TurnEvents().snapshot(
      antigravityTool({
        toolCallId: "1",
        name: "run_command",
        kind: "execute",
        status: "completed",
        title: "x",
        rawInput: { CommandLine: "ls", toolSummary: "List files" },
        rawOutput: { output, exit_code },
        content: [{ type: "content", content: { type: "text", text: output } }]
      })
    ).command;
  expect(tool("Command exited with code 0.\n\nCommand output:\nok\r\na.txt\r\n", 0)).toEqual({
    line: "ls",
    output: "ok\na.txt\n",
    exit_code: 0
  });
  expect(tool("Command exited with code 1.\n\nNo output from the command.", 1)).toMatchObject({
    output: "",
    exit_code: 1
  });
});
it("MCP の道具をサーバーの名前で見分け、Octree の道具は作業の記録に出さない", () => {
  const call = (server: string) =>
    antigravityUpdate({
      sessionUpdate: "tool_call",
      toolCallId: server,
      name: "call_mcp_tool",
      kind: "execute",
      title: "MCP Tool ping",
      status: "in_progress",
      rawInput: { ServerName: server, ToolName: "ping", Arguments: { a: 1 } }
    });
  expect(call("figma")).toMatchObject({ name: "mcp__figma__ping", kind: "other", rawInput: { a: 1 } });
  const turn = new TurnEvents();
  expect(turn.update(call("octree"))).toBeNull();
  expect(turn.update(call("figma"))).toMatchObject({ type: "tool", tool: { title: "figma: ping" } });
});
it("作業リストは、計画として届ける", () => {
  const update = {
    sessionUpdate: "tool_call_update",
    toolCallId: "1",
    name: "update_steps",
    rawInput: {
      steps: [
        { status: "completed", title: "a" },
        { status: "in_progress", title: "b" }
      ]
    }
  } as SessionUpdate;
  expect(new TurnEvents().update(antigravityUpdate(update))).toEqual({
    type: "plan",
    steps: [
      { text: "a", done: true },
      { text: "b", done: false }
    ]
  });
});

const bucket = (id: string, window: string, remaining_fraction: number, reset_time?: string) => ({
  id,
  window,
  remaining_fraction,
  reset_time
});
const output = JSON.stringify({
  command: {
    data: {
      groups: [
        {
          buckets: [
            bucket("gemini-weekly", "weekly", 0.58, "2027-01-04T12:55:26Z"),
            bucket("gemini-5h", "5h", 0)
          ]
        },
        { buckets: [bucket("3p-weekly", "weekly", 1), bucket("3p-5h", "5h", 0.004)] }
      ]
    }
  }
});
const models = ["gemini-4-neon", "gemini-pro-orchestrator", "claude-opus-5-5"];
it("使用量は、Gemini とほかの会社のモデルで分けて読む", () => {
  const gemini = models.slice(0, 2),
    other = models.slice(2);
  expect(readUsage(output, models)).toEqual([
    { group: "Gemini", window: "PT5H", percent: 100, resets_at: null, models: gemini },
    {
      group: "Gemini",
      window: "P7D",
      percent: 42,
      resets_at: Date.parse("2027-01-04T12:55:26Z"),
      models: gemini
    },
    // 少しでも残っていれば、使い切りとはみなさない
    { group: "Claude, GPT", window: "PT5H", percent: 99, resets_at: null, models: other },
    { group: "Claude, GPT", window: "P7D", percent: 0, resets_at: null, models: other }
  ]);
  for (const broken of ["", "{}", "Error: sign in", '{"command":{"data":{"groups":[{}]}}}'])
    expect(readUsage(broken, models)).toEqual([]);
});
it("Gemini を使い切っても、同じエンジンの Claude は選べる。深さはモデルごと", () => {
  const engine = {
    usage: readUsage(output, models).map((u) => ({ ...u, resets: "" })),
    models: [{ name: "gemini-4-neon", efforts: ["low", "xhigh"] }, { name: "old" }],
    efforts: ["low", "high", "xhigh"]
  } as unknown as EngineInfo;
  expect(ranOut(engine, "gemini-4-neon", 1)).toBe(true);
  expect(ranOut(engine, "claude-opus-5-5", 1)).toBe(false);
  expect(limitsOf(engine)).toHaveLength(4);
  expect(effortsOf(engine, "gemini-4-neon")).toEqual(["low", "xhigh"]);
  expect(effortsOf(engine, "old")).toEqual(["low", "high", "xhigh"]);
});
it("Antigravity の設定から MCP サーバーを見つける", () => {
  expect(
    discovered(
      "antigravity",
      [
        "NAME     TYPE   STATUS    COMMAND/URL",
        "figma    stdio  enabled   npx -y @scope/server-figma",
        "remote   http   disabled  https://mcp.example.com/mcp",
        "octree   http   enabled   http://127.0.0.1:7425/mcp",
        "secret   http   enabled   https://mcp.example.com/mcp?key=1"
      ].join("\n")
    )
  ).toEqual([
    { name: "figma", address: "npx -y @scope/server-figma", local: true },
    { name: "remote", address: "https://mcp.example.com/mcp", local: false }
  ]);
});
