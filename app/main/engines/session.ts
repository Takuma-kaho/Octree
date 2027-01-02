import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  ClientContext,
  NewSessionRequest,
  NewSessionResponse,
  ResumeSessionResponse,
  SessionConfigOption,
  McpServer
} from "@agentclientprotocol/sdk/unstable";
import { Effort } from "@shared/codes";
import { OPENCODE_EFFORTS } from "./opencode";
import { claudeOptions } from "./own-connectors";
import { fields } from "./events";
import type { HostOptions } from "./process";
import type { EngineProbe, McpEntry, SessionStart } from "./types";

function server(entry: McpEntry): McpServer {
  if (entry.url)
    return {
      type: "http",
      url: entry.url,
      name: entry.name,
      headers: Object.entries(entry.headers ?? {}).map(([name, value]) => ({ name, value }))
    };
  const [command, ...args] = entry.command ?? [];
  if (!command) throw Error("invalid_request");
  return { command, args, name: entry.name, env: [] };
}
export function initialize(agent: ClientContext, start?: SessionStart) {
  const work = start?.purpose === "work";
  return agent.request("initialize", {
    protocolVersion: 1,
    clientCapabilities: {
      // 手分けした先の様子を知らせてもらう。Claude Code に subagents を名乗ると、残っていても先に終わるので、文だけを頼む
      ...(work && start.engine === "codex" ? { subagents: {} } : {}),
      ...(work && start.engine === "claude_code" ? { _meta: { "subagent-transcript": true } } : {}),
      session: { notices: {}, compaction: {} },
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false
    },
    clientInfo: { name: "octree", version: "0.1.0" }
  });
}
export function values(config?: SessionConfigOption) {
  return config?.type === "select" ? config.options.flatMap((o) => ("options" in o ? o.options : [o])) : [];
}
export function option(options: SessionConfigOption[], category: string) {
  return options.find(
    (o) =>
      o.category === category ||
      o.id === category ||
      (category === "thought_level" && ["effort", "reasoning_effort"].includes(o.id)) ||
      (category === "speed" && ["fast", "fast-mode"].includes(o.id))
  );
}
// Fast の呼び名は、エンジンによって違う
const FAST = ["fast", "on"];
async function configure(
  agent: ClientContext,
  sessionId: string,
  response: ResumeSessionResponse,
  start: SessionStart
) {
  let options = response.configOptions ?? [];
  async function set(configId: string, value: string) {
    const result = await agent.request("session/set_config_option", { sessionId, configId, value });
    if (result.configOptions?.length) options = result.configOptions;
  }
  for (const [category, wanted] of [
    ["model", [start.model]],
    ["thought_level", [start.effort]],
    ["speed", start.speed === "fast" ? FAST : ["standard", "off"]]
  ] as const) {
    const config = option(options, category);
    const selectedModel = start.purpose === "ask" && category === "model";
    if (!config) {
      if (selectedModel) throw Error("agent_unavailable");
      continue;
    }
    const value = wanted.find((v) => values(config).some((o) => o.value === v));
    if (selectedModel && !value) throw Error("agent_unavailable");
    if (value && value !== config.currentValue) {
      if (selectedModel) await set(config.id, value);
      else await set(config.id, value).catch(() => {});
    }
  }
  // モデルの変更後に許可を確定。厳しい側にも設定できないときは始めない
  const config = option(options, "mode");
  const modes =
    start.engine === "opencode"
      ? // 許可は、起動のときに渡してある
        ["build"]
      : start.engine === "antigravity"
        ? // すべて任せるは、起動のときに渡してある
          ["default", "accept-edits", "auto", "default"]
        : start.engine === "grok"
          ? // 許可は、起動のときに渡してある。相談では、読む以外を Grok 自身に断らせる
            [start.purpose === "ask" ? "ask" : "default"]
          : start.engine === "claude_code"
            ? ["default", "acceptEdits", "auto", "bypassPermissions"]
            : ["read-only", "workspace-write", "agent", "agent-full-access"];
  const level = start.purpose === "ask" ? 0 : { ask: 0, edits: 1, auto: 2, full: 3 }[start.permission];
  for (const mode of modes.slice(0, level + 1).reverse()) {
    try {
      if (config && values(config).some((o) => o.value === mode)) await set(config.id, mode);
      else if (response.modes?.availableModes.some((o) => o.id === mode))
        await agent.request("session/set_mode", { sessionId, modeId: mode });
      else continue;
      return;
    } catch {
      continue;
    }
  }
  throw Error("not_allowed");
}
function chromeConnected() {
  return (
    process.platform === "darwin" &&
    existsSync(
      join(
        homedir(),
        "Library/Application Support/Google/Chrome/NativeMessagingHosts/com.anthropic.claude_code_browser_extension.json"
      )
    )
  );
}
export async function prepare(
  agent: ClientContext,
  start: SessionStart,
  connected = chromeConnected,
  host: HostOptions = {}
) {
  const init = await initialize(agent, start);
  const capabilities = init.agentCapabilities?.sessionCapabilities;
  const params: NewSessionRequest = { cwd: start.cwd, mcpServers: start.mcp.map(server) };
  if (start.purpose === "ask" && start.engine === "claude_code")
    params._meta = {
      claudeCode: {
        // 答え終えたところが分かるように、生の知らせも受ける（host.ts）
        emitRawSDKMessages: [{ type: "stream_event" }],
        options: {
          tools: start.run_id.startsWith("sort_") ? [] : ["Read", "Glob", "Grep"],
          strictMcpConfig: true
        }
      }
    };
  const own = claudeOptions(start, host);
  const chrome = start.purpose === "work" && start.engine === "claude_code" && connected();
  if (chrome || Object.keys(own).length)
    params._meta = {
      claudeCode: { options: { ...own, ...(chrome ? { extraArgs: { chrome: null } } : {}) } }
    };
  if (start.instructions && capabilities?.systemPrompt)
    params.systemPrompt = { mode: "append", content: [{ type: "text", text: start.instructions }] };
  const appended =
    !!start.instructions &&
    (start.engine === "grok" ||
      (start.engine === "antigravity" &&
        fields(fields(fields(init.agentCapabilities?._meta).antigravity).systemPrompt).append === true));
  if (appended)
    params._meta =
      start.engine === "grok"
        ? { rules: start.instructions }
        : { antigravity: { systemPrompt: { append: start.instructions } } };
  let response: ResumeSessionResponse | undefined;
  let sessionId = start.session_id;
  if (sessionId) {
    const method = capabilities?.resume ? "session/resume" : "session/load";
    response = await agent.request(method, { ...params, sessionId }).catch(() => undefined);
  }
  const resumed = !!response;
  let forked = false;
  if (!sessionId && start.fork_from && capabilities?.fork) {
    const fork = await agent
      .request("session/fork", { ...params, sessionId: start.fork_from })
      .catch(() => undefined);
    if (fork?.sessionId && fork.sessionId !== start.fork_from) {
      response = fork;
      sessionId = fork.sessionId;
      forked = true;
    }
  }
  if (!response || !sessionId) {
    const session = await agent.request("session/new", params);
    response = session;
    sessionId = session.sessionId;
  }
  await configure(agent, sessionId, response, start);
  return {
    session_id: sessionId,
    resumed,
    ...(forked ? { forked: true as const } : {}),
    preamble: params.systemPrompt || appended ? "" : start.instructions
  };
}

