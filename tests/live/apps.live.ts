// 本物の Claude Code・Codex の CLI から、Octree にログインして判断を頼む（テスト計画書 3章）。手で動かす：
//   OCTREE_APPS=claude_code,codex node scripts/vitest.mjs run --config vitest.live.config.ts tests/live/apps.live.ts
// ログインは使い捨ての設定で試す。頼むほうは、いつもの契約を安いモデルで使い、設定は書き換えない
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { OctreeEvent } from "@shared/events";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { fakeOutside } from "../../app/main/connectors/testing/fake";
import { openLive } from "../../app/main/live";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const started = Date.now();
const log = (...text: unknown[]) => console.log(((Date.now() - started) / 1000).toFixed(1) + "s", ...text);
function command(program: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  const child = spawn(program, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
  const done = new Promise<number | null>((resolve) => child.once("close", resolve));
  return { child, done, read: () => output };
}
async function until<T>(
  work: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  ms = 30000
) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    const value = await work();
    if (value) return value;
  }
  throw Error("待っても来ない");
}

it.each((process.env["OCTREE_APPS"] ?? "").split(",").filter(Boolean) as ("claude_code" | "codex")[])(
  "%s：ログイン → 許可 → 頼む → 選ぶ → 答えを受け取る",
  async (kind) => {
    const dir = mkdtempSync(join(tmpdir(), "octree-apps-")),
      bin = join(dir, "bin"),
      home = join(dir, "home"),
      work = join(dir, "work"),
      opened = join(dir, "url");
    for (const path of [bin, home, work, join(dir, "data")]) mkdirSync(path);
    // ブラウザの代わり。開こうとした住所だけを残す
    writeFileSync(
      join(bin, "open"),
      '#!/bin/sh\nfor a in "$@"; do case "$a" in http*) echo "$a" >> "' + opened + '";; esac; done\n'
    );
    chmodSync(join(bin, "open"), 0o755);
    const events: OctreeEvent[] = [],
      secrets = new Map<string, string>();
    const b = await openLive(
      {
        path: join(dir, "data", "app.db"),
        emit: (e) => events.push(e),
        schedule: (tick) => {
          const timer = setInterval(tick, 200);
          return () => clearInterval(timer);
        }
      },
      join(dir, "data"),
      undefined,
      17425,
      {
        put: (k, v) => void secrets.set(k, v),
        get: (k) => secrets.get(k) ?? "",
        remove: (k) => void secrets.delete(k)
      },
      fakeOutside()
    );
    const call = async <N extends OpName>(name: N, input: OpInput<N>): Promise<OpOutput<N>> => {
      const reply = await b.call(name, input);
      if (!reply.ok) throw Error(name + " " + reply.error.code + " " + reply.error.hint);
      return reply.value as OpOutput<N>;
    };
    // ブラウザのページの代わりに、許して戻り先へ進む
    async function approve(url: string, app: string) {
      const html = await (await fetch(url)).text();
      const ticket = /body:"([-\w]+)"/.exec(html)?.[1];
      if (!ticket) throw Error("許可のページが出ない: " + /<h1>(.*?)<\/h1>/.exec(html)?.[1]);
      await call("allow_app", { app_id: app, level: "suggest" });
      const origin = new URL(url).origin;
      const reply = await fetch(origin + "/oauth/status", {
        method: "POST",
        headers: { "X-Octree": "status", Origin: origin },
        body: ticket
      });
      const { redirect } = (await reply.json()) as { redirect: string };
      return (await fetch(redirect)).status;
    }
    try {
      const env = {
        ...process.env,
        PATH: bin + ":" + process.env.PATH,
        CLAUDE_CONFIG_DIR: home,
        CODEX_HOME: home,
        BROWSER: join(bin, "open")
      };
      const { app, endpoint } = await call("connect_app", { kind });
      const cli = kind === "codex" ? "codex" : "claude";
      // Codex は open を通さずにブラウザを開くので、開くことだけを止めて、住所は出力から読む
      const run = (args: string[]) =>
        kind === "codex"
          ? command(
              "sandbox-exec",
              ["-p", "(version 1)(allow default)(deny lsopen)", cli, ...args],
              work,
              env
            )
          : command(cli, args, work, env);
      const add = run(
        kind === "codex"
          ? ["mcp", "add", "octree", "--url", endpoint]
          : ["mcp", "add", "--transport", "http", "octree", endpoint]
      );
      // Claude Code のログインは、ターミナルの中でしか始まらない。Codex は、足すだけで始まる
      if (kind === "claude_code") await add.done;
      const login =
        kind === "codex"
          ? add
          : command("script", ["-q", "/dev/null", cli, "mcp", "login", "octree"], work, env);
      const url = await until(() =>
        kind === "codex"
          ? /^http\S+\/oauth\/authorize\S+(?=\s)/m.exec(login.read())?.[0]
          : existsSync(opened) && readFileSync(opened, "utf8").split("\n")[0]
      ).catch(() => {
        throw Error("ログインが始まらない: " + login.read());
      });
      log("ブラウザ", new URL(url).pathname, [...new URL(url).searchParams.keys()].join(","));
      log("戻り", await approve(url, app.id));
      const code = await Promise.race([login.done, wait(20000).then(() => "まだ終わらない")]);
      log("ログイン", code, JSON.stringify(login.read().slice(-300)));
      expect(code).toBe(0);
      const list = run(["mcp", "list"]);
      await list.done;
      log("一覧", JSON.stringify(list.read().slice(-300)));

      // 頼む。鍵は、この試験のためにもう一度ログインして受け取る
      const token = await signIn(endpoint, kind, call, approve);
      const prompt =
        'Use the octree tools. Call ask_decision with request_key "k1", question "ロゴの色はどっちにする？", explanation "", options 青 (recommended, done) and 緑 (done). Then call wait_for_decision until it is decided, and answer with only the chosen label.';
      const ask =
        kind === "codex"
          ? command(
              "codex",
              [
                "exec",
                "--skip-git-repo-check",
                "-s",
                "read-only",
                "-m",
                "gpt-5.6-luna",
                "-c",
                'model_reasoning_effort="low"',
                "-c",
                "mcp_servers.octree.url=" + JSON.stringify(endpoint),
                "-c",
                'mcp_servers.octree.http_headers={Authorization="Bearer ' + token + '"}',
                "-c",
                'mcp_servers.octree.default_tools_approval_mode="approve"',
                prompt
              ],
              work,
              process.env
            )
          : command(
              "claude",
              [
                "-p",
                prompt,
                "--model",
                "haiku",
                "--strict-mcp-config",
                "--mcp-config",
                JSON.stringify({
                  mcpServers: {
                    octree: { type: "http", url: endpoint, headers: { Authorization: "Bearer " + token } }
                  }
                }),
                "--allowedTools",
                "mcp__octree"
              ],
              work,
              process.env
            );
      const item = await until(
        async () => (await call("get_overview", {})).items.find((x) => x.app),
        90000
      ).catch(() => {
        throw Error("頼みごとが来ない: " + ask.read().slice(-1500));
      });
      const d = await call("get_item", { item_id: item.id });
      log("届いた", {
        state: item.state,
        app: item.app,
        title: item.title,
        options: d.proposal?.options.map((o) => o.label + (o.recommended ? "*" : ""))
      });
      const green = d.proposal!.options.find((o) => o.label === "緑")!;
      const decided = await call("decide", { item_id: item.id, option_id: green.id, draft_body: null });
      log("選んだ", decided.item.state, decided.item.ai_line);
      const exit = await Promise.race([ask.done, wait(90000).then(() => "まだ終わらない")]);
      log("答え", exit, JSON.stringify(ask.read().trim().slice(-200)));
      expect(ask.read()).toContain("緑");
      ask.child.kill();
    } finally {
      await b.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  300000
);

type Call = <N extends OpName>(name: N, input: OpInput<N>) => Promise<OpOutput<N>>;
async function signIn(
  endpoint: string,
  kind: "claude_code" | "codex",
  call: Call,
  approve: (url: string, app: string) => Promise<number>
) {
  const { createHash, randomBytes } = await import("node:crypto");
  const { createServer } = await import("node:http");
  const origin = new URL(endpoint).origin,
    redirect = "http://127.0.0.1:17999/callback",
    verifier = randomBytes(32).toString("base64url");
  let code = "";
  const server = createServer((req, res) => {
    code = new URL(req.url ?? "/", redirect).searchParams.get("code") ?? "";
    res.end();
  }).listen(17999, "127.0.0.1");
  try {
    const { app } = await call("connect_app", { kind });
    const client = (await (
      await fetch(origin + "/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: kind === "codex" ? "Codex" : "Claude Code",
          redirect_uris: [redirect]
        })
      })
    ).json()) as { client_id: string };
    const q = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: redirect,
      resource: endpoint,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url")
    });
    await approve(origin + "/oauth/authorize?" + q.toString(), app.id);
    const reply = await fetch(origin + "/oauth/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: client.client_id,
        redirect_uri: redirect,
        resource: endpoint,
        code_verifier: verifier
      })
    });
    return ((await reply.json()) as { access_token: string }).access_token;
  } finally {
    server.close();
  }
}
