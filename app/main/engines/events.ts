import { randomUUID } from "node:crypto";
import type { SessionUpdate, ToolCallUpdate } from "@agentclientprotocol/sdk/unstable";
import type { BrowserAction, EngineEvent, ToolCall } from "./types";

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
export const screenshotLimit = 5 * 1024 * 1024;
export const encodedLimit = 4 * Math.ceil(screenshotLimit / 3);
export function browserAction(
  server: string,
  tool: string,
  args: Record<string, unknown>
): BrowserAction | undefined {
  if (
    !/^(claude-in-chrome|playwright|browser|chrome-devtools|chrome|puppeteer)$/i.test(server) &&
    !tool.startsWith("browser_")
  )
    return;
  const name = tool.replace(/^browser_/, "");
  const action = name === "computer" && typeof args.action === "string" ? args.action : name;
  const url = typeof args.url === "string" ? URL.parse(args.url) : null;
  const host = url && /^https?:$/.test(url.protocol) ? url.host : null;
  if (/^(navigate|navigate_page|goto|open|new_page|open_url)$/.test(action)) return { action: "open", host };
  if (/(^|_)(click|press|select|key)(_|$)/.test(action)) return { action: "click", host };
  if (/(^|_)(type|fill|form_input|input_text)(_|$)/.test(action)) return { action: "type", host };
  if (/(^|_)(screenshot|snapshot|read_page|get_page_text|find)(_|$)/.test(action))
    return { action: "look", host };
  return { action: "use", host };
}
function screenshot(update: ToolCallUpdate) {
  const output = update.rawOutput;
  const result = Array.isArray(output) ? output : fields(fields(output).result).content;
  const images: unknown[] = (update.content ?? []).flatMap((c) => (c.type === "content" ? [c.content] : []));
  if (Array.isArray(result)) images.push(...(result as unknown[]));
  for (const value of images.reverse()) {
    const image = fields(value);
    if (image.type !== "image") continue;
    const source = fields(image.source);
    const data = image.data ?? (source.type === "base64" ? source.data : null);
    if (typeof data === "string" && data.length <= encodedLimit) return data;
  }
  return undefined;
}
export function toolSnapshot(update: ToolCallUpdate, previous?: ToolCall): ToolCall {
  const input = fields(update.rawInput);
  const output = fields(update.rawOutput);
  const kind = update.kind ?? previous?.kind;
  const status = update.status ?? previous?.status;
  const name = update.name ?? fields(update._meta?.claudeCode).toolName;
  const mcp = typeof name === "string" && /^mcp__(.+)__(.+)$/.exec(name);
  const browser =
    (mcp
      ? browserAction(mcp[1]!, mcp[2]!, input)
      : typeof input.server === "string" && typeof input.tool === "string" && !input.command
        ? browserAction(input.server, input.tool, fields(input.arguments))
        : typeof name === "string" && name.startsWith("browser_")
          ? browserAction("", name, input)
          : undefined) ?? previous?.browser;
  if (browser)
    return {
      id: update.toolCallId,
      kind: "other",
      title: "Browser",
      browser,
      screenshot: screenshot(update),
      status: status === "completed" || status === "failed" ? status : "running",
      paths: [],
      diffs: [],
      command: null
    };
  const content = update.content ?? [];
  const diffs = content.flatMap((c) =>
    c.type === "diff" ? [{ path: c.path, old_text: c.oldText ?? null, new_text: c.newText }] : []
  );
  const paths = new Set(previous?.paths);
  for (const location of update.locations ?? []) paths.add(location.path);
  for (const diff of diffs) paths.add(diff.path);
  if (typeof input.file_path === "string") paths.add(input.file_path);
  const line = typeof input.command === "string" ? unwrap(input.command) : previous?.command?.line;
  const exit =
    output.exit_code ??
    output.exitCode ??
    fields(output.metadata).exit ??
    fields(update._meta?.terminal_exit).exit_code;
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
  private whole = new Map<string, ToolCall["diffs"]>();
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
    const source = this.source(call);
    if (!source || !this.tools.get(call.toolCallId)?.browser)
      return toolSnapshot(call, this.tools.get(call.toolCallId));
    return toolSnapshot(
      {
        ...call,
        name: call.name ?? source.name,
        _meta: call._meta ?? source._meta,
        rawInput: call.rawInput ?? source.rawInput
      },
      this.tools.get(call.toolCallId)
    );
  }
  // 書く前の確認に付いた、ファイル全体の違い。書き終えたら、これを結果にする
  keep(call: ToolCallUpdate) {
    const { diffs } = toolSnapshot(call);
    if (diffs.length) this.whole.set(call.toolCallId, diffs);
  }
  update(u: SessionUpdate, nested = false): EngineEvent | null {
    if (u.sessionUpdate === "agent_message_chunk" && u.content.type === "text") {
      this.message = u.messageId ?? this.message ?? randomUUID();
      return { type: "text", message_id: this.message, text: u.content.text };
    }
    if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
      if (u.toolCallId.startsWith("mcp_startup.")) return null;
      if (!nested) this.message = null;
      const tool = this.snapshot(u);
      // 画像は通知だけに載せ、次の更新や確認のために抱え込まない。
      this.tools.set(tool.id, tool.screenshot ? { ...tool, screenshot: undefined } : tool);
      if (u.rawInput != null || !this.sources.has(tool.id))
        this.sources.set(tool.id, {
          toolCallId: tool.id,
          name: u.name ?? this.source(u)?.name,
          kind: u.kind ?? this.source(u)?.kind,
          rawInput: u.rawInput,
          _meta: u._meta ?? this.source(u)?._meta
        });
      if (this.quiet(tool.id)) return null;
      const whole = tool.status === "completed" && this.whole.get(tool.id);
      return { type: "tool", tool: whole ? { ...tool, diffs: whole } : tool };
    }
    if (u.sessionUpdate === "compaction_update") {
      this.message = null;
      const { compactionId: id, status } = u;
      return {
        type: "compaction",
        id,
        status: status === "completed" || status === "failed" || status === "cancelled" ? status : "running"
      };
    }
    if (u.sessionUpdate === "plan")
      return {
        type: "plan",
        steps: u.entries.map((e) => ({ text: e.content, done: e.status === "completed" }))
      };
    return null;
  }
}
