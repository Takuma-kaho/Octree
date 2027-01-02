import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ToolCallUpdate } from "@agentclientprotocol/sdk/unstable";

// 親の突然の終了を別プロセスで再現する
if (process.argv[2] === "parent") {
  const path = "../process.ts";
  const { launch } = (await import(path)) as typeof import("../process");
  const child = launch(
    {
      env: { PATH: process.env.PATH },
      adapter: fileURLToPath(import.meta.url),
      executable: process.execPath
    },
    process.cwd()
  );
  const writer = child.stream.writable.getWriter();
  await writer.write({ jsonrpc: "2.0", method: "start_child", params: {} });
  await child.exited;
  process.exit(0);
}
function startChild() {
  const child = spawn("/bin/sleep", ["60"], { stdio: "ignore" });
  writeFileSync("pid", String(child.pid));
}
type Packet = {
  id: number;
  method: string;
  params: {
    _meta?: object;
    clientCapabilities?: { subagents?: object; session?: { notices?: object; compaction?: object } };
    systemPrompt?: { content: { text: string }[] };
    mcpServers?: { headers?: { value: string }[] }[];
    sessionId: string;
    configId: string;
    value: string;
    prompt: { text: string }[];
  };
  result?: { outcome: { optionId: string } };
};
const send = (data: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...data }) + "\n");
const reply = (id: number, result: object) => send({ id, result });
let sessionId = "session";
const fork = !existsSync("no-fork");
function update(update: object, from = sessionId) {
  send({ method: "session/update", params: { sessionId: from, update } });
}
function text(text: string) {
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
}
const configOptions = Object.entries({
  mode: ["agent", "read-only", "default", "acceptEdits", "build"],
  model: ["small", "large"],
  reasoning_effort: ["low", "high"],
  "fast-mode": ["off", "fast"]
}).map(([id, values]) => ({
  id,
  name: id,
  type: "select",
  currentValue: values[0],
  options: values.map((value) => ({ name: value, value }))
}));
const selected: Record<string, string> = {};
let meta: object = {};
let notices = false;
let subagents = false;
let compaction = false;
let key = "";
let active = 0;
let action = "";
let sequence = 0;
function ask(toolCall: ToolCallUpdate, from = sessionId) {
  send({
    id: ++sequence,
    method: "session/request_permission",
    params: {
      sessionId: from,
      toolCall,
      options: [
        { kind: "allow_once", optionId: "once", name: "Yes" },
        {
          kind: "allow_always",
          optionId: "forever",
          name: "Yes, and don't ask again for commands that start with `git status`"
        },
        { kind: "reject_once", optionId: "deny", name: "No" }
      ]
    }
  });
}
function end(stopReason = "end_turn") {
  reply(active, { stopReason });
}
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line) as Packet;
  if (result) {
    text(result.outcome.optionId ?? "withdrawn");
    if (action === "children") {
      if (id === 1) ask({ toolCallId: "edit" }, "child");
      else if (id === 2) ask({ toolCallId: "edit" }, "grandchild");
      else
        update({
          sessionUpdate: "subagent_update",
          sessionId: "child",
          state: { state: "idle", stopReason: "end_turn" }
        });
      continue;
    }
    end();
    continue;
  }
  switch (method) {
    case "start_child":
      startChild();
      break;
    case "initialize":
      notices = !!params.clientCapabilities?.session?.notices;
      subagents = !!params.clientCapabilities?.subagents;
      compaction = !!params.clientCapabilities?.session?.compaction;
      reply(id, {
        protocolVersion: 1,
        agentCapabilities: {
          sessionCapabilities: { resume: {}, systemPrompt: {}, ...(fork ? { fork: {} } : {}) }
        }
      });
      break;
    case "auth/status":
      reply(id, { state: "authenticated", accounts: [{ label: "ChatGPT Plus", email: "a@example.test" }] });
      break;
    case "quota/status":
      if (action === "quota") {
        reply(id, {
          pools: [
            {
              poolId: "main",
              meters: [{ meterId: "5h", usedPercent: 100, resetsAt: "2030-01-01T00:00:00Z" }]
            }
          ]
        });
        break;
      }
      reply(id, { pools: [{ poolId: "p", meters: [{ meterId: "daily", usedPercent: 45 }] }] });
      break;
    case "session/fork":
    case "session/new":
      if (method === "session/fork") {
        if (!fork) process.exit(1);
        if (params.sessionId !== "main" && params.sessionId !== "session") {
          send({ id, error: { code: -32002, message: "missing" } });
          break;
        }
        sessionId = "forked";
      }
      meta = params._meta ?? {};
      key = params.mcpServers?.[0]?.headers?.[0]?.value ?? "";
      if (params.systemPrompt?.content[0]?.text === "fail") {
        send({ id, error: { code: -32603, message: key } });
        break;
      }
      reply(id, { sessionId, configOptions });
      break;
    case "session/resume":
      if (params.sessionId === "session" || params.sessionId === "forked") {
        sessionId = params.sessionId;
        meta = params._meta ?? {};
        reply(id, { configOptions });
      } else send({ id, error: { code: -32002, message: "missing" } });
      break;
    case "session/set_config_option":
      if (params.configId === "mode" && existsSync("locked-mode")) {
        send({ id, error: { code: -32603, message: "locked" } });
        break;
      }
      selected[params.configId] = params.value;
      // 本物と同じく、速さは選べるモデルのときだけ返す
      reply(id, {
        configOptions: configOptions.filter((o) => o.id !== "fast-mode" || selected.model !== "small")
      });
      break;
    case "session/cancel":
      if (action !== "hang") end("cancelled");
      break;
    case "session/prompt": {
      active = id;
      action = params.prompt.at(-1)?.text ?? "";
      if (action === "quota" || action === "claude-quota") {
        if (action === "claude-quota")
          update({
            sessionUpdate: "usage_update",
            used: 1,
            size: 100,
            _meta: { "_claude/rateLimit": { status: "rejected", resetsAt: 1893456000 } }
          });
        send({ id, error: { code: -32003, message: "limit" } });
        break;
      }
      if (action === "children" && subagents) {
        const child = (state: string) =>
          update({ sessionUpdate: "subagent_update", sessionId: "child", state: { state } });
        update({ sessionUpdate: "subagent_update", sessionId: "child", title: "Read" });
        child("running");
        update({ sessionUpdate: "subagent_update", sessionId: "second", state: { state: "running" } });
        child("idle");
        child("running");
        update({
          sessionUpdate: "tool_call",
          toolCallId: "w",
          title: "Wait for agent activity",
          rawInput: { receiverThreadIds: [] }
        });
        update({ sessionUpdate: "tool_call_update", toolCallId: "w", status: "completed" });
        end();
        update({
          sessionUpdate: "subagent_update",
          sessionId: "second",
          state: { state: "idle", stopReason: "error" }
        });
        update({ sessionUpdate: "subagent_update", sessionId: "grandchild", title: "hidden" }, "child");
        for (const from of ["unknown", "grandchild", "child"]) {
          update(
            {
              sessionUpdate: "tool_call",
              toolCallId: "edit",
              title: from,
              kind: "edit",
              locations: [{ path: from }]
            },
            from
          );
          for (const text of [from, key.slice(0, -4), key.slice(-4)])
            update(
              { sessionUpdate: "agent_message_chunk", messageId: "m", content: { type: "text", text } },
              from
            );
        }
        ask({ toolCallId: "edit" }, "unknown");
        break;
      }
      // 子の知らせのうしろに続くもの：終わったあとの付け足し、次の頼みで名乗らずに動く、様子が分からなくなる
      if (action.startsWith("child:") && subagents) {
        const child = (fields: object) =>
          update({ sessionUpdate: "subagent_update", sessionId: "late", ...fields });
        const say = (text: string) =>
          update(
            { sessionUpdate: "agent_message_chunk", messageId: "m", content: { type: "text", text } },
            "late"
          );
        if (action === "child:1") {
          child({ title: "Read" });
          child({ state: { state: "running" } });
          say("val=" + key.slice(0, -4));
          child({ title: "Read more", state: { state: "requires_action" } });
          say(key.slice(-4) + "!");
          end();
          child({ state: { state: "idle", stopReason: "end_turn" } });
        }
        child({ capabilities: { cancel: null } });
        if (action === "child:3") {
          child({ state: { state: "running" } });
          child({ state: { state: "unknown" } });
        }
        if (action !== "child:1") end();
        break;
      }
      if (action === "agents" && !subagents) {
        const agent = (toolCallId: string, changes: object = {}, toolResponse?: object) =>
          update({
            sessionUpdate: "tool_call_update",
            toolCallId,
            _meta: { claudeCode: { toolName: "Agent", toolResponse } },
            ...changes
          });
        for (const id of ["a", "b", "c"])
          agent(id, { sessionUpdate: "tool_call", title: "Task", status: "pending", rawInput: {} });
        agent("a", { rawInput: { description: "Count lines" } });
        agent("b", {}, { isAsync: true });
        agent("b", { status: "completed", rawOutput: "internal metadata" });
        update({
          sessionUpdate: "tool_call",
          toolCallId: "read",
          title: "Read",
          kind: "read",
          _meta: { claudeCode: { parentToolUseId: "b" } }
        });
        update({ sessionUpdate: "tool_call_update", toolCallId: "read", status: "completed" });
        // 手分けした先の文。知らない先のものは、親の答えにも混ぜない
        for (const parentToolUseId of ["b", "unknown"])
          update({
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Three lines" },
            _meta: { claudeCode: { parentToolUseId } }
          });
        agent("a", {}, { content: [{ type: "text", text: "Two lines" }] });
        agent("a", { status: "completed", rawOutput: "unwanted" });
        agent("c", {
          status: "completed",
          rawOutput: [
            {
              type: "text",
              text: "<tools-used-before-summary>Read</tools-used-before-summary>\n[Subagent hand-back] The report follows:\n  Done\nagentId: 123\n<usage>10</usage>"
            }
          ]
        });
        // 終わったあとに届く名前と、2度目の終わり
        agent("c", { rawInput: { description: "Late name" } });
        agent("c", { status: "completed" });
        end();
        break;
      }
      if (action === "subagents") {
        text(String(subagents));
        end();
        break;
      }
      if (action === "notice") {
        if (notices)
          update({ sessionUpdate: "notice", title: "Could not start Remote Control", severity: "warning" });
        else text("unwanted");
        text("> **Could not start Remote Control:** quoted by user");
        end();
        break;
      }
      if (action === "compact" || action.startsWith("compact:")) {
        const step = (status: string) =>
          compaction
            ? update({ sessionUpdate: "compaction_update", compactionId: "c1", status })
            : update({ sessionUpdate: "tool_call", toolCallId: "c1", title: "Compact conversation", status });
        step("in_progress");
        update({
          sessionUpdate: "compaction_summary_chunk",
          compactionId: "c1",
          content: { type: "text", text: "private summary" }
        });
        const status = action.split(":")[1] ?? "completed";
        if (status === "wait") break;
        if (status !== "unfinished") step(status);
        if (action === "compact:completed") step(status);
        text("after");
        end();
        break;
      }
      if (action.startsWith("Continue the previous answer")) {
        text(" continued");
        end();
        break;
      }
      if (action === "silent") {
        end();
        break;
      }
      if (action === "crash") {
        startChild();
        process.exit(1);
      }
      if (action === "hang" || action === "wait") {
        text(action);
        break;
      }
      // 答え終えたが、後片づけが終わらず、終わりを知らせてこない
      if (action === "linger") {
        text("answered");
        send({
          method: "_claude/sdkMessage",
          params: {
            sessionId,
            message: {
              type: "stream_event",
              event: { type: "message_delta", delta: { stop_reason: "end_turn" } }
            }
          }
        });
        break;
      }
      if (action === "meta") {
        text(JSON.stringify(meta));
        end();
        break;
      }
      if (action.startsWith("browser:")) {
        const [, server, tool, url] = action.split(":");
        ask({
          toolCallId: "browser",
          kind: "execute",
          rawInput: { server, tool, arguments: url ? { url: "https://" + url } : {} }
        });
        break;
      }
      if (action === "stream") {
        text(JSON.stringify(selected));
        update({
          sessionUpdate: "plan",
          entries: [{ content: "step", priority: "high", status: "completed" }]
        });
        update({
          sessionUpdate: "tool_call",
          toolCallId: "1",
          kind: "execute",
          title: "test",
          rawInput: { command: "echo ok" }
        });
        update({
          sessionUpdate: "tool_call_update",
          toolCallId: "1",
          status: "completed",
          rawOutput: { exit_code: 0 },
          content: [{ type: "content", content: { type: "text", text: "ok" } }]
        });
        update({
          sessionUpdate: "tool_call",
          toolCallId: "2",
          kind: "edit",
          title: "edit",
          content: [{ type: "diff", path: "file", newText: "new" }]
        });
        end();
        break;
      }
      if (action === "echo-key") {
        text(key.slice(0, -4));
        text(key.slice(-4));
        end();
        break;
      }
      if (action.startsWith("edit:"))
        ask({ toolCallId: "e", kind: "edit", title: action, rawInput: { file_path: action.slice(5) } });
      else if (action.startsWith("mcp__"))
        ask({
          toolCallId: "m",
          kind: "other",
          name: action,
          title: "octree",
          rawInput: { server: "octree", tool: "ping" }
        });
      else if (action.startsWith("mcp:"))
        ask({
          toolCallId: "m",
          kind: "execute",
          title: "octree",
          rawInput: { server: action.slice(4), tool: "ping" }
        });
      else ask({ toolCallId: "c", kind: "execute", title: "command", rawInput: { command: action } });
      if (action === "withdraw") send({ method: "$/cancel_request", params: { requestId: sequence } });
      break;
    }
    default:
      send({ id, error: { code: -32601, message: "unsupported" } });
  }
}
