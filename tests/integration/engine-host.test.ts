import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEngineHost } from "../../app/main/engines/host";
import { codexEnv } from "../../app/main/engines/own-connectors";
import type { EngineHost, EngineEvent, SessionStart } from "../../app/main/engines/types";

const adapter = fileURLToPath(new URL("../../app/main/engines/testing/fake-agent.ts", import.meta.url));
let host: EngineHost;
let start: SessionStart;
let events: EngineEvent[];
beforeEach(() => {
  host = createEngineHost({ adapter });
  events = [];
  host.listen((_, event) => events.push(event));
  start = {
    run_id: "run",
    engine: "codex",
    purpose: "work",
    session_id: null,
    cwd: mkdtempSync(join(tmpdir(), "host-")),
    model: "large",
    effort: "high",
    speed: "fast",
    permission: "edits",
    mcp: [
      { name: "octree", url: "http://localhost", headers: { Authorization: "Bearer test-secret" } },
      { name: "local", command: ["test", "arg"] }
    ],
    instructions: "rule"
  };
});
afterEach(async () => {
  await host.dispose();
  rmSync(start.cwd, { recursive: true, force: true });
});
// 相談のときだけ頼む、Claude Code の生の知らせ
const raw = { emitRawSDKMessages: [{ type: "stream_event" }] };
function prompt(text: string) {
  return host.prompt("run", [{ type: "text", text }]);
}
function until(type: EngineEvent["type"], count = 1) {
  return vi.waitFor(() => expect(events.filter((e) => e.type === type)).toHaveLength(count), {
    timeout: 12000,
    interval: 25
  });
}
function answer() {
  const event = events.findLast((e) => e.type === "permission");
  if (!event) throw Error("確認なし");
  return host.answer("run", event.permission_id, "allow_session");
}
it("設定と途中経過を渡し、会話がなければ作り直す", async () => {
  expect(await host.open(start)).toEqual({ session_id: "session", resumed: false });
  await prompt("stream");
  await until("ended");
  expect(events).toMatchObject([
    {
      type: "text",
      text: JSON.stringify({
        model: "large",
        reasoning_effort: "high",
        "fast-mode": "fast",
        mode: "read-only"
      })
    },
    { type: "plan", steps: [{ text: "step", done: true }] },
    { type: "tool", tool: { status: "running" } },
    { type: "tool", tool: { command: { line: "echo ok", exit_code: 0, output: "ok" } } },
    { type: "tool", tool: { diffs: [{ old_text: null, new_text: "new", path: "file" }] } },
    { type: "ended", reason: "done" }
  ]);
  await host.close("run");
  expect(await host.open({ ...start, session_id: "session" })).toEqual({
    session_id: "session",
    resumed: true
  });
  await host.close("run");
  expect(await host.open({ ...start, session_id: "missing" })).toEqual({
    session_id: "session",
    resumed: false
  });
});
it("作業から分けた相談にも読み取り専用を設定し、設定できなければ始めない", async () => {
  const ask: SessionStart = { ...start, purpose: "ask", permission: "full", mcp: [], fork_from: "main" };
  expect(await host.open(ask)).toEqual({ session_id: "forked", resumed: false, forked: true });
  await prompt("stream");
  await until("ended");
  expect(events[0]?.type === "text" && events[0].text).toContain('"mode":"read-only"');
  await prompt("edit:file");
  await until("ended", 2);
  expect(events.at(-2)).toMatchObject({ text: "deny" });
  await host.close("run");
  await host.open({ ...ask, engine: "claude_code" });
  await prompt("meta");
  await until("ended", 3);
  expect(events.at(-2)).toMatchObject({
    text: JSON.stringify({
      claudeCode: { ...raw, options: { tools: ["Read", "Glob", "Grep"], strictMcpConfig: true } }
    })
  });
  // 後片づけを待たずに、答え終えたところで終わる
  await prompt("linger");
  await until("ended", 4);
  expect(events.slice(-2)).toMatchObject([{ text: "answered" }, { reason: "done" }]);
  await host.close("run");
  writeFileSync(join(start.cwd, "locked-mode"), "");
  await expect(host.open(ask)).rejects.toThrow(/^not_allowed$/);
});
it("作業内の許可は語の切れ目で比べ、恒久許可を返さない", async () => {
  await host.open(start);
  await prompt("git status");
  await until("permission");
  await answer();
  await until("ended");
  await prompt("git status --short");
  await until("ended", 2);
  expect(events.filter((e) => e.type === "text").map((e) => e.text)).toEqual(["once", "once"]);
  for (const [i, line] of [
    "git statusx",
    "git status; ls",
    "git status >f",
    "git status $(ls)",
    "git status | cat"
  ].entries()) {
    await prompt(line);
    await until("permission", i + 2);
    await answer();
    await until("ended", i + 3);
  }
  await host.close("run");
  await host.open(start);
  await prompt("git status");
  await until("permission", 7);
});
it("同名の題でもサーバーを区別し、相談ではすべて断る", async () => {
  await host.open(start);
  await prompt("mcp:octree");
  await until("ended");
  expect(events[0]).toMatchObject({ text: "once" });
  await prompt("mcp:octree2");
  await until("permission");
  await answer();
  await until("ended", 2);
  await host.close("run");
  await host.open({ ...start, purpose: "ask", permission: "full" });
  await prompt("mcp:octree");
  await until("ended", 3);
  expect(events.at(-2)).toMatchObject({ text: "deny" });
});
it("取り下げを伝える", async () => {
  await host.open(start);
  await prompt("withdraw");
  await until("permission_withdrawn");
  await until("ended");
});
it.each(["wait", "hang"])("停止は一度だけ通知する %s", { timeout: 16000 }, async (action) => {
  await host.open(start);
  await prompt(action);
  await until("text");
  await host.cancel("run");
  await until("ended");
  await host.close("run");
  expect(events.filter((e) => e.type === "ended")).toEqual([
    { type: "ended", reason: "cancelled", error: null }
  ]);
});
function pid() {
  return Number(readFileSync(join(start.cwd, "pid"), "utf8"));
}
function gone(id: number) {
  return vi.waitFor(() => expect(() => process.kill(id, 0)).toThrow(), { timeout: 7500 });
}
it.skipIf(process.platform === "win32")("部品が落ちてもコマンドを残さない", async () => {
  await host.open(start);
  await prompt("crash");
  await until("ended");
  await gone(pid());
  expect(events).toEqual([{ type: "ended", reason: "failed", error: "agent_unavailable" }]);
});
it.skipIf(process.platform === "win32")("親が落ちてもコマンドを残さない", async () => {
  const parent = spawn(process.execPath, [adapter, "parent"], {
    cwd: start.cwd,
    stdio: "ignore",
    env: { ELECTRON_RUN_AS_NODE: "1", PATH: process.env.PATH }
  });
  try {
    await vi.waitFor(() => expect(pid()).toBeGreaterThan(0), { timeout: 4000 });
  } finally {
    parent.kill("SIGKILL");
  }
  await gone(pid());
});
it("契約、使用量、選べるモデルと深さ、Fast を選べるかを返す", async () => {
  expect(await host.probe("codex")).toMatchObject({
    state: "available",
    account: "a@example.test",
    plan: "ChatGPT Plus",
    usage: [{ window: "daily", percent: 45 }],
    efforts: ["low", "high"],
    models: [
      { name: "small", fast: false },
      { name: "large", fast: true }
    ]
  });
  // OpenCode は深さを返さないことがあるので、いつも同じものを出す
  expect(await host.probe("opencode")).toMatchObject({
    state: "available",
    efforts: ["low", "medium", "high"]
  });
});

