import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import type { Engine } from "@shared/codes";
import { fields } from "./events";
import { locate, type HostOptions } from "./process";
import type { FoundServer, ProviderAction } from "./types";

const execute = promisify(execFile);
export function providerCli(options: HostOptions, signal: AbortSignal) {
  async function invoke(engine: Engine, args: string[], timeout: number) {
    const cli = await locate(engine, options);
    if (!cli || signal.aborted || (options.adapter && !options.cli)) throw Error("agent_unavailable");
    try {
      const result = await execute(cli.executable, args, {
        cwd: tmpdir(),
        env: cli.env,
        timeout,
        signal,
        killSignal: "SIGKILL"
      });
      return result.stdout;
    } catch (error) {
      return Promise.reject(Error(fields(error).killed ? "timeout" : "agent_unavailable"));
    }
  }
  return {
    async operate(engine: Engine, action: ProviderAction) {
      const auth = action === "sign_in_engine" ? "login" : "logout";
      await invoke(
        engine,
        action === "update_engine" ? ["update"] : engine === "claude_code" ? ["auth", auth] : [auth],
        600000
      );
    },
    async latest(engine: Engine) {
      if (options.adapter || engine === "opencode") return null;
      const pkg = engine === "claude_code" ? "@anthropic-ai%2fclaude-code" : "@openai%2fcodex";
      const response = await fetch("https://registry.npmjs.org/" + pkg + "/latest", {
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
      });
      if (!response.ok) return null;
      const version = fields(await response.json()).version;
      return typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) ? version : null;
    },
    async discover(engine: Engine) {
      const args = ["mcp", "list"];
      if (engine === "codex") args.push("--json");
      return discovered(engine, await invoke(engine, args, 20000));
    }
  };
}

// 既存設定のヘッダー・環境変数・自由な引数は取り込まない。
export function discovered(engine: Engine, output: string) {
  const found: FoundServer[] = [];
  function add(name: unknown, value: unknown) {
    if (
      typeof name !== "string" ||
      !/^[-\w.]+$/.test(name) ||
      name.toLowerCase() === "octree" ||
      typeof value !== "string"
    )
      return;
    if (/^https?:\/\//.test(value) && URL.canParse(value)) {
      const url = new URL(value);
      if (url.username || url.password || url.search || url.hash || !/^\/(?:mcp|sse)?\/?$/.test(url.pathname))
        return;
      found.push({ name, address: value, local: false });
    } else if (/^(?:[\w./-]+|(?:npx (?:-y )?|uvx )(?:@[\w.-]+\/)?[\w.-]+(?:@latest)?)$/.test(value)) {
      found.push({ name, address: value, local: true });
    }
  }
  if (engine === "codex") {
    const list: unknown = JSON.parse(output);
    if (!Array.isArray(list)) throw Error("invalid_request");
    for (const entry of list) {
      const { name, transport } = fields(entry);
      const { url, command, args } = fields(transport);
      if (url) add(name, url);
      else if (typeof command === "string" && Array.isArray(args) && args.every((v) => typeof v === "string"))
        add(name, [command, ...args].join(" "));
    }
  } else
    for (const line of output.split(/\r?\n/)) {
      const m = /^([\w.-]+): (.+?)(?: \((?:HTTP|SSE)\))? - .+$/.exec(line);
      if (m) add(m[1], m[2]);
    }
  return found;
}
