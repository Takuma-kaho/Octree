import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { Failure } from "../ops/context";

// 開発者ツールの入っていない Mac では、/usr/bin/git は中身のない入口で、動かすだけで
// 「開発者ツールをインストールしますか」の窓が出る。本人が頼んでいない窓を出さないよう、先に確かめる
let found = process.platform !== "darwin";
function hasGit(path = "") {
  if (found) return true;
  const git = path
    .split(delimiter)
    .map((dir) => join(dir, "git"))
    .find((file) => existsSync(file));
  found = !!git && (git !== "/usr/bin/git" || spawnSync("/usr/bin/xcode-select", ["-p"]).status === 0);
  return found;
}

// 標準エラーには鍵や個人のパスが入ることがある。分類だけに使う。
export function command(
  program: "git" | "gh",
  args: string[],
  cwd?: string,
  extra: NodeJS.ProcessEnv = {},
  timeout = 30000,
  index?: { path: string; input?: string; line?: (line: string) => void },
  hint = false
) {
  return new Promise<string>((resolve, reject) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      LC_ALL: "C",
      GH_PROMPT_DISABLED: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_ASKPASS: "false",
      GCM_INTERACTIVE: "Never",
      GIT_SSH_COMMAND: "ssh -o BatchMode=yes",
      ...extra
    };
    for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete env[key];
    if (index && program === "git") env.GIT_INDEX_FILE = index.path;
    const missing = () =>
      reject(
        new Failure(
          "not_connected",
          program === "gh" ? "Install GitHub CLI and run gh auth login." : "Install Git and try again."
        )
      );
    if (program === "git" && !hasGit(env.PATH)) return missing();
    const child = spawn(program, args, {
      cwd,
      env,
      detached: true,
      stdio: [index?.input ? "pipe" : "ignore", "pipe", "pipe"]
    });
    if (index?.input) child.stdin?.on("error", reject).end(index.input);
    function stop(error: Failure) {
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
      reject(error);
    }
    const timer = setTimeout(
      () => stop(new Failure("timeout", "Check the connection and Git hooks, then try again.")),
      timeout
    );
    let output = "",
      message = "";
    child.stdout!.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
      if (index?.line) {
        const lines = output.split("\n");
        // 改行のない大きなファイルは、頭だけを持つ
        output = lines.pop()!.slice(0, 65536);
        for (const line of lines) index.line(line);
      }
      if (output.length > 16 * 1024 * 1024)
        stop(new Failure("too_large", "Reduce the size of the result and try again."));
    });
    child.stderr!.setEncoding("utf8").on("data", (chunk: string) => {
      if (hint) message = (message + chunk).slice(-8192);
      else if (message.length < 8192) message += chunk;
    });
    child.once("error", () => {
      clearTimeout(timer);
      missing();
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(output.trimEnd());
      // 本人が選んだコミットと送信の失敗だけ、直すために末尾を作業中の相手へ返す
      if (hint && (message.trim() || output.trim()))
        return reject(
          new Failure(
            "busy",
            (message.trim() || output.trim()).split("\n").slice(-10).join("\n").slice(-2000)
          )
        );
      if (/not a git repository/i.test(message))
        return reject(new Failure("not_found", "Choose a Git repository."));
      if (/rate limit/i.test(message))
        return reject(new Failure("rate_limited", "Wait for GitHub's rate limit to reset."));
      if (program === "gh")
        return reject(new Failure("not_connected", "Check your connection and run gh auth login."));
      if (/authentication|permission denied|could not read Username/i.test(message))
        return reject(new Failure("auth_expired", "Check your Git credentials and repository access."));
      if (/repository .*not found|does not exist/i.test(message))
        return reject(new Failure("not_found", "Check the repository address and your access."));
      reject(new Failure("busy", "Check Git, network access and folder permissions, then try again."));
    });
  });
}
