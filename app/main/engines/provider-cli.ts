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
      const signing = engine === "grok" && args[0] === "login";
      const work = execute(cli.executable, args, {
        cwd: tmpdir(),
        env:
          args[0] === "update"
            ? { ...cli.env, AGY_CLI_DISABLE_AUTO_UPDATE: undefined, GROK_DISABLE_AUTOUPDATER: undefined }
            : signing
              ? { ...cli.env, NO_OPEN_BROWSER: "1" }
              : cli.env,
        timeout,
        signal,
        killSignal: "SIGKILL"
      });
      if (signing) {
        // Grok は、ターミナルの外ではブラウザを開かず、住所を書くだけ。代わりに1回だけ開く
        let text = "",
          open = options.openUrl;
        work.child.stderr?.on("data", (part) => {
          text += String(part);
          const url = signInUrl(text);
          if (url) open?.(url);
          if (url) open = undefined;
        });
      }
      return (await work).stdout;
    } catch (error) {
      return Promise.reject(Error(fields(error).killed ? "timeout" : "agent_unavailable"));
    }
  }
  return {
    async operate(engine: Engine, action: ProviderAction) {
      // OpenCode のサインインは、相手を選ぶ画面がターミナルに出る
      if (engine === "opencode" && action !== "update_engine") throw Error("agent_unavailable");
      const auth = action === "sign_in_engine" ? "login" : "logout";
      await invoke(
        engine,
        action === "update_engine"
          ? [engine === "opencode" ? "upgrade" : "update"]
          : engine === "claude_code"
            ? ["auth", auth]
            : [auth],
        600000
      );
    },
    async latest(engine: Engine) {
      if (options.adapter) return null;
      const get = (url: string) =>
        fetch(url, { redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
      if (engine === "grok") {
        const response = await get("https://x.ai/cli/unified/latest");
        const version = response.ok ? (await response.text()).trim() : "";
        return /^\d+\.\d+\.\d+$/.test(version) ? version : null;
      }
      const npm = engine !== "antigravity";
      const pkg = {
        claude_code: "@anthropic-ai%2fclaude-code",
        codex: "@openai%2fcodex",
        opencode: "opencode-ai",
        antigravity: "antigravity-acp"
      }[engine];
      // Antigravity は npm にない。ACP の公開の一覧に、いまの版が載っている
      const response = await get(
        npm
          ? "https://registry.npmjs.org/" + pkg + "/latest"
          : "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json"
      );
      if (!response.ok) return null;
      const found: unknown = await response.json();
      const { agents } = fields(found);
      const { version } = npm
        ? fields(found)
        : ((Array.isArray(agents) ? agents : []).map(fields).find((a) => a.id === pkg) ?? {});
      return typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) ? version : null;
    },
    async discover(engine: Engine) {
      if (engine === "opencode") return discovered(engine, await invoke(engine, ["debug", "config"], 20000));
      const args = ["mcp", "list"];
      if (engine === "codex" || engine === "grok") args.push("--json");
      return discovered(engine, await invoke(engine, args, 20000));
    }
  };
}

// 行の終わりまで届いてから読む。知っている相手のほかは開かない
export function signInUrl(text: string) {
  const line = /^\s*(https:\/\/\S+)\s*\n/m.exec(text)?.[1];
  const host = line && URL.parse(line)?.hostname;
  return host && /(?:^|\.)(?:cursor\.com|grok\.com|x\.ai)$/.test(host) ? line : null;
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
  if (engine === "opencode") {
    for (const [name, entry] of Object.entries(fields(fields(JSON.parse(output)).mcp))) {
      const { url, command } = fields(entry);
      add(name, url ?? (Array.isArray(command) ? command.join(" ") : null));
    }
  } else if (engine === "codex") {
    const list: unknown = JSON.parse(output);
    if (!Array.isArray(list)) throw Error("invalid_request");
    for (const entry of list) {
      const { name, transport } = fields(entry);
      const { url, command, args } = fields(transport);
      if (url) add(name, url);
      else if (typeof command === "string" && Array.isArray(args) && args.every((v) => typeof v === "string"))
        add(name, [command, ...args].join(" "));
    }
  } else if (engine === "grok") {
    const list: unknown = JSON.parse(output);
    for (const { name, url, command, args } of (Array.isArray(list) ? list : []).map(fields)) {
      const rest: unknown[] = Array.isArray(args) ? args : [];
      add(name, url ?? (typeof command === "string" ? [command, ...rest].join(" ") : null));
    }
  } else if (engine === "antigravity") {
    for (const line of output.split(/\r?\n/)) {
      const m = /^(\S+) +\S+ +(?:enabled|disabled) +(.+)$/.exec(line.trim());
      if (m) add(m[1], m[2]);
    }
  } else
    for (const line of output.split(/\r?\n/)) {
      const m = /^([\w.-]+): (.+?)(?: \((?:HTTP|SSE)\))? - .+$/.exec(line);
      if (m) add(m[1], m[2]);
    }
  return found;
}
