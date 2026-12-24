import { randomUUID } from "node:crypto";
import type { SessionUpdate, ToolCallUpdate } from "@agentclientprotocol/sdk/unstable";
import type { EngineEvent, ToolCall } from "./types";

export function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
export function toolSnapshot(update: ToolCallUpdate, previous?: ToolCall): ToolCall {
  const input = fields(update.rawInput);
  const output = fields(update.rawOutput);
  const kind = update.kind ?? previous?.kind;
  const status = update.status ?? previous?.status;
  const content = update.content ?? [];
  const diffs = content.flatMap((c) =>
    c.type === "diff" ? [{ path: c.path, old_text: c.oldText ?? null, new_text: c.newText }] : []
  );
  const paths = new Set(previous?.paths);
  for (const location of update.locations ?? []) paths.add(location.path);
  for (const diff of diffs) paths.add(diff.path);
  if (typeof input.file_path === "string") paths.add(input.file_path);
  const line = typeof input.command === "string" ? input.command : previous?.command?.line;
  const exit = output.exit_code ?? output.exitCode ?? fields(update._meta?.terminal_exit).exit_code;
  const text = content
    .flatMap((c) => (c.type === "content" && c.content.type === "text" ? [c.content.text] : []))
    .join("\n");
  const result = [output.stdout, output.stderr].filter((s) => typeof s === "string").join("");
  return {
    id: update.toolCallId,
    title: update.title ?? previous?.title ?? update.name ?? "",
    kind:
      kind === "delete" || kind === "move"
        ? "edit"
        : kind === "read" || kind === "edit" || kind === "search" || kind === "execute" || kind === "fetch"
          ? kind
          : "other",
    status: status === "completed" || status === "failed" ? status : "running",
    paths: [...paths],
    diffs: diffs.length ? diffs : (previous?.diffs ?? []),
    command: line
      ? {
          line,
          output: result || text || previous?.command?.output || "",
          exit_code: typeof exit === "number" ? exit : (previous?.command?.exit_code ?? null)
        }
      : null
  };
}

export class TurnEvents {
  private message: string | null = null;
  private tools = new Map<string, ToolCall>();
  private sources = new Map<string, ToolCallUpdate>();
  source(call: ToolCallUpdate) {
    return this.sources.get(call.toolCallId);
  }
  snapshot(call: ToolCallUpdate) {
    return toolSnapshot(call, this.tools.get(call.toolCallId));
  }
  update(u: SessionUpdate): EngineEvent | null {
    if (u.sessionUpdate === "agent_message_chunk" && u.content.type === "text") {
      this.message = u.messageId ?? this.message ?? randomUUID();
      return { type: "text", message_id: this.message, text: u.content.text };
    }
    if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
      this.message = null;
      const tool = this.snapshot(u);
      this.tools.set(tool.id, tool);
      if (u.rawInput != null || !this.sources.has(tool.id)) this.sources.set(tool.id, u);
      return { type: "tool", tool };
    }
    if (u.sessionUpdate === "plan")
      return {
        type: "plan",
        steps: u.entries.map((e) => ({ text: e.content, done: e.status === "completed" }))
      };
    return null;
  }
}
