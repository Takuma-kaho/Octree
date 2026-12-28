import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { RequestPermissionRequest, SessionUpdate } from "@agentclientprotocol/sdk/unstable";
import { TurnEvents } from "../../app/main/engines/events";
import { GrokTools, grokArgs, readGrokUsage } from "../../app/main/engines/grok";
import { discovered, signInUrl } from "../../app/main/engines/provider-cli";
import type { SessionStart } from "../../app/main/engines/types";

let cwd: string, tools: GrokTools, turn: TurnEvents;
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "octree-grok-"));
  tools = new GrokTools(cwd);
  turn = new TurnEvents();
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));
// 本物の Grok 2.0.25 が送ってきた形
const meta = (name: string) => ({ "x.ai/tool": { version: 1, name } });
function send(update: object) {
  const read = tools.update({ toolCallId: "1", ...update } as SessionUpdate);
  return read && turn.update(read);
}
const started = (update: object) => send({ sessionUpdate: "tool_call_update", ...update });
const done = (update: object) => started({ status: "completed", ...update });

it("4段階の許可を起動のときに渡し、相談と調査ではいちばん厳しくする", () => {
  const mode = (permission: SessionStart["permission"], purpose: SessionStart["purpose"] = "work") =>
    grokArgs({ permission, purpose } as SessionStart)[1];
  expect((["ask", "edits", "auto", "full"] as const).map((p) => mode(p))).toEqual([
    "default",
    "acceptEdits",
    "auto",
    "bypassPermissions"
  ]);
  expect(mode("full", "ask")).toBe("default");
  expect(grokArgs()).toEqual(["--permission-mode", "default", "agent", "stdio"]);
});
it("変えたところだけの知らせから、ファイル全体の違いを組み立てる", () => {
  const path = join(cwd, "a.txt");
  const edit = (old_line: number, new_line: number) => ({
    old_string: "two",
    old_line,
    new_string: "2\n2b",
    new_line,
    line_prefix: ""
  });
  const content = [{ type: "diff", path: "a.txt", oldText: "two", newText: "2\n2b" }];
  const update = {
    content,
    rawOutput: { EditsApplied: { absolute_path: path, edits: { details: [edit(2, 2), edit(4, 5)] } } }
  };
  writeFileSync(path, "one\ntwo\nthree\ntwo\n");
  // 書く前の違いは、まだ成果物にしない
  expect(started({ kind: "edit", content, locations: [{ path: "a.txt" }] })).toMatchObject({
    tool: { diffs: [], paths: [path] }
  });
  writeFileSync(path, "one\n2\n2b\nthree\n2\n2b\n");
  expect(done(update)).toMatchObject({
    tool: {
      status: "completed",
      paths: [path],
      diffs: [{ path, old_text: "one\ntwo\nthree\ntwo\n", new_text: "one\n2\n2b\nthree\n2\n2b\n" }]
    }
  });
  // もう書き換わっていたら、届いた分だけを見せる
  writeFileSync(path, "changed\n");
  expect(done(update)).toMatchObject({ tool: { diffs: [{ path, old_text: "two", new_text: "2\n2b" }] } });
});
it("コマンドの終わりの番号は、終わるまで出さない", () => {
  const input = { variant: "Bash", command: "exit 3", description: "Try" };
  // 種類の決まる前の知らせは飛ばす
  expect(send({ sessionUpdate: "tool_call", title: "run_terminal_command", rawInput: input })).toBeNull();
  started({
    kind: "execute",
    rawInput: input,
    content: [{ type: "content", content: { type: "text", text: "Try" } }]
  });
  expect(
    started({ status: "in_progress", rawOutput: { type: "Bash", exit_code: 0, output: [] } })
  ).toMatchObject({
    tool: { status: "running", command: { line: "exit 3", output: "", exit_code: null } }
  });
  expect(
    done({
      kind: "execute",
      rawInput: input,
      rawOutput: { type: "Bash", exit_code: 3, output: [111, 107] },
      content: [{ type: "content", content: { type: "text", text: "ok\n" } }]
    })
  ).toMatchObject({ tool: { command: { line: "exit 3", output: "ok\n", exit_code: 3 } } });
});
it("MCP の道具をサーバーで見分け、Octree の道具・作業リスト・質問は記録に出さない", () => {
  const mcp = (tool_name: string) => ({
    toolCallId: tool_name,
    kind: "other",
    rawInput: { variant: "MCPTool", tool_name, tool_input: { q: 1 } },
    _meta: meta("use_tool")
  });
  expect(started(mcp("figma__get"))).toMatchObject({ tool: { title: "figma: get" } });
  expect(started(mcp("octree__ask_decision"))).toBeNull();
  for (const name of ["todo_write", "search_tool", "ask_user_question"])
    expect(started({ toolCallId: name, kind: "other", _meta: meta(name) })).toBeNull();
});
it("確認には書く前の違いを添え、許可の範囲を読みちがえない", () => {
  const content = [{ type: "diff", path: join(cwd, "a"), oldText: "a", newText: "b" }];
  started({ kind: "edit", content });
  const options = [
    { optionId: "always", kind: "allow_always", name: "Yes, and don't ask again for bash commands" },
    { optionId: "once", kind: "allow_once", name: "Yes" }
  ];
  const ask = (toolCall: object) =>
    tools.permission({
      sessionId: "s",
      options,
      toolCall: { toolCallId: "1", ...toolCall }
    } as RequestPermissionRequest);
  expect(ask({ kind: "edit" }).toolCall.content).toEqual(content);
  expect(ask({ kind: "execute" }).options.map((o) => o.name)).toEqual(["Always", "Yes"]);
  // 名前だけ似せた道具は、Octree の道具とみなさない
  expect(ask({ rawInput: { tool_name: "octree__ask_decision" } }).toolCall.name).toBeUndefined();
  // 消すのは、変更の許可に含めない
  expect(ask({ kind: "delete" }).toolCall.kind).toBe("other");
  expect(
    ask({ rawInput: { variant: "MCPTool", tool_name: "octree__ask_decision", tool_input: {} } }).toolCall.name
  ).toBe("mcp__octree__ask_decision");
});
it("使用量と契約を読み、サインインの前は空にする", () => {
  // 本物の無料の契約が返した形
  const free = {
    status: "ok",
    plan: "Free",
    period: null,
    usedPercent: 41.8,
    resetsAt: "2027-01-03T04:06:57Z",
    payAsYouGo: { mode: "disabled" },
    partialFailure: null
  };
  const resets_at = Date.parse("2027-01-03T04:06:57Z");
  expect(readGrokUsage(free)).toEqual({
    plan: "Free",
    usage: [{ window: "Until it resets", percent: 41, resets_at }]
  });
  expect(readGrokUsage({ ...free, period: "weekly", usedPercent: 99.9 }).usage).toEqual([
    { window: "P7D", percent: 99, resets_at }
  ]);
  // つないだまま聞いたとき
  expect(readGrokUsage({ ...free, resetsAt: undefined, resetsAtMs: resets_at }).usage).toEqual([
    { window: "Until it resets", percent: 41, resets_at }
  ]);
  for (const none of [null, { status: "modelEndpoint" }, "Error: Not signed in."])
    expect(readGrokUsage(none)).toEqual({ plan: null, usage: [] });
});
it("Grok の設定から MCP サーバーを見つける", () => {
  expect(
    discovered(
      "grok",
      JSON.stringify([
        { name: "demo", url: "https://mcp.example.com/mcp", enabled: true },
        { name: "local", command: "npx", args: ["-y", "tool@latest"], enabled: true },
        { name: "octree", url: "http://127.0.0.1:7425/mcp" }
      ])
    )
  ).toEqual([
    { name: "demo", address: "https://mcp.example.com/mcp", local: false },
    { name: "local", address: "npx -y tool@latest", local: true }
  ]);
});
it("サインインの住所は、最後まで届いてから、知っている相手だけを開く", () => {
  const url = "https://cursor.com/api/auth/login?redirect_uri=%2Fa%3Fb&force_authkit=1";
  const text = `Open this URL in a browser to sign in:\n\n  ${url}`;
  expect(signInUrl(text)).toBeNull();
  expect(signInUrl(text + "\n\nWaiting")).toBe(url);
  for (const other of ["https://evil.example/?cursor.com", "https://notcursor.com/a", "http://x.ai/a"])
    expect(signInUrl(`  ${other}\n`)).toBeNull();
});