it("Claude Code の道具は正式名で区別し、変更の許可は作業内で共有する", async () => {
  await host.open({ ...start, engine: "claude_code" });
  await prompt("mcp__octree__ping");
  await until("ended");
  expect(events[0]).toMatchObject({ text: "once" });
  await prompt("mcp__octree_extra__ping");
  await until("permission");
  await answer();
  await until("ended", 2);
  await prompt("mcp__octree_extra__ping");
  await until("ended", 3);
  await prompt("mcp__octree_extra__other");
  await until("permission", 2);
  await answer();
  await until("ended", 4);
  await prompt("edit:first");
  await until("permission", 3);
  await answer();
  await until("ended", 5);
  await prompt("edit:next");
  await until("ended", 6);
  expect(events.filter((e) => e.type === "text").map((e) => e.text)).toEqual(Array<string>(6).fill("once"));
});
it("部品が鍵を送り返しても外に出さない", async () => {
  await host.open(start);
  await prompt("echo-key");
  await until("ended");
  expect(JSON.stringify(events)).not.toContain("test-secret");
  expect(
    events
      .filter((e) => e.type === "text")
      .map((e) => e.text)
      .join("")
  ).toBe("[redacted]");
  await host.close("run");
  await expect(host.open({ ...start, instructions: "fail" })).rejects.toThrow(/^agent_unavailable$/);
});

