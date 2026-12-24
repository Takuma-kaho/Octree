import { randomUUID } from "node:crypto";
import type { SessionUpdate, ToolCallUpdate } from "@agentclientprotocol/sdk/unstable";
import type { EngineEvent, ToolCall } from "./types";

export function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
// Codex は、シェルで包んだ形（/bin/zsh -lc '…'）で渡してくる。見せるのも、同じ範囲かを比べるのも、中身のほう
export function unwrap(line: string) {
  let rest = /^\/bin\/(?:ba|z)?sh -l?c ([\s\S]+)$/.exec(line)?.[1],
    inner = "";
  while (rest) {
    const part = /^(?:'([^']*)'|"((?:[^"\\$`]|\\[\s\S])*)"|([\w./:=@%+,-]+))/.exec(rest);
    if (!part) return line;
    inner += part[1] ?? part[2]?.replace(/\\(["\\$`])/g, "$1") ?? part[3] ?? "";
    rest = rest.slice(part[0].length);
  }
  return inner || line;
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
  const line = typeof input.command === "string" ? unwrap(input.command) : previous?.command?.line;
  const exit = output.exit_code ?? output.exitCode ?? fields(update._meta?.terminal_exit).exit_code;
  // 動いているあいだの content は、出力ではなく道具の説明のことがある
  const text =
    status === "completed" || status === "failed"
      ? content
          .flatMap((c) => (c.type === "content" && c.content.type === "text" ? [c.content.text] : []))
          .join("\n")
          .replace(/^```\w*\n([\s\S]*?)\n?```$/, "$1")
      : "";
  const said = fields(fields(update._meta?.claudeCode).toolResponse);
  const result = [output.stdout ?? said.stdout, output.stderr ?? said.stderr]
    .filter((s) => typeof s === "string" && s)
    .join("\n");
  // 少しずつ届く出力は、つなげる
  const more = fields(update._meta?.terminal_output_delta).data;
  const so_far = (previous?.command?.output ?? "") + (typeof more === "string" ? more : "");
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
          output: result || (typeof update.rawOutput === "string" ? update.rawOutput : "") || text || so_far,
          exit_code: typeof exit === "number" ? exit : (previous?.command?.exit_code ?? null)
        }
      : null
  };
}

export class TurnEvents {
  private message: string | null = null;
  private tools = new Map<string, ToolCall>();
  private sources = new Map<string, ToolCallUpdate>();
  // 本プロダクトの道具（結果は案件に出る）と、道具を探す道具は、作業の記録に出さない
  private quiet(id: string) {
    const source = this.sources.get(id),
      name = source?.name ?? fields(source?._meta?.claudeCode).toolName,
      input = fields(source?.rawInput);
    return (
      name === "ToolSearch" ||
      (typeof name === "string" && name.startsWith("mcp__octree__")) ||
      (input.server === "octree" && typeof input.tool === "string")
    );
  }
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
      if (this.quiet(tool.id)) return null;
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