// 深さは、いま選んでいるモデルの分しか返らない。1つずつ選んで確かめる（この会話は、このあと消す）
export async function eachEfforts(agent: ClientContext, session: NewSessionResponse, probe: EngineProbe) {
  const model = option(session.configOptions ?? [], "model");
  for (const m of model ? probe.models : []) {
    const chosen = await agent
      .request("session/set_config_option", {
        sessionId: session.sessionId,
        configId: model!.id,
        value: m.name
      })
      .catch(() => null);
    if (chosen?.configOptions?.length)
      m.efforts = values(option(chosen.configOptions, "thought_level")).flatMap(
        (o) => Effort.safeParse(o.value).data ?? []
      );
  }
  probe.efforts = Effort.options.filter((e) => probe.models.some((m) => m.efforts?.includes(e)));
}

export async function inspect(agent: ClientContext, cwd: string, probe: EngineProbe) {
  await initialize(agent);
  const auth = await agent.request("auth/status", {}).catch(() => null);
  if (auth?.state === "unauthenticated") {
    probe.state = "signed_out";
    return;
  }
  const session = await agent.request("session/new", { cwd, mcpServers: [] });
  // Codex は、会話を1つ始めるまでアカウントを返さない
  const known = auth?.accounts?.length ? auth : await agent.request("auth/status", {}).catch(() => null);
  const account = known?.accounts?.find((a) => a.active) ?? known?.accounts?.[0];
  probe.account = account?.email ?? account?.name ?? account?.label ?? null;
  probe.plan = account?.label && !account.label.includes("@") ? account.label : null;
  const options = session.configOptions ?? [];
  // default は、ほかのどれかを指す別名
  probe.models = values(option(options, "model"))
    .filter((o) => o.value !== "default")
    .map((o) => ({ name: o.value, label: o.name }));
  probe.efforts = values(option(options, "thought_level")).flatMap((o) => {
    const result = Effort.safeParse(o.value);
    return result.success ? [result.data] : [];
  });
  if (probe.engine === "opencode") {
    probe.efforts = OPENCODE_EFFORTS;
    // 速さは選べない
    probe.models = probe.models.map((m) => ({ ...m, fast: false }));
    // サインインの状態は返さない。使えるモデルがなければ、まだ何もつながっていない
    if (!probe.models.length) {
      probe.state = "signed_out";
      return;
    }
  }
  probe.state = "available";
  const quota = await agent.request("quota/status", {}).catch(() => null);
  probe.usage =
    quota?.pools.flatMap((p) =>
      p.meters.flatMap((m) => {
        const percent = m.usedPercent ?? (m.used != null && m.limit ? (100 * m.used) / m.limit : null);
        if (percent == null) return [];
        const resets = Date.parse(m.resetsAt ?? "");
        return [
          {
            window: m.window ?? m.label ?? m.meterId,
            percent,
            resets_at: Number.isFinite(resets) ? resets : null
          }
        ];
      })
    ) ?? [];
  // 速さの選択肢は、いま選んでいるモデルの分しか返らない。1つずつ選んで確かめる（この会話は、このあと閉じる）
  const model = option(options, "model");
  if (!model || probe.engine === "opencode") return;
  for (const m of probe.models) {
    const chosen = await agent
      .request("session/set_config_option", {
        sessionId: session.sessionId,
        configId: model.id,
        value: m.name
      })
      .catch(() => null);
    if (chosen?.configOptions?.length)
      m.fast = values(option(chosen.configOptions, "speed")).some((o) => FAST.includes(o.value));
  }
}