it.each(["claude_code", "codex"] as const)("上限が戻る時刻を受け取る %s", async (engine) => {
  await host.open({ ...start, engine });
  await prompt(engine === "claude_code" ? "claude-quota" : "quota");
  await until("ended");
  expect(events.at(-1)).toMatchObject({
    reason: "failed",
    error: "usage_exhausted",
    resets_at: 1893456000000
  });
});
it("部品の通知と同じ文を本文に引用しても残す", async () => {
  await host.open({ ...start, engine: "claude_code" });
  await prompt("notice");
  await until("ended");
  expect(events).toMatchObject([
    { type: "text", text: "> **Could not start Remote Control:** quoted by user" },
    { type: "ended" }
  ]);
});
it("会話の要約は、道具ではなく専用の知らせで受け、中身は渡さない", async () => {
  await host.open({ ...start, engine: "claude_code" });
  await prompt("compact");
  await until("ended");
  expect(events).toMatchObject([
    { type: "compaction", id: "c1", status: "running" },
    { type: "compaction", id: "c1", status: "completed" },
    { type: "text", text: "after" },
    { type: "ended" }
  ]);
  expect(JSON.stringify(events)).not.toContain("private summary");
});
it("ブラウザの作業内許可は同じサーバーで共有し、別のサイトでは聞き直す", async () => {
  await host.open(start);
  await prompt("browser:playwright:browser_navigate:example.com/private");
  await until("permission");
  expect(events[0]).toMatchObject({ tool: { browser: { action: "open", host: "example.com" } } });
  await answer();
  await until("ended");
  await prompt("browser:playwright:browser_click");
  await until("ended", 2);
  await prompt("browser:playwright:browser_navigate:example.com/next");
  await until("ended", 3);
  await prompt("browser:playwright:browser_navigate:other.example");
  await until("permission", 2);
  await answer();
  await until("ended", 4);
  await prompt("browser:chrome:click");
  await until("permission", 3);
});
it.each([
  ["work", true, { claudeCode: { options: { extraArgs: { chrome: null } } } }],
  ["work", false, {}],
  [
    "ask",
    true,
    { claudeCode: { ...raw, options: { tools: ["Read", "Glob", "Grep"], strictMcpConfig: true } } }
  ]
] as const)("Chrome の接続を使う範囲 %s %s", async (purpose, connected, expected) => {
  await host.dispose();
  const chromeConnected = vi.fn(() => connected);
  host = createEngineHost({ adapter, chromeConnected });
  host.listen((_, event) => events.push(event));
  await host.open({ ...start, engine: "claude_code", purpose });
  await prompt("meta");
  await until("ended");
  expect(events[0]).toMatchObject({ text: JSON.stringify(expected) });
  expect(chromeConnected).toHaveBeenCalledTimes(purpose === "work" ? 1 : 0);
});
it("Octree のカレンダーを使う作業では、エンジンが自分で持っているカレンダーを切る", async () => {
  const session = { ...start, octree_calendar: true };
  await host.open({ ...session, engine: "claude_code" });
  await prompt("meta");
  await until("ended");
  expect(events[0]).toMatchObject({
    text: JSON.stringify({
      claudeCode: {
        options: { disallowedTools: ["mcp__claude_ai_Google_Calendar"], allowedTools: ["mcp__octree"] }
      }
    })
  });
  expect(codexEnv(session, {}).CODEX_CONFIG).toMatch(/^{"apps\.connector_\w+\.enabled":false}$/);
  expect(codexEnv(start, {})).toEqual({});
});
it("仕分けでは読み取りの道具も渡さない", async () => {
  const run_id = "sort_test";
  await host.open({ ...start, run_id, engine: "claude_code", purpose: "ask", mcp: [] });
  await host.prompt(run_id, [{ type: "text", text: "meta" }]);
  await until("ended");
  expect(events[0]).toMatchObject({
    text: JSON.stringify({ claudeCode: { ...raw, options: { tools: [], strictMcpConfig: true } } })
  });
});

