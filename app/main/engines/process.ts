import { execFile, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { Readable, Writable } from "node:stream";
import { ndJsonStream } from "@agentclientprotocol/sdk/unstable";
import type { Engine } from "@shared/codes";

const execute = promisify(execFile);
const windows = process.platform === "win32";
export interface HostOptions {
  // 試験では実機を探さず、指定したプログラムだけを動かす
  chromeConnected?: () => boolean;
  adapter?: string;
  cli?: string;
}
function environment() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(CLAUDE|ANTHROPIC_|OPENAI_|CODEX|MCP|T3|OCTREE_|ELECTRON_|NODE_OPTIONS|NODE_CHANNEL_FD)/i.test(key))
      delete env[key];
  }
  return env;
}

let loginPath: Promise<string> | undefined;
async function searchPath(env: NodeJS.ProcessEnv) {
  const home = homedir();
  loginPath ??= windows
    ? Promise.resolve("")
    : execute(env.SHELL || "/bin/sh", ["-lc", 'printf "\\n%s" "$PATH"'], { env, timeout: 3000 }).then(
        ({ stdout }) => stdout.split("\n").at(-1) ?? "",
        () => ""
      );
  return [
    ...new Set(
      [
        ...(env.PATH ?? "").split(delimiter),
        ...(await loginPath).split(delimiter),
        join(home, ".local/bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        join(home, ".npm-global/bin"),
        join(home, ".npm/bin"),
        join(home, "Library/pnpm"),
        join(home, ".local/share/pnpm"),
        join(home, ".bun/bin"),
        join(home, ".volta/bin"),
        env.PNPM_HOME,
        env.npm_config_prefix && join(env.npm_config_prefix, "bin"),
        env.APPDATA && join(env.APPDATA, "npm")
      ].filter((s): s is string => !!s && isAbsolute(s))
    )
  ].join(delimiter);
}

export async function locate(engine: Engine, options: HostOptions) {
  if (engine === "opencode") return null;
  const env = environment();
  if (options.adapter) return { env, executable: options.cli ?? process.execPath, adapter: options.adapter };
  env.PATH = await searchPath(env);
  const claude = engine === "claude_code";
  for (const dir of env.PATH.split(delimiter)) {
    const executable = join(dir, (claude ? "claude" : "codex") + (windows ? ".exe" : ""));
    try {
      await access(executable, constants.X_OK);
      if (!(await stat(executable)).isFile()) continue;
    } catch {
      continue;
    }
    env[claude ? "CLAUDE_CODE_EXECUTABLE" : "CODEX_PATH"] = executable;
    const pkg = claude ? "claude-agent-acp" : "codex-acp";
    const adapter = join(
      dirname(createRequire(import.meta.url).resolve(`@agentclientprotocol/${pkg}/package.json`)),
      "dist/index.js"
    );
    return { env, executable, adapter };
  }
  return null;
}
export type Installation = NonNullable<Awaited<ReturnType<typeof locate>>>;
export async function versionOf({ env, executable }: Installation) {
  const { stdout } = await execute(executable, ["--version"], {
    env: { ...env, ...(executable === process.execPath ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
    timeout: 5000
  });
  return stdout.match(/\d+\.\d+\.\d+(?:[-+][\w.-]+)?/)?.[0] ?? null;
}

// 段階2の計画 2章。管の書き手は親だけ。子に、別の組で動くコマンドを片付ける時間を渡す
const guard = `{ trap '' TERM; read -r _ <&3; kill -TERM 0; sleep 5; kill -KILL 0; } </dev/null >/dev/null 2>&1 &
exec "$@" 3<&-`;
async function stopWindows(pid: number, exited: Promise<void>) {
  await execute("taskkill", ["/PID", String(pid), "/T"]).catch(() => {});
  const elapsed = await Promise.race([
    exited.then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 5000).unref())
  ]);
  if (!elapsed) return;
  await execute("taskkill", ["/PID", String(pid), "/T", "/F"]).catch(() => {});
}
export function launch({ env, adapter }: Installation, cwd: string) {
  const args = [process.execPath, adapter];
  const child = spawn(
    windows ? process.execPath : "/bin/sh",
    windows ? [adapter] : ["-c", guard, "octree", ...args],
    {
      cwd,
      env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
      detached: !windows,
      stdio: ["pipe", "pipe", "ignore", "pipe"]
    }
  );
  const pipe = child.stdio[3];
  let stopped = false;
  const exited = new Promise<void>((resolve) => {
    function finish() {
      pipe?.destroy();
      resolve();
    }
    child.once("exit", finish);
    child.once("error", finish);
  });
  function stop() {
    if (!stopped) {
      stopped = true;
      if (windows && child.pid && child.exitCode === null) void stopWindows(child.pid, exited);
      pipe?.destroy();
    }
    return exited;
  }
  child.stdin!.on("error", () => void stop());
  child.stdout!.on("error", () => void stop());
  pipe?.on("error", () => void stop());
  return {
    stop,
    exited,
    stream: ndJsonStream(
      Writable.toWeb(child.stdin!),
      Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>
    )
  };
}
