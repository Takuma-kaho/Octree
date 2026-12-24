import { spawn, type ChildProcess } from "node:child_process";
import { fail, Failure } from "../../ops/context";
import type { GithubLogin } from "../types";

type LoginState = Awaited<ReturnType<GithubLogin["start"]>>;
const empty = { code: null, url: null };
const device = "https://github.com/login/device";

function attempt(timeout: number) {
  const start = Promise.withResolvers<LoginState>();
  const end = Promise.withResolvers<Failure | null>();
  let child: ChildProcess | undefined,
    done = false;
  const timer = setTimeout(() => stop("timeout"), timeout);
  const onExit = () => stop();
  process.once("exit", onExit);
  function finish(error: Failure | null, state?: LoginState) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    process.off("exit", onExit);
    if (state) start.resolve(state);
    else if (error) start.reject(error);
    else start.resolve({ state: "signed_in", ...empty });
    end.resolve(error);
  }
  function stop(code: "timeout" | "auth_expired" = "auth_expired") {
    if (done) return;
    if (child?.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }
    finish(new Failure(code, "Try signing in to GitHub again."));
  }
  function run(check: boolean) {
    const args = check
      ? ["auth", "token", "--hostname", "github.com"]
      : [
          "auth",
          "login",
          "--hostname",
          "github.com",
          "--git-protocol",
          "https",
          "--web",
          "--skip-ssh-key",
          "--scopes",
          "repo"
        ];
    const proc = spawn("gh", args, {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        GH_HOST: "github.com",
        GH_BROWSER: "/usr/bin/true",
        BROWSER: "/usr/bin/true",
        GH_PROMPT_DISABLED: "1",
        NO_COLOR: "1",
        LC_ALL: "C"
      }
    });
    child = proc;
    let hasToken = false,
      output = "";
    function read(chunk: string) {
      if (check || done) return;
      output = (output + chunk).slice(-8192);
      const code = /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/.exec(output)?.[0];
      if (code && output.includes(device)) start.resolve({ state: "waiting", code, url: device });
    }
    proc.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (check) hasToken ||= !!chunk.trim();
      else read(chunk);
    });
    proc.stderr.setEncoding("utf8").on("data", read);
    proc.once("error", () =>
      finish(new Failure("auth_expired", "Install GitHub CLI."), { state: "unavailable", ...empty })
    );
    proc.once("close", (status) => {
      if (done) return;
      if (check && (status !== 0 || !hasToken)) run(false);
      else finish(status === 0 ? null : new Failure("auth_expired", "Try signing in to GitHub again."));
    });
  }
  run(true);
  return {
    start: start.promise,
    end: end.promise,
    stop,
    get done() {
      return done;
    }
  };
}

export function githubLogin(timeout = 15 * 60 * 1000): GithubLogin {
  let current: ReturnType<typeof attempt> | undefined;
  return {
    start() {
      if (!current || current.done) current = attempt(timeout);
      return current.start;
    },
    async finished() {
      if (!current) fail("auth_expired");
      const error = await current.end;
      if (error) throw error;
    },
    stop() {
      current?.stop();
    }
  };
}
