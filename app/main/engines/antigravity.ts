// Antigravity（agy）だけの違い。自分で ACP を話すが、道具の形・許可・使用量の聞き方がほかと違う
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import type { ClientContext, SessionUpdate, ToolCallUpdate } from "@agentclientprotocol/sdk/unstable";
import { Effort } from "@shared/codes";
import { fields } from "./events";
import type { Installation } from "./process";
import { initialize, option, values } from "./session";
import type { EngineProbe, SessionStart } from "./types";

const execute = promisify(execFile);
type Meter = EngineProbe["usage"][number];

// 確認なしで動かすのは、起動のときにだけ選べる。ほかの3段階は、会話のモードで渡す（session.ts）
export function antigravityArgs(start?: SessionStart) {
  return start?.purpose === "work" && start.permission === "full" ? ["--dangerously-skip-permissions"] : [];
}
// 道具の形を、ほかのエンジンとそろえる。作業リストだけは、道具ではなく計画として届ける
export function antigravityTool<T extends ToolCallUpdate>(call: T): T {
  const input = fields(call.rawInput);
  if (call.name === "call_mcp_tool") {
    const { ServerName: server, ToolName: tool, Arguments: rawInput } = input;
    return typeof server === "string" && typeof tool === "string"
      ? { ...call, kind: "other", name: `mcp__${server}__${tool}`, title: `${server}: ${tool}`, rawInput }
      : call;
  }
  if (typeof input.CommandLine !== "string") return call;
  const output = fields(call.rawOutput);
  return {
    ...call,
    rawInput: { command: input.CommandLine, description: input.toolSummary },
    // 出力の前に、エージェント向けの説明が付く
    ...(typeof output.output === "string"
      ? {
          content: [],
          rawOutput: {
            exit_code: output.exit_code,
            stdout: output.output
              .replace(
                /^Command exited with code -?\d+\.\n\n(?:No output from the command\.|Command output:\n)/,
                ""
              )
              .replaceAll("\r\n", "\n")
          }
        }
      : {})
  };
}
export function antigravityUpdate(update: SessionUpdate): SessionUpdate {
  if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return update;
  const { steps } = fields(update.rawInput);
  if (update.name !== "update_steps" || !Array.isArray(steps)) return antigravityTool(update);
  return {
    sessionUpdate: "plan",
    entries: steps.map(fields).map((s) => ({
      content: typeof s.title === "string" ? s.title : "",
      priority: "medium",
      status: s.status === "completed" || s.status === "in_progress" ? s.status : "pending"
    }))
  };
}
// エンジンが自分で聞く質問も、許可と同じ形で届く。許可として見せず、断って ask_decision を使わせる
export const asksQuestion = (call: ToolCallUpdate) => call.toolCallId.startsWith("interaction_");

// 会話の外で聞くもの。取れなくても、エンジンは使える
async function ask({ env, executable, adapter }: Installation, args: string[]) {
  if (adapter) return "";
  const options = { cwd: tmpdir(), env, timeout: 15000, killSignal: "SIGKILL" } as const;
  return execute(executable, args, options).then(
    (r) => r.stdout,
    () => ""
  );
}
const WINDOWS: Record<string, string> = { "5h": "PT5H", weekly: "P7D" };
// Gemini と、ほかの会社のモデルで、枠が分かれている
export function readUsage(output: string, models: string[]): Meter[] {
  let data: unknown;
  try {
    data = fields(fields(JSON.parse(output)).command).data;
  } catch {
    return [];
  }
  const { groups } = fields(data);
  return (Array.isArray(groups) ? groups : []).map(fields).flatMap((group) =>
    (Array.isArray(group.buckets) ? group.buckets : [])
      .map(fields)
      // 短い枠から並べる
      .sort((x, y) => Number(y.window === "5h") - Number(x.window === "5h"))
      .flatMap((b): Meter[] => {
        const { id, remaining_fraction: left } = b;
        const window = WINDOWS[String(b.window)];
        if (typeof id !== "string" || typeof left !== "number" || !window) return [];
        const other = id.startsWith("3p-");
        const resets = typeof b.reset_time === "string" ? Date.parse(b.reset_time) : NaN;
        return [
          {
            window,
            group: other ? "Claude, GPT" : "Gemini",
            // 残りがあるうちは、100% と見せない（使い切ったとみなして止めるため）
            percent: Math.min(100, Math.max(0, Math.floor((1 - left) * 100 + 1e-6))),
            resets_at: Number.isFinite(resets) ? resets : null,
            models: models.filter((m) => /^(claude|gpt)-/.test(m) === other)
          }
        ];
      })
  );
}
// 止まったとき、選んでいたモデルの枠を使い切っていたか。戻る時刻を返す
export async function usedUp(installation: Installation, model: string) {
  const full = readUsage(await ask(installation, ["usage", "--json"]), [model]).filter(
    (m) => m.percent >= 100 && m.models?.includes(model)
  );
  return full.length ? { resets_at: Math.max(0, ...full.map((m) => m.resets_at ?? 0)) || null } : null;
}

export async function inspectAntigravity(
  agent: ClientContext,
  installation: Installation,
  cwd: string,
  probe: EngineProbe,
  opened: (sessionId: string) => void
) {
  await initialize(agent);
  const session = await agent.request("session/new", { cwd, mcpServers: [] });
  const { sessionId } = session;
  opened(sessionId);
  const { tier } = fields(fields(session._meta).antigravity);
  const plan = fields(tier).name;
  const model = option(session.configOptions ?? [], "model");
  probe.plan = typeof plan === "string" ? plan : null;
  probe.models = values(model).map((o) => ({ name: o.value, label: o.name, fast: false }));
  // 深さは、いま選んでいるモデルの分しか返らない。1つずつ選んで確かめる（この会話は、このあと消す）
  for (const m of model ? probe.models : []) {
    const chosen = await agent
      .request("session/set_config_option", { sessionId, configId: model!.id, value: m.name })
      .catch(() => null);
    if (chosen?.configOptions?.length)
      m.efforts = values(option(chosen.configOptions, "thought_level")).flatMap(
        (o) => Effort.safeParse(o.value).data ?? []
      );
  }
  probe.efforts = Effort.options.filter((e) => probe.models.some((m) => m.efforts?.includes(e)));
  const [signedIn, usage] = await Promise.all([
    ask(installation, ["login", "--status"]),
    ask(installation, ["usage", "--json"])
  ]);
  probe.account = /^Signed in as (\S+@\S+)/m.exec(signedIn)?.[1] ?? null;
  probe.usage = readUsage(
    usage,
    probe.models.map((m) => m.name)
  );
  probe.state = "available";
}
// 調べるために始めた空の会話だけを、本人の履歴から消す
export async function forget(installation: Installation, sessionId: string) {
  if (/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(sessionId))
    await ask(installation, ["conversations", "clean", "-y", sessionId]);
}
