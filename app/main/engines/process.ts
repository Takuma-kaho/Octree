import { execFile, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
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
  // 本物のエンジンの試験で、本人が claude.ai や ChatGPT につないだものに触らせない
  isolated?: boolean;
  // サインインの画面を、ブラウザで開く
  openUrl?: (url: string) => void;
}
function environment() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      /^(CLAUDE|ANTHROPIC_|OPENAI_|CODEX|MCP|T3|OCTREE_|ELECTRON_|NODE_OPTIONS|NODE_CHANNEL_FD|OPENCODE(?!_(API_KEY|CONFIG|CONFIG_DIR)$))/i.test(
        key
      )
    )
      delete env[key];
  }
  return env;
}

let loginPath: Promise<string> | undefined;
let askedAt = 0;
// エンジンを入れると、置き場所が増えることがある。調べ直すときは、ターミナルの PATH から聞き直す
export function refreshPath() {
  if (Date.now() - askedAt > 10_000) loginPath = undefined;
}
// ターミナルで使っている PATH。nvm などは .zshrc に書かれるので、まず対話用として開く。
// 対話用の設定が止まったり失敗したりしたら、ログイン用だけで聞き直す
async function shellPath(env: NodeJS.ProcessEnv) {
  const mark = "__octree_path__";
  for (const flags of ["-ilc", "-lc"]) {
    const asked = execute(env.SHELL || "/bin/sh", [flags, `printf "${mark}%s${mark}" "$PATH"`], {
      env,
      timeout: 3000,
      killSignal: "SIGKILL"
    });
    asked.child.stdin?.end();
    const found = await asked.then(
      ({ stdout }) => stdout.split(mark)[1],
      () => undefined
    );
    if (found) return found;
  }
  return "";
}
export async function searchPath(env: NodeJS.ProcessEnv) {
  const home = homedir();
  if (!loginPath) {
    askedAt = Date.now();
    loginPath = windows ? Promise.resolve("") : shellPath(env);
  }
  return [
    ...new Set(
      [
        ...(env.PATH ?? "").split(delimiter),
        ...(await loginPath).split(delimiter),
        join(home, ".local/bin"),
        join(home, ".opencode/bin"),
        join(home, ".grok/bin"),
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
  const env = environment();
  if (options.adapter) return { env, executable: options.cli ?? process.execPath, adapter: options.adapter };
  env.PATH = await searchPath(env);
  const claude = engine === "claude_code";
  const name = claude ? "claude" : engine === "antigravity" ? "agy" : engine;
  if (engine === "antigravity") {
    // 更新は、本人が押したときだけ（provider-cli.ts）。鍵があっても、サインインした契約のほうを使う
    env.AGY_CLI_DISABLE_AUTO_UPDATE = "1";
    delete env.GEMINI_API_KEY;
    delete env.GOOGLE_API_KEY;
  }
  if (engine === "grok") {
    env.GROK_DISABLE_AUTOUPDATER = "1";
    delete env.XAI_API_KEY;
    delete env.GROK_CODE_XAI_API_KEY;
  }
  for (const dir of env.PATH.split(delimiter)) {
    const executable = join(dir, name + (windows ? ".exe" : ""));
    try {
      await access(executable, constants.X_OK);
      if (!(await stat(executable)).isFile()) continue;
    } catch {
      continue;
    }
    // 自分で ACP を話すもの
    if (engine === "opencode" || engine === "antigravity" || engine === "grok")
      return { env, executable, adapter: null };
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

// 会話の外で、エンジンのコマンドに聞く。取れなくても、エンジンは使える
export async function command({ env, executable, adapter }: Installation, args: string[]) {
  if (adapter) return "";
  const options = { cwd: tmpdir(), env, timeout: 15000, killSignal: "SIGKILL" } as const;
  return execute(executable, args, options).then(
    (r) => r.stdout,
    () => ""
  );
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
export function launch(
  { env, executable, adapter }: Installation,
  cwd: string,
  extra: NodeJS.ProcessEnv = {},
  own: string[] = ["acp"]
) {
  const [program, ...args] = adapter ? [process.execPath, adapter] : [executable, ...own];
  const child = spawn(
    windows ? program : "/bin/sh",
    windows ? args : ["-c", guard, "octree", program, ...args],
    {
      cwd,
      env: { ...env, ...extra, ...(adapter ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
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
