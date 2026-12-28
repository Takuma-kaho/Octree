// Grok（grok）だけの違い。自分で ACP を話すが、道具の形・許可・使用量の聞き方がほかと違う
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type {
  ClientContext,
  RequestPermissionRequest,
  SessionUpdate,
  ToolCallUpdate
} from "@agentclientprotocol/sdk/unstable";
import type { Dialect } from "./dialect";
import { fields } from "./events";
import { command, type Installation } from "./process";
import { eachEfforts, initialize, option, values } from "./session";
import type { EngineProbe, SessionStart } from "./types";

type Meter = EngineProbe["usage"][number];

// 許可は、起動のときに渡す。本人が Grok の設定で「すべて許可」にしていても、ここで選んだほうになる
export function grokArgs(start?: SessionStart) {
  const mode =
    start?.purpose === "work"
      ? { ask: "default", edits: "acceptEdits", auto: "auto", full: "bypassPermissions" }[start.permission]
      : "default";
  return ["--permission-mode", mode, "agent", "stdio"];
}

type Edit = { old_string: string; new_string: string; new_line: number; line_prefix: string };
// 届くのは変えたところだけ。書き終えたファイルから、変える前の全体を組み立て直す
function whole(path: string, details: unknown) {
  if (!Array.isArray(details)) return null;
  try {
    if (statSync(path).size > 2_000_000) return null;
    const after = readFileSync(path, "utf8");
    let before = after;
    for (const edit of (details as Edit[]).toReversed()) {
      let at = 0;
      for (let line = 1; line < edit.new_line; line++) {
        at = before.indexOf("\n", at) + 1;
        if (!at) return null;
      }
      at += edit.line_prefix.length;
      // もう別の変更が重なっていたら、組み立てない
      if (!before.startsWith(edit.new_string, at)) return null;
      before = before.slice(0, at) + edit.old_string + before.slice(at + edit.new_string.length);
    }
    return { before, after };
  } catch {
    return null;
  }
}
// 作業リストは計画として別に届く。道具を探す道具と、自分で聞く質問（答えられない）も、作業の記録に出さない
const HIDDEN = new Set(["todo_write", "search_tool", "ask_user_question"]);

export class GrokTools {
  // 書く前に届いた違い。確認には付いてこないので、覚えておいて添える
  private drafts = new Map<string, NonNullable<ToolCallUpdate["content"]>>();
  // 一言添えないと、断ったところで作業ごと止まる
  readonly denied = {
    followup_message:
      "The user declined this action. Do not try it again. Continue without it, or say what you could not do."
  };
  private real: string;
  constructor(private cwd: string) {
    this.real = realpathSync(cwd);
  }
  // 同じファイルが、作業するフォルダからの場所と、本当の場所の両方で届く
  private path(path: string) {
    const full = resolve(this.cwd, path);
    return full.startsWith(this.real + sep) ? join(this.cwd, full.slice(this.real.length)) : full;
  }
  private shape<T extends ToolCallUpdate>(call: T): T {
    const input = fields(call.rawInput);
    const name = fields(fields(call._meta)["x.ai/tool"]).name;
    if (typeof name === "string" && HIDDEN.has(name)) return { ...call, name: "ToolSearch" };
    // MCP の道具の名前は「サーバー名__道具」
    const [server, tool] =
      (name === "use_tool" || input.variant === "MCPTool") && typeof input.tool_name === "string"
        ? input.tool_name.split("__")
        : [];
    if (server && tool)
      return {
        ...call,
        kind: "other",
        name: `mcp__${server}__${tool}`,
        title: `${server}: ${tool}`,
        rawInput: input.tool_input ?? {}
      };
    return {
      ...call,
      ...(typeof input.file_path === "string"
        ? { rawInput: { ...input, file_path: this.path(input.file_path) } }
        : {}),
      ...(call.locations
        ? { locations: call.locations.map((l) => ({ ...l, path: this.path(l.path) })) }
        : {}),
      ...(call.content
        ? {
            content: call.content.map((c) => (c.type === "diff" ? { ...c, path: this.path(c.path) } : c))
          }
        : {})
    };
  }
  update(update: SessionUpdate): SessionUpdate | null {
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return update;
    // 種類が決まる前の知らせは飛ばす。同じ道具の知らせが、すぐ続けて届く
    if (update.sessionUpdate === "tool_call" && !update.kind) return null;
    const call = this.shape(update);
    const diffs = (call.content ?? []).filter((c) => c.type === "diff");
    if (call.status === "failed")
      return { ...call, content: (call.content ?? []).filter((c) => c.type !== "diff") };
    if (call.status !== "completed") {
      if (diffs.length) this.drafts.set(call.toolCallId, diffs);
      // 動いているあいだの終わりの番号は、まだ仮のもの
      return { ...call, content: [], rawOutput: undefined };
    }
    this.drafts.delete(call.toolCallId);
    const { absolute_path: path, edits } = fields(fields(call.rawOutput).EditsApplied);
    if (typeof path !== "string" || !diffs.length) return call;
    const file = whole(path, fields(edits).details);
    return {
      ...call,
      content: diffs.map((d) => ({
        ...d,
        path: this.path(path),
        ...(file ? { oldText: d.oldText == null ? null : file.before, newText: file.after } : {})
      }))
    };
  }
  permission({ options, toolCall, ...rest }: RequestPermissionRequest): RequestPermissionRequest {
    const call = this.shape(toolCall);
    return {
      ...rest,
      // 「bash commands」は、コマンドすべてのこと。bash で始まるものだけ、とは読ませない
      options: options.map((o) => (o.kind === "allow_always" ? { ...o, name: "Always" } : o)),
      toolCall: {
        ...call,
        // 消すのは毎回聞いてくる。「変更をこの作業のあいだ許可」に含めない
        kind: call.kind === "delete" ? "other" : call.kind,
        content: call.content ?? this.drafts.get(call.toolCallId)
      }
    };
  }
}

