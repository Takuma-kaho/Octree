import { randomUUID } from "node:crypto";
import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
  ToolCallUpdate
} from "@agentclientprotocol/sdk/unstable";
import type { RequestAnswer, RequestKind } from "@shared/codes";
import type { EngineEvent, SessionStart } from "./types";
import { browserAction, fields, type TurnEvents } from "./events";

type Scope =
  | { type: "browser"; server: string; host: string | null }
  | { type: "edit" }
  | { type: "mcp"; server: string; tool: string }
  | { type: "command"; line: string; prefix?: string };
const compound = /[;&|\x60\r\n<>]|\$\(/;
function starts(line: string, prefix: string) {
  return (
    !compound.test(line) &&
    (line === prefix || (line.startsWith(prefix) && /[ \t]/.test(line.charAt(prefix.length))))
  );
}
function commandScope(line: string, name: string): Scope {
  const prefix =
    /commands that start with `([^`]+)`$/.exec(name)?.[1] ??
    /^(?:Yes, and don't ask again for )?(.+) commands$/.exec(name)?.[1];
  return { type: "command", line, prefix: prefix && starts(line, prefix) ? prefix : undefined };
}
function matches(saved: Scope, next: Scope) {
  if (saved.type === "browser")
    return (
      next.type === "browser" && saved.server === next.server && (!next.host || saved.host === next.host)
    );
  if (saved.type === "edit") return next.type === "edit";
  if (saved.type === "mcp")
    return next.type === "mcp" && saved.server === next.server && saved.tool === next.tool;
  return (
    next.type === "command" &&
    (saved.line === next.line || (!!saved.prefix && starts(next.line, saved.prefix)))
  );
}

// 題や道具に渡す引数で、別のサーバーを名乗れないようにする
function mcp(engine: SessionStart["engine"], call: ToolCallUpdate) {
  const input = fields(call.rawInput);
  if (engine !== "codex") {
    const name = call.name ?? fields(call._meta?.claudeCode).toolName;
    const match = typeof name === "string" && /^mcp__(.+)__(.+)$/.exec(name);
    if (match && match[1] && match[2]) return { server: match[1], tool: match[2] };
  } else if (call.kind === "execute" && !input.command) {
    if (typeof input.server === "string" && typeof input.tool === "string")
      return { server: input.server, tool: input.tool };
    if (typeof input.serverName === "string" && "schema" in input)
      return { server: input.serverName, tool: "" };
  }
  return null;
}
export const withdrawn: RequestPermissionResponse = { outcome: { outcome: "cancelled" } };
export class Permissions {
  private grants: Scope[] = [];
  private pending = new Map<string, (answer?: RequestAnswer) => void>();
  private start: SessionStart;
  private emit: (event: EngineEvent) => void;
  constructor(start: SessionStart, emit: (event: EngineEvent) => void) {
    this.start = start;
    this.emit = emit;
  }
  answer(id: string, answer: RequestAnswer) {
    this.pending.get(id)?.(answer);
  }
  withdraw() {
    for (const finish of this.pending.values()) finish();
  }
  request(
    { options, toolCall: call }: RequestPermissionRequest,
    signal: AbortSignal,
    turn: TurnEvents
  ): RequestPermissionResponse | Promise<RequestPermissionResponse> {
    const once = options.find((o) => o.kind === "allow_once");
    const always = options.find((o) => o.kind === "allow_always");
    const deny = options.find((o) => o.kind === "reject_once");
    function select(option: typeof once): RequestPermissionResponse {
      return option ? { outcome: { outcome: "selected", optionId: option.optionId } } : withdrawn;
    }
    if (signal.aborted) return withdrawn;
    if (this.start.purpose === "ask") return select(deny);
    const tool = turn.snapshot(call);
    const source = turn.source(call);
    const remote =
      mcp(this.start.engine, call) ??
      (source && call.rawInput == null ? mcp(this.start.engine, source) : null);
    if (remote?.server === "octree" && this.start.mcp.some((s) => s.name === "octree")) return select(once);
    const input = fields(call.rawInput ?? source?.rawInput);
    let scope: Scope | undefined;
    let kind: RequestKind = "tool";
    if (remote) {
      const args = this.start.engine === "codex" ? fields(input.arguments) : input;
      const browser = remote.tool && browserAction(remote.server, remote.tool, args);
      if (browser) {
        tool.browser = browser;
        // 開く先を判別できないときは、前に許可したサイトとみなさない。
        if (browser.host || (browser.action !== "open" && !("url" in args)))
          scope = { type: "browser", server: remote.server, host: browser.host };
      } else if (remote.tool) scope = { type: "mcp", ...remote };
    } else if (tool.kind === "edit") {
      kind = "file_change";
      scope = { type: "edit" };
      // OpenCode は、許してある変更も聞いてくる（opencode.ts）
      if (this.start.engine === "opencode" && this.start.permission !== "ask") return select(once);
    } else if (tool.kind === "fetch" || input.url) {
      kind = "network";
    } else if (tool.kind === "execute" && tool.command) {
      kind = "command";
      if (!input.additionalPermissions)
        scope = commandScope(
          tool.command.line,
          options.find((o) => o.kind === "allow_always" && /commands/.test(o.name))?.name ?? ""
        );
    } else if (call.name === "AskUserQuestion") kind = "question";
    if (scope && once && this.grants.some((saved) => matches(saved, scope))) return select(once);
    const answers: RequestAnswer[] = [];
    if (once) answers.push("allow_once");
    if (once && always && scope) answers.push("allow_session");
    if (deny) answers.push("deny");
    if (!answers.length) return withdrawn;
    const id = randomUUID();
    return new Promise((resolve) => {
      const abort = () => finish();
      const finish = (answer?: RequestAnswer) => {
        if (!this.pending.delete(id)) return;
        signal.removeEventListener("abort", abort);
        if (!answer) {
          resolve(withdrawn);
          this.emit({ type: "permission_withdrawn", permission_id: id });
          return;
        }
        if (!answers.includes(answer)) {
          resolve(withdrawn);
          return;
        }
        // エンジンの恒久設定には残さない（段階2の計画 2章）
        if (answer === "allow_session" && scope) this.grants.push(scope);
        resolve(select(answer === "deny" ? deny : once));
      };
      this.pending.set(id, finish);
      signal.addEventListener("abort", abort, { once: true });
      this.emit({
        type: "permission",
        permission_id: id,
        kind,
        // エンジンが書いた説明があれば、何をするかが読んで分かる
        title: tool.browser
          ? "Browser"
          : kind === "command" && typeof input.description === "string"
            ? input.description
            : tool.title,
        detail: tool.browser
          ? null
          : (tool.command?.line ??
            (typeof input.description === "string" ? input.description : tool.paths.join("\n") || null)),
        tool,
        options: answers
      });
    });
  }
}