it("Antigravity は許可を会話のモードで渡し、何も返さずに終わったら失敗にする", async () => {
  await host.open({ ...start, engine: "antigravity", permission: "ask", instructions: "" });
  await prompt("stream");
  await until("ended");
  expect(JSON.parse((events[0] as { text: string }).text)).toMatchObject({ mode: "default", model: "large" });
  await prompt("silent");
  await until("ended", 2);
  expect(events.at(-1)).toEqual({ type: "ended", reason: "failed", error: "agent_unavailable" });
  await prompt("git status");
  await until("permission");
  await answer();
  await until("ended", 3);
  await host.close("run");
  await host.open({ ...start, engine: "antigravity", purpose: "ask", permission: "full" });
  await prompt("git status");
  await until("ended", 4);
  expect(events.at(-2)).toMatchObject({ text: "deny" });
});
it("Claude Code は後から届く名前と報告を取り、裏での起動を完了にしない", async () => {
  await host.open({ ...start, engine: "claude_code" });
  await prompt("agents");
  await until("ended");
  expect(events).toMatchObject([
    { type: "agent", id: "a", state: "working" },
    { type: "agent", id: "b", state: "working" },
    { type: "agent", id: "c", state: "working" },
    { id: "a", name: "Count lines" },
    { id: "b", tool: { kind: "read", status: "running" } },
    { id: "b", tool: { kind: "read", status: "completed" } },
    { type: "agent", id: "b", text: "Three lines" },
    { id: "a", state: "done", result: "Two lines" },
    { id: "c", state: "done", result: "Done" },
    { id: "c", name: "Late name" },
    { type: "ended", reason: "done" }
  ]);
  // 終わったものを、もう一度動かさない
  expect(events.filter((e) => e.type === "agent" && e.id === "c" && e.state)).toHaveLength(2);
});
it("Codex は親が終わっても再び動く子を待ち、孫は許可だけ、知らない会話は取り下げる", async () => {
  await host.open(start);
  await prompt("children");
  await until("permission");
  expect(events.at(-1)).toMatchObject({ kind: "file_change", detail: "child" });
  expect(events.filter((e) => e.type === "text")).toMatchObject([{ text: "withdrawn" }]);
  expect(events.some((e) => e.type === "ended" || e.type === "tool")).toBe(false);
  expect(
    events.filter((e) => e.type === "agent" && e.state).map((e) => e.type === "agent" && [e.id, e.state])
  ).toEqual([
    ["child", "working"],
    ["second", "working"],
    ["child", "done"],
    ["child", "working"],
    ["second", "failed"]
  ]);
  const children = events.filter((e) => e.type === "agent");
  expect(children.filter((e) => e.tool)).toMatchObject([{ id: "child", tool: { paths: ["child"] } }]);
  expect(children.map((e) => e.text).join("")).toBe("child[redacted]");
  const p = events.find((e) => e.type === "permission")!;
  await host.answer("run", p.permission_id, "allow_once");
  await until("permission", 2);
  expect(events.at(-1)).toMatchObject({ kind: "file_change", detail: "grandchild" });
  await answer();
  await until("ended");
  expect(events.slice(-2)).toMatchObject([
    { id: "child", state: "done" },
    { type: "ended", reason: "done" }
  ]);
  await host.close("run");
  await host.open({ ...start, purpose: "ask" });
  await prompt("subagents");
  await until("ended", 2);
  expect(events.at(-2)).toMatchObject({ text: "false" });
});
it("Codex の子は動いているあいだだけ待つ。次の頼みでも名前を覚えていて、文の途中の名前で鍵を漏らさない", async () => {
  await host.open(start);
  await prompt("child:1");
  await until("ended");
  const agents = () => events.flatMap((e) => (e.type === "agent" ? [[e.name, e.state]] : []));
  expect(agents().filter(([, state]) => state)).toEqual([
    ["Read", "working"],
    ["Read more", "done"]
  ]);
  expect(events.map((e) => (e.type === "agent" ? (e.text ?? "") : "")).join("")).toBe("val=[redacted]!");
  // 終わったあとに届いた付け足しを、動いていると取り違えない
  events.length = 0;
  await prompt("child:2");
  await until("ended");
  expect(events).toHaveLength(1);
  await prompt("child:3");
  await until("ended", 2);
  expect(agents()).toEqual([
    ["Read more", "working"],
    ["Read more", "stopped"]
  ]);
});
it("Codex の子を待っている途中も、止めたら確認を取り下げてすぐ終わる", async () => {
  await host.open(start);
  await prompt("children");
  await until("permission");
  await host.cancel("run");
  expect(events.slice(-2)).toMatchObject([
    { type: "permission_withdrawn" },
    { type: "ended", reason: "cancelled" }
  ]);
});