const WINDOWS: Record<string, string> = { weekly: "P7D", monthly: "P1M" };
// 契約の名前と使用量は、同じ返事に入っている。契約によっては、期間が空で、戻る日時だけが届く
export function readGrokUsage(answer: unknown): { plan: string | null; usage: Meter[] } {
  const { plan, period, usedPercent: percent, resetsAt, resetsAtMs } = fields(answer);
  // コマンドは日時の文、つないだままなら数で返る
  const resets = typeof resetsAt === "string" ? Date.parse(resetsAt) : Number(resetsAtMs || NaN);
  return {
    plan: typeof plan === "string" ? plan : null,
    usage:
      typeof percent === "number"
        ? [
            {
              window: WINDOWS[String(period)] ?? "Until it resets",
              // 残りがあるうちは、100% と見せない（使い切ったとみなして止めるため）
              percent: Math.min(100, Math.max(0, Math.floor(percent))),
              resets_at: Number.isFinite(resets) ? resets : null
            }
          ]
        : []
  };
}
// 止まったあとは、つなぎ直さずにコマンドで聞く
async function usage(installation: Installation) {
  const output = await command(installation, ["usage", "--json"]);
  try {
    return readGrokUsage(JSON.parse(output)).usage;
  } catch {
    return [];
  }
}

async function inspect(
  agent: ClientContext,
  installation: Installation,
  cwd: string,
  probe: EngineProbe,
  opened: (sessionId: string) => void
) {
  await initialize(agent);
  const session = await agent.request("session/new", { cwd, mcpServers: [] });
  opened(session.sessionId);
  probe.models = values(option(session.configOptions ?? [], "model")).map((o) => ({
    name: o.value,
    label: o.name,
    fast: false
  }));
  await eachEfforts(agent, session, probe);
  const [account, answer] = await Promise.all([
    command(installation, ["whoami", "--format", "json"]),
    // コマンドだと5秒ほどかかる
    agent.request("_x.ai/account/usage", { sessionId: session.sessionId }).catch(() => null)
  ]);
  const email = /"email":\s*"([^"\s]+@[^"\s]+)"/.exec(account)?.[1];
  probe.account = email ?? null;
  const read = readGrokUsage(answer);
  probe.plan = read.plan;
  probe.usage = read.usage;
  probe.state = "available";
}
// 調べる・仕分けるために始めた会話だけを、本人の履歴から消す
async function forget(installation: Installation, sessionId: string) {
  if (/^[\w-]+$/.test(sessionId)) await command(installation, ["sessions", "delete", sessionId]);
}

export const grok: Dialect = {
  args: grokArgs,
  reader: (cwd) => new GrokTools(cwd),
  inspect,
  usage,
  forget
};
