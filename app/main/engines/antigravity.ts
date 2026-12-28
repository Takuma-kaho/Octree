// Antigravity（agy）だけの違い。自分で ACP を話すが、道具の形・許可・使用量の聞き方がほかと違う
import type { ClientContext, SessionUpdate, ToolCallUpdate } from "@agentclientprotocol/sdk/unstable";
import type { Dialect } from "./dialect";
import { fields } from "./events";
import { command, type Installation } from "./process";
import { eachEfforts, initialize, option, values } from "./session";
import type { EngineProbe, SessionStart } from "./types";

type Meter = EngineProbe["usage"][number];

// 確認なしで動かすのは、起動のときにだけ選べる。ほかの3段階は、会話のモードで渡す（session.ts）
export function antigravityArgs(start?: SessionStart) {
  return [
    "acp",
    ...(start?.purpose === "work" && start.permission === "full" ? ["--dangerously-skip-permissions"] : [])
  ];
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
const asksQuestion = (call: ToolCallUpdate) => call.toolCallId.startsWith("interaction_");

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
const usage = async (installation: Installation, models: string[]) =>
  readUsage(await command(installation, ["usage", "--json"]), models);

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
  const { tier } = fields(fields(session._meta).antigravity);
  const plan = fields(tier).name;
  probe.plan = typeof plan === "string" ? plan : null;
  probe.models = values(option(session.configOptions ?? [], "model")).map((o) => ({
    name: o.value,
    label: o.name,
    fast: false
  }));
  await eachEfforts(agent, session, probe);
  const [signedIn, meters] = await Promise.all([
    command(installation, ["login", "--status"]),
    usage(
      installation,
      probe.models.map((m) => m.name)
    )
  ]);
  probe.account = /^Signed in as (\S+@\S+)/m.exec(signedIn)?.[1] ?? null;
  probe.usage = meters;
  probe.state = "available";
}
// 調べるために始めた空の会話だけを、本人の履歴から消す
async function forget(installation: Installation, sessionId: string) {
  if (/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(sessionId))
    await command(installation, ["conversations", "clean", "-y", sessionId]);
}

export const antigravity: Dialect = {
  args: antigravityArgs,
  reader: () => ({
    update: antigravityUpdate,
    permission: (r) => (asksQuestion(r.toolCall) ? null : { ...r, toolCall: antigravityTool(r.toolCall) })
  }),
  inspect,
  usage,
  forget
};
