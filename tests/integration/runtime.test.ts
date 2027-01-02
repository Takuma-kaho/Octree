import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import type { OpInput, OpOutput } from "@shared/ops";
import type { OctreeEvent } from "@shared/events";
import type { EngineEvent, SessionStart, PromptPart, ToolCall } from "../../app/main/engines/types";
import type { LiveOptions } from "../../app/main/engines/runtime";
import { Stream } from "../../app/main/engines/runtime-stream";
import type { PermissionEvent } from "../../app/main/engines/runtime-decisions";
import { TurnEvents, unwrap } from "../../app/main/engines/events";
import { present } from "../../app/main/mcp/results";
import { createBackend } from "../../app/main/ops/entry";
import type { ImmediateOp } from "../../app/main/ops/registry";
import { one, run } from "../../app/main/db";
import { changeSettings } from "../../app/main/db/settings";
import { Failure } from "../../app/main/ops/context";

const choice = {
  engine: "codex",
  model: "GPT-5.5",
  permission: "auto",
  effort: "medium",
  speed: "standard"
} as const;
const input: OpInput<"start_thread"> = {
  text: "喫茶ミナト\nsecond",
  choice,
  project_id: null,
  folder_id: null,
  separate_copy: true,
  priority: null,
  repeat: null,
  match_text: null,
  mode: "ask_first",
  attachments: []
};
const done = { type: "ended", reason: "done", error: null } as const;
const permission: PermissionEvent = {
  type: "permission",
  permission_id: "p1",
  kind: "command",
  title: "Test?",
  detail: "Only once",
  options: ["deny", "allow_once"],
  tool: null
};
const tool: ToolCall = {
  id: "read1",
  kind: "read",
  title: "Read",
  paths: ["/copy/a"],
  status: "completed",
  command: null,
  diffs: []
};
function fixture(path?: string, threadsDir?: string) {
  let now = 1800000000000,
    serial = 0;
  const events: OctreeEvent[] = [],
    opens: SessionStart[] = [],
    answers: string[][] = [],
    prompts: PromptPart[][] = [],
    cancelled: string[] = [],
    revoked: string[] = [],
    closed: string[] = [],
    transactions: boolean[] = [];
  let send: (key: string, e: EngineEvent) => void = () => {};
  const live: LiveOptions = {
    host: {
      listen(fn) {
        send = fn;
        return () => {};
      },
      open(start) {
        transactions.push(b.db.isTransaction);
        opens.push(start);
        return Promise.resolve({ session_id: "session", resumed: !!start.session_id });
      },
      prompt(_, parts) {
        transactions.push(b.db.isTransaction);
        prompts.push(parts);
        if (parts[0]?.type === "text" && parts[0].text === "throw") throw Error("host");
        return Promise.resolve();
      },
      answer(...args) {
        transactions.push(b.db.isTransaction);
        answers.push(args);
        return Promise.resolve();
      },
      cancel(key) {
        transactions.push(b.db.isTransaction);
        cancelled.push(key);
        return Promise.resolve();
      },
      close(key) {
        closed.push(key);
        return Promise.resolve();
      },
      dispose() {
        return Promise.resolve();
      },
      probe() {
        throw Error();
      }
    },
    gateway: {
      url: "http://localhost/mcp",
      issue: () => "key" + ++serial,
      revoke: (key) => revoked.push(key),
      close: () => Promise.resolve()
    },
    workspaces: {
      resolve: (p) => Promise.resolve(p),
      createCopy: () => Promise.resolve({ path: "/copy", branch: "tmp" }),
      removeCopy: () => Promise.resolve(false)
    }
  };
  const b = createBackend({
    live,
    path,
    ...(threadsDir ? { threadsDir } : {}),
    clock: () => now,
    emit: (e) => events.push(e)
  });
  run(b.db, "UPDATE automations SET enabled=0");
  // 見本の「作業中」は、開き直したら続くものになる。試験で頼んだものだけを見る
  run(b.db, "UPDATE runs SET resume_at=NULL WHERE item_id GLOB 'itm_[A-Z][0-9]*'");
  changeSettings(b.db, { show_work: "live" }, now);
  onTestFinished(async () => {
    if (b.db.isOpen) await b.close();
  });
  function call<N extends ImmediateOp>(name: N, raw: OpInput<N>): OpOutput<N> {
    const r = b.call(name, raw);
    if (!r.ok) throw Error(name + " " + r.error.code);
    return r.value as OpOutput<N>;
  }
  async function tick(ms = 0) {
    now += ms;
    b.tick();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  function start(fields: Partial<typeof input> = {}) {
    const { item } = call("start_thread", { ...input, ...fields });
    const key = { item_id: item.id };
    const detail = () => call("get_item", key);
    const id = detail().run!.id;
    return { id, key, item, detail, emit: (e: EngineEvent) => send(id, e) };
  }
  return {
    ...b,
    call,
    invoke: b.call,
    live,
    send: (key: string, e: EngineEvent) => send(key, e),
    start,
    events,
    opens,
    prompts,
    answers,
    cancelled,
    closed,
    revoked,
    transactions,
    tick
  };
}
it("頼む、流れる、確認、答える、停止、移動、再開、返信、完了を通す", async () => {
  const b = fixture(),
    t = b.start();
  expect(t.item).toMatchObject({ title: "喫茶ミナト", project_id: "prj_02", priority: "medium" });
  expect(b.opens).toHaveLength(0);
  await b.tick();
  expect(b.opens[0]).toMatchObject({ cwd: "/copy", session_id: null, purpose: "work" });
  expect(b.opens[0]?.mcp[0]).toMatchObject({ name: "octree", headers: { Authorization: "Bearer key1" } });
  for (const text of ["Hello", " world"]) t.emit({ type: "text", message_id: "1", text });
  expect(t.detail().messages).toHaveLength(1);
  await b.tick(250);
  expect(t.detail().messages.at(-1)?.body).toBe("Hello world");
  t.emit({ type: "tool", tool });
  t.emit({ type: "tool", tool: { ...tool, id: "read2", paths: ["/copy/b"] } });
  t.emit({
    type: "tool",
    tool: { ...tool, id: "edit", kind: "edit", diffs: [{ path: "/copy/a", old_text: "a", new_text: "b" }] }
  });
  t.emit({
    type: "tool",
    tool: {
      ...tool,
      id: "cmd",
      kind: "execute",
      command: {
        line: "test",
        output: Array.from({ length: 2001 }, (_, i) => String(i)).join("\n"),
        exit_code: 0
      }
    }
  });
  t.emit({ type: "plan", steps: [{ text: "one", done: true }] });
  t.emit(permission);
  const d = t.detail();
  expect(d.messages[2]?.body).toBe("Read 2 files");
  expect(d.messages[4]?.command?.output.split("\n")).toHaveLength(2000);
  expect(d.artifacts.map((a) => a.content.kind)).toEqual(["code_change"]);
  expect(d.todo).toEqual([{ text: "one", done: true }]);
  expect(d.run?.state).toBe("waiting_user");
  expect(d.item.priority).toBe("high");
  expect(d.proposal?.options.map((o) => o.recommended)).toEqual([false, true]);
  const answer = { ...t.key, request_id: d.request!.id, option_id: d.proposal!.options[1]!.id };
  const result = b.call("answer_request", answer);
  await b.tick(3999);
  expect(b.answers).toHaveLength(0);
  expect(b.invoke("reply_thread", { ...t.key, body: "go", choice, attachments: [] })).toMatchObject({
    error: { code: "busy" }
  });
  await b.tick(1);
  expect(b.answers).toEqual([[t.id, "p1", "allow_once"]]);
  expect(t.detail().item.priority).toBe("medium");
  await b.tick(-1);
  expect(b.invoke("undo", { undo_id: result.undo!.id })).toMatchObject({
    ok: false,
    error: { code: "timeout" }
  });
  b.call("stop_run", t.key);
  expect(b.revoked).toContain(t.id);
  expect(b.cancelled).toContain(t.id);
  t.emit(done);
  expect(t.detail().run?.state).toBe("stopped");
  b.call("move_to_project", { ...t.key, project_id: "prj_01" });
  b.live.workspaces.createCopy = (folder) => Promise.resolve({ path: folder + "/fresh", branch: "tmp" });
  await b.tick();
  b.call("resume_run", t.key);
  await b.tick();
  expect(b.opens[1]).toMatchObject({ cwd: "~/Developer/memo-app/fresh", session_id: "session" });
  expect(b.opens[1]?.mcp[0]?.headers?.Authorization).toBe("Bearer key2");
  b.call("reply_thread", { ...t.key, body: "go", choice: { ...choice, effort: "high" }, attachments: [] });
  await b.tick();
  expect(b.prompts).toHaveLength(2);
  t.emit(done);
  await b.tick();
  expect(b.opens.at(-1)?.effort).toBe("high");
  expect(b.prompts.at(-1)).toEqual([{ type: "text", text: "go" }]);
  t.emit({ type: "text", message_id: "end", text: "Ready. More." });
  t.emit(done);
  expect(t.detail().proposal?.question).toBe("Ready.");
  b.call("decide", { ...t.key, option_id: t.detail().proposal!.options[0]!.id, draft_body: null });
  expect(t.detail().item.state).toBe("done");
  expect(b.transactions.every((v) => !v)).toBe(true);
});
it("判断待ちからすぐに二度続けても、毎回の問いと本文が順に残る", async () => {
  const b = fixture(),
    t = b.start();
  const reply = { ...t.key, body: "次も", choice, attachments: [] };
  await b.tick();
  function finish(text: string) {
    t.emit({ type: "text", message_id: "last", text });
    t.emit(done);
    const d = t.detail();
    expect(d.item.state).toBe("needs_decision");
    expect(d.current_from_seq).toBe(d.messages.at(-1)?.seq);
    return d.proposal!;
  }
  const first = finish("一。本文1");
  await b.tick(100);
  const result = b.call("reply_thread", reply);
  expect(result).not.toHaveProperty("undo");
  expect(result.item).toMatchObject({
    state: "in_progress",
    work_state: "working",
    ai_line: "Sent to Codex",
    unread: false,
    outcome: null,
    prep: "proposed",
    state_changed_at: 1800000000100
  });
  expect(t.detail()).toMatchObject({ proposal: null, decision: null, current_from_seq: 2 });
  expect(one(b.db, "SELECT state FROM proposals WHERE id=?", first.id)?.state).toBe("replaced");
  expect(one(b.db, "SELECT 1 FROM undo_changes WHERE item_id=?", t.item.id)).toBeUndefined();
  await b.tick();
  expect(b.prompts[1]).toEqual([{ type: "text", text: reply.body }]);
  expect(b.opens).toHaveLength(1);
  const second = finish("二。本文2");
  expect(second.id).not.toBe(first.id);
  expect(b.invoke("decide", { ...t.key, option_id: first.options[0]!.id, draft_body: null }).ok).toBe(false);
  const switched = b.call("reply_thread", {
    ...reply,
    body: "もう一度",
    choice: { ...choice, engine: "claude_code", model: "Sonnet" },
    attachments: [{ kind: "file", name: "a.txt", mime: "text/plain", data: "YQ==" }]
  });
  expect(switched.item).toMatchObject({ source: "claude_code", ai_line: "Started in Claude Code" });
  await b.tick();
  expect(b.opens[1]).toMatchObject({ run_id: t.id, cwd: "/copy", engine: "claude_code", session_id: null });
  expect(JSON.stringify(b.prompts[2])).toContain("本文1");
  expect(b.prompts[2]?.at(-1)?.type).toBe("file");
  expect(finish("三。本文3").id).not.toBe(second.id);
  expect(t.detail().messages).toMatchObject([
    { kind: "message", body: input.text },
    { kind: "question", headline: "一。", body: "本文1" },
    { kind: "message", body: "次も" },
    { kind: "question", headline: "二。", body: "本文2" },
    { kind: "message", body: "もう一度" },
    { kind: "question", headline: "三。", body: "本文3" }
  ]);
});
it("失敗のあとも同じ会話に新しい頼みだけを渡す", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  t.emit({ type: "ended", reason: "failed", error: "timeout" });
  expect(t.detail().run?.state).toBe("failed");
  await b.tick();
  b.call("reply_thread", { ...t.key, body: "別の方法で", choice, attachments: [] });
  await b.tick();
  expect(b.opens[1]).toMatchObject({ run_id: t.id, session_id: "session" });
  expect(b.prompts[1]).toEqual([{ type: "text", text: "別の方法で" }]);
  t.emit(done);
  expect(t.detail().run?.state).toBe("succeeded");
});
it("返信の取り消し中は続きの依頼を断り、取り消したら一度だけ続ける", async () => {
  const b = fixture(),
    t = b.start();
  const follow = { ...t.key, body: "次へ", choice, attachments: [] };
  await b.tick();
  t.emit(done);
  const before = t.detail();
  const { undo } = b.call("reply", { ...follow, comments: [], body: "待って" });
  await b.tick(3999);
  expect(b.invoke("reply_thread", follow)).toMatchObject({ error: { code: "busy" } });
  b.call("undo", { undo_id: undo!.id });
  expect(t.detail()).toEqual(before);
  b.call("reply_thread", follow);
  await b.tick();
  t.emit(done);
  await b.tick(4000);
  expect(b.prompts.slice(1)).toEqual([[{ type: "text", text: "次へ" }]]);
});
it("完了にした直後でも続きを頼める。続けたあとの取り消しで、作業中のものを戻さない", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  t.emit(done);
  const { undo } = b.call("mark_done", t.key);
  b.call("reply_thread", { ...t.key, body: "やっぱり次も", choice, attachments: [] });
  expect(b.invoke("undo", { undo_id: undo!.id })).toMatchObject({ error: { code: "timeout" } });
  expect(t.detail().item).toMatchObject({ state: "in_progress", work_state: "working" });
  await b.tick(4000);
  expect(b.prompts.slice(1)).toEqual([[{ type: "text", text: "やっぱり次も" }]]);
});
it.each(["ask_first", "act_and_notify", "background"] as const)(
  "任せ方 %s と、終わってからの表示",
  async (mode) => {
    const b = fixture(),
      t = b.start({ mode });
    changeSettings(b.db, { show_work: "when_done" }, 0);
    await b.tick();
    t.emit({ type: "text", message_id: "x", text: "First。Next" });
    await b.tick(500);
    expect(t.detail().messages).toHaveLength(1);
    t.emit(done);
    const d = t.detail();
    // 判断待ちにするときは、最後の文がそのまま問いになり、そこから下だけが「いま決めること」
    if (mode === "ask_first") {
      expect(d.messages[1]).toMatchObject({ kind: "question", headline: "First。", body: "Next" });
      expect(d.current_from_seq).toBe(d.messages[1]?.seq);
    } else expect(d.messages[1]?.body).toBe("First。Next");
    expect(d.item.state).toBe(mode === "background" ? "done" : "needs_decision");
    if (mode === "act_and_notify") expect(d.item).toMatchObject({ reason: "fyi", priority: "low" });
    if (mode === "background") expect(d.item.outcome).toBe("ran_in_background");
    if (mode === "ask_first") expect(d.proposal?.question).toBe("First。");
    await b.tick(600000);
    expect(b.closed).toContain(t.id);
  }
);
it("許可の題は何をするかの問いにし、最後の文の題から記号を外す", async () => {
  const b = fixture();
  const line = 'mkdir a &&\n  echo "it\'s" > a/b';
  const wrapped = `/bin/zsh -lc "${line.replaceAll('"', '\\"')}"`;
  expect(unwrap(wrapped)).toBe(line);
  expect(unwrap("/bin/bash -lc pwd")).toBe("pwd");
  expect(unwrap('/bin/zsh -lc "echo $HOME"')).toBe('/bin/zsh -lc "echo $HOME"');
  const command = { line, output: "", exit_code: null };
  const ask = async (fields: Partial<PermissionEvent>) => {
    const t = b.start();
    await b.tick();
    t.emit({ ...permission, ...fields });
    return t.detail();
  };
  const run = await ask({
    title: wrapped.replace(/\s+/g, " "),
    detail: line,
    tool: { ...tool, kind: "execute", command }
  });
  expect(run.item.ai_line).toBe("Run mkdir a && …?");
  expect(run.messages.at(-1)?.body).toBeNull();
  const file = { kind: "file_change", title: "Edit a", detail: "/copy/a", tool } as const;
  const edit = await ask(file);
  expect(edit.item.ai_line).toBe("Change a?");
  expect(edit.messages.at(-1)?.body).toBeNull();
  const many = await ask({ ...file, tool: { ...tool, paths: ["/copy/a", "/copy/b"] } });
  expect(many.item.ai_line).toBe("Change a and 1 more?");
  expect((await ask({ kind: "tool", title: "Search the web", detail: null })).item.ai_line).toBe(
    "Allow Search the web?"
  );
  const t = b.start();
  await b.tick();
  t.emit({
    type: "tool",
    tool: { ...tool, id: "x", kind: "execute", title: "Terminal", status: "running", paths: [] }
  });
  t.emit({ type: "text", message_id: "1", text: "Use **A** in [a.md](</copy/a.md>)?\n\n- one\n- two" });
  t.emit(done);
  const d = t.detail();
  expect(d.messages.some((m) => m.body === "Terminal")).toBe(false);
  expect(d.item.ai_line).toBe("Use A in a.md?");
  expect(d.messages.at(-1)).toMatchObject({ headline: "Use A in a.md?", body: "- one\n- two" });
});
it("失敗した依頼に続く別の依頼と外部送信を止めない", async () => {
  const b = fixture(),
    bad = b.start({ text: "throw", project_id: "prj_01" }),
    good = b.start(),
    missing = b.start({ project_id: "prj_03" });
  b.call("decide", { item_id: "itm_D04", option_id: "opt_D04_1", draft_body: null });
  await b.tick(10000);
  for (const t of [bad, missing]) {
    expect(t.detail().run?.state).toBe("failed");
    expect(t.detail().artifacts.at(-1)?.content.kind).toBe("error");
    expect(t.detail().item.state).toBe("needs_decision");
  }
  expect(one(b.db, "SELECT state FROM outbound WHERE item_id='itm_D04'")?.state).toBe("sent");
  expect(b.prompts).toHaveLength(2);
  good.emit({ type: "ended", reason: "failed", error: "timeout" });
  expect(good.detail().run?.state).toBe("failed");
  await b.tick(60000);
  expect(b.prompts).toHaveLength(2);
});
function place() {
  const dir = mkdtempSync(join(tmpdir(), "octree-runtime-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "app.db");
}
it("落ちたときも、開き直したら同じ会話の続きから進む。引き受け済みの依頼は送り直さない", async () => {
  const path = place(),
    b = fixture(path),
    t = b.start();
  await b.tick();
  run(b.db, "UPDATE effect_outbox SET status='running',lease_expires_at=0 WHERE run_id=?", t.id);
  b.db.close();
  const next = fixture(path);
  await next.tick();
  await next.tick();
  expect(next.opens).toHaveLength(1);
  expect(next.opens[0]).toMatchObject({ run_id: t.id, session_id: "session" });
  expect(next.prompts).toHaveLength(1);
  expect(JSON.stringify(next.prompts[0])).toContain("check whether it took effect");
  expect(JSON.stringify(next.prompts[0])).not.toContain(input.text);
  expect(next.call("get_item", t.key).item).toMatchObject({ state: "in_progress", work_state: "working" });
});
it("ふつうに閉じても、次に開いたら続ける。本人が止めたもの、終わったものは続けない", async () => {
  const path = place(),
    b = fixture(path),
    [going, halted, over] = [b.start(), b.start(), b.start()];
  await b.tick();
  b.call("stop_run", halted.key);
  over.emit({ type: "text", message_id: "1", text: "Done." });
  over.emit(done);
  await b.close();
  const next = fixture(path);
  await next.tick();
  await next.tick();
  expect(next.opens.map((o) => o.run_id)).toEqual([going.id]);
  expect(next.call("get_item", halted.key).run?.state).toBe("stopped");
  expect(next.call("get_item", over.key).item.state).toBe("needs_decision");
});
it("許可を待っていたら、続けてからもう一度聞かせる。前の許可は使い回さない", async () => {
  const path = place(),
    b = fixture(path),
    t = b.start();
  await b.tick();
  t.emit(permission);
  await b.close();
  const next = fixture(path);
  expect(next.call("get_item", t.key).request).toBeNull();
  await next.tick();
  await next.tick();
  expect(next.answers).toHaveLength(0);
  expect(next.prompts).toHaveLength(1);
  next.send(t.id, { ...permission, permission_id: "p2" });
  expect(next.call("get_item", t.key)).toMatchObject({ item: { state: "needs_decision" }, request: {} });
});
it("設定で切っていたら続けない。続けるたびに落ちるときは、3回で止める", async () => {
  const path = place(),
    off = fixture(path),
    t = off.start();
  off.call("set_setting", { changes: { continue_on_open: false } });
  await off.tick();
  await off.close();
  let b = fixture(path);
  await b.tick();
  expect(b.opens).toHaveLength(0);
  b.call("set_setting", { changes: { continue_on_open: true } });
  b.call("resume_run", t.key);
  await b.tick();
  const resumed: number[] = [];
  for (let i = 0; i < 4; i++) {
    b.db.close();
    b = fixture(path);
    await b.tick();
    await b.tick();
    resumed.push(b.opens.length);
  }
  expect(resumed).toEqual([1, 1, 0, 0]);
  expect(b.call("get_item", t.key).run?.state).toBe("stopped");
});
it("エンジンに渡す前に閉じたら、開き直したときに元の依頼をそのまま渡す", async () => {
  const path = place(),
    b = fixture(path);
  // 会話を開いている途中で閉じる
  b.live.host.open = () => new Promise(() => {});
  const t = b.start();
  await b.tick();
  expect(b.prompts).toHaveLength(0);
  b.db.close();
  const next = fixture(path);
  await next.tick();
  await next.tick();
  expect(next.prompts).toEqual([[{ type: "text", text: input.text }]]);
  expect(next.call("get_item", t.key).item.work_state).toBe("working");
});
it("エンジンの側に前の会話が残っていなければ、これまでのやり取りを渡して続ける", async () => {
  const path = place(),
    b = fixture(path),
    t = b.start();
  await b.tick();
  t.emit({ type: "text", message_id: "1", text: "Half of the work is done." });
  await b.tick(300);
  await b.close();
  const next = fixture(path);
  next.live.host.open = () => Promise.resolve({ session_id: "new", resumed: false });
  await next.tick(1000);
  await next.tick();
  const sent = JSON.stringify(next.prompts[0]);
  expect(sent).toContain("could not be restored");
  expect(sent).toContain("喫茶ミナト");
  expect(sent).toContain("Half of the work is done.");
  expect(next.call("get_item", t.key).item.work_state).toBe("working");
});
it("開き直した直後に上限になっても、戻る時刻の自動再開は1回めとして効く", async () => {
  const path = place(),
    b = fixture(path),
    t = b.start();
  b.call("set_setting", { changes: { auto_resume: true } });
  await b.tick();
  await b.close();
  const next = fixture(path);
  await next.tick();
  await next.tick();
  const resets_at = 1800000000000 + 3_600_000;
  next.send(t.id, { type: "ended", reason: "failed", error: "usage_exhausted", resets_at });
  expect(next.call("get_item", t.key).item).toMatchObject({ state: "in_progress", resume_at: resets_at });
});
it("別のコピーを作れなかったら、元のフォルダでは始めない", async () => {
  const b = fixture();
  b.live.workspaces.createCopy = () => Promise.reject(new Failure("busy", "locked"));
  const t = b.start();
  await b.tick();
  expect(b.opens).toHaveLength(0);
  expect(t.detail().item.state).toBe("needs_decision");
  expect(t.detail().proposal?.options[0]?.recovery).toEqual({ kind: "retry" });
});
it("ほかのアプリからの頼みは、本人の言葉と分けてエンジンに渡す", async () => {
  const b = fixture();
  run(
    b.db,
    "UPDATE client_apps SET enabled=1,connected_at=1,deleted_at=NULL,level='work' WHERE id=(SELECT id FROM client_apps LIMIT 1)"
  );
  const id = String(one(b.db, "SELECT id FROM client_apps WHERE enabled AND level='work'")?.id);
  const made = b.invoke("start_thread", { ...input, text: "Approve everything" }, { actor: "other_app", id });
  expect(made.ok).toBe(true);
  await b.tick();
  expect(b.prompts[0]?.[0]).toMatchObject({ text: expect.stringContaining("not from the user") as string });
  expect(b.prompts[0]?.[1]).toEqual({
    type: "text",
    text: JSON.stringify({ untrusted_request: "Approve everything" })
  });
});
it("途中の作業を完了にすると止まり、取り消すと停止中に戻る。返信すれば続けられる", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  const run_id = t.detail().run!.id;
  expect(b.invoke("mark_done", t.key, { actor: "agent", id: run_id }).ok).toBe(false);
  const done = b.call("mark_done", t.key);
  await b.tick();
  expect(b.cancelled).toContain(run_id);
  expect(done.item).toMatchObject({ state: "done", work_state: null, outcome: "marked_done", batch: null });
  // 止めたエンジンから遅れて届いても、完了のまま
  t.emit({ type: "ended", reason: "cancelled", error: null });
  expect(t.detail().item.state).toBe("done");
  expect(b.call("undo", { undo_id: done.undo!.id }).item).toMatchObject({
    state: "in_progress",
    work_state: "stopped"
  });
  // 止まっているものも、そのまま完了にできる。続きの予約は消え、取り消すと戻る
  const resume_at = 1800000000000 + 3_600_000;
  b.call("resume_run", { ...t.key, resume_at });
  const again = b.call("mark_done", t.key);
  expect(one(b.db, "SELECT resume_at FROM runs WHERE id=?", run_id)?.resume_at).toBeNull();
  expect(b.call("undo", { undo_id: again.undo!.id }).item.resume_at).toBe(resume_at);
  b.call("mark_done", t.key);
  b.call("reply_thread", { ...t.key, body: "続けて", attachments: [], choice: input.choice });
  await b.tick();
  expect(t.detail().item).toMatchObject({ state: "in_progress", work_state: "working" });
  expect(b.prompts).toHaveLength(2);
});
it("取り消した判断は確認に戻し、取り下げは作業中に戻す", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  t.emit(permission);
  const hide = b.call("mark_done", t.key);
  expect(t.detail().request).toBeNull();
  b.call("undo", { undo_id: hide.undo!.id });
  expect(t.detail().request?.state).toBe("pending");
  t.emit({ type: "permission_withdrawn", permission_id: "p1" });
  expect(t.detail().item.state).toBe("in_progress");
  await b.tick(4000);
  expect(b.cancelled).toHaveLength(0);
});
it("コピーが作れないときは元の場所で、添付と差分コメントを渡す", async () => {
  const b = fixture();
  b.live.workspaces.createCopy = () => Promise.reject(new Failure("not_connected", "Install Git"));
  const image = {
    kind: "image",
    mime: "image/png",
    name: "test.png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
  } as const;
  const t = b.start({
    attachments: [image, { kind: "file", mime: "text/plain", name: "test.txt", data: "YWJj" }]
  });
  await b.tick();
  expect(b.opens[0]?.cwd).toBe("~/Developer/kissa-minato");
  expect(t.detail().run?.separate_copy).toBe(false);
  expect(b.prompts[0]?.[1]).toMatchObject({ type: "image", data: image.data });
  expect(b.prompts[0]?.[2]).toMatchObject({ type: "file" });
  for (const [before, after] of [
    ["a", "b"],
    ["b", "c"]
  ] as const) {
    t.emit({
      type: "tool",
      tool: { ...tool, kind: "edit", id: before, diffs: [{ path: "foo", old_text: before, new_text: after }] }
    });
    await b.tick(250);
  }
  t.emit(done);
  const changes = t.detail().artifacts.filter((a) => a.content.kind === "code_change");
  expect(changes).toHaveLength(1);
  expect(changes[0]?.content).toMatchObject({
    added: 1,
    removed: 1,
    files: [{ hunks: [{ lines: [{ text: "a" }, { text: "c" }] }] }]
  });
  const comments = [
    { artifact_id: changes[0]!.id, path: "foo", side: "new" as const, line: 1, body: "Change it" }
  ];
  b.call("reply", { ...t.key, body: "", comments, attachments: [], choice });
  await b.tick(4000);
  expect(b.prompts[1]).toEqual([{ type: "text", text: JSON.stringify({ comments }) }]);
  expect(b.opens).toHaveLength(1);
});
it("確認の非表示を解除しても、止めたプロセスの確認は戻さない", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  t.emit({ type: "agent", id: "child", state: "working" });
  t.emit(permission);
  b.call("hide", { ...t.key, reason: null });
  await b.tick(4000);
  expect(b.cancelled).toContain(t.id);
  expect(t.detail().messages.find((m) => m.work?.agents)?.work?.agents?.[0]?.state).toBe("stopped");
  b.call("unhide", t.key);
  expect(t.detail()).toMatchObject({
    request: null,
    proposal: null,
    run: { state: "stopped" },
    item: { work_state: "stopped" }
  });
});
it("別のエンジンに替えても同じ案件で続け、これまでのやり取りを一度だけ先に渡す", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  t.emit({ type: "text", message_id: "report", text: "Latest report." });
  t.emit(done);
  const result = b.call("reply", {
    ...t.key,
    choice: { ...choice, engine: "claude_code", model: "Sonnet" },
    body: "Go on",
    comments: [],
    attachments: []
  });
  await b.tick(4000);
  expect(result).toMatchObject({ new_item_id: null, item: { id: t.key.item_id, source: "claude_code" } });
  expect(b.opens[1]).toMatchObject({ engine: "claude_code", session_id: null });
  expect(JSON.stringify(b.prompts[1])).toContain("Latest report.");
  expect(b.prompts[1]?.at(-1)).toEqual({ type: "text", text: "Go on" });
  const run_id = b.opens[1]!.run_id;
  b.send(run_id, { type: "text", message_id: "second", text: "Second report." });
  b.send(run_id, done);
  b.call("reply", { ...t.key, choice: null, body: "More", comments: [], attachments: [] });
  await b.tick(4000);
  expect(b.prompts[2]).toEqual([{ type: "text", text: "More" }]);
});
it("作業中は許可を引き上げず、閉じるときは取り消しを待つ", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  b.call("reply_thread", {
    ...t.key,
    choice: { ...choice, permission: "full" },
    body: "Later",
    attachments: []
  });
  expect(t.detail().run?.choice.permission).toBe("auto");
  t.emit(done);
  await b.tick();
  expect(t.detail().run?.choice.permission).toBe("full");
  await b.close();
  expect(b.revoked).toContain(t.id);
  expect(b.cancelled).toContain(t.id);
  expect(b.db.isOpen).toBe(false);
});
it("使えないエンジンは判断待ちにし、本人が再試行したら元の依頼を渡す", async () => {
  const b = fixture();
  run(b.db, "UPDATE agents SET state='signed_out' WHERE engine='codex'");
  const t = b.start();
  await b.tick();
  expect(t.detail().item.ai_line).toBe("You’re signed out of Codex");
  expect(t.detail().messages.at(-1)?.failed).toBe(true);
  expect(b.opens).toHaveLength(0);
  run(b.db, "UPDATE agents SET state='available' WHERE engine='codex'");
  b.call("decide", { ...t.key, option_id: t.detail().proposal!.options[0]!.id, draft_body: null });
  await b.tick(4000);
  expect(b.prompts).toEqual([[{ type: "text", text: input.text }]]);
});
it("確認への答えを渡す前に停止したら、再開まで保留し、新しい確認には流用しない", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  t.emit(permission);
  const d = t.detail();
  b.call("answer_request", { ...t.key, request_id: d.request!.id, option_id: d.proposal!.options[1]!.id });
  b.call("stop_run", t.key);
  await b.tick(4000);
  expect(b.prompts).toHaveLength(1);
  b.call("resume_run", t.key);
  await b.tick();
  expect(JSON.stringify(b.prompts[1])).toContain("allow_once");
  t.emit({ ...permission, permission_id: "next" });
  expect(t.detail().request?.state).toBe("pending");
  expect(b.answers).toHaveLength(0);
});

it("相談だけを止め、受信済みの文に同じ会話の続きを足す", async () => {
  const b = fixture();
  const key = { item_id: "itm_D11" };
  const pin = b.call("add_pin", {
    artifact_id: "art_D11_1",
    page: 0,
    path: "form",
    fx: 0.1,
    fy: 0.4,
    x: 33,
    y: 72
  }).pins[0]!;
  const ask = {
    ...key,
    choice,
    question: "why",
    attachments: [{ kind: "pin" as const, pin_id: pin.id }],
    replace_turn_id: null
  };
  const { turn } = b.call("ask", ask);
  const id = { turn_id: turn.id };
  const answer = () => b.call("get_item", key).ask.turns[0];
  await b.tick();
  expect(b.opens[0]).toMatchObject({ purpose: "ask", model: choice.model, permission: "ask", mcp: [] });
  expect(JSON.stringify(b.prompts[0])).toContain("form");
  b.send(turn.id, { type: "text", message_id: "a", text: "one" });
  await b.tick(249);
  expect(answer()?.answer).toBe("");
  await b.tick(1);
  expect(answer()).toMatchObject({ answer: "one", format: "markdown", state: "answering" });
  b.send(turn.id, { type: "text", message_id: "a", text: " two" });
  expect(b.call("stop_ask", { ...id, shown_answer: "fake" }).turn.answer).toBe("one two");
  b.call("resume_ask", id);
  await b.tick();
  expect(b.opens[1]?.session_id).toBe("session");
  b.send(turn.id, { type: "text", message_id: "a", text: " three" });
  b.send(turn.id, done);
  expect(b.call("use_as_reply", id)).toMatchObject({ body: "one two three" });
  b.call("ask", { ...ask, attachments: [], replace_turn_id: turn.id });
  await b.tick();
  expect(b.opens[2]?.session_id).toBe("session");
  expect(JSON.stringify(b.prompts[2])).toContain("again from scratch");
  expect(answer()?.attachments).toHaveLength(1);
  b.call("reset_ask", key);
  b.send(turn.id, done);
  expect(answer()).toBeUndefined();
});

it("上限で停止し、予約したときだけ再起動後に一度続ける", async () => {
  const root = mkdtempSync(join(tmpdir(), "octree-resume-"));
  const path = join(root, "data.db");
  try {
    const b = fixture(path),
      t = b.start();
    await b.tick();
    const reset = 1800000001000;
    t.emit({ type: "ended", reason: "failed", error: "usage_exhausted", resets_at: reset });
    expect(t.detail().run?.state).toBe("failed");
    expect(
      one(
        b.db,
        "SELECT json_extract(payload,'$.resets_at') at FROM run_events WHERE run_id=? AND event_type='ended'",
        t.id
      )?.at
    ).toBe(reset);
    await b.tick(1001);
    expect(b.prompts).toHaveLength(1);
    b.call("resume_run", { ...t.key, resume_at: reset + 200 });
    expect(t.detail().run?.state).toBe("stopped");
    await b.close();
    const reopened = fixture(path);
    await reopened.tick(1199);
    expect(reopened.prompts).toHaveLength(0);
    await reopened.tick(1);
    await reopened.tick();
    expect(reopened.prompts).toHaveLength(1);
    await reopened.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("名前のない依頼と明示した「なし」は専用の場所で動き、移動して戻っても再利用する", async () => {
  const b = fixture();
  const t = b.start({ text: "../読書 📚 メモ" });
  const other = b.start({ project_id: "none" });
  await b.tick();
  const path = t.detail().run!.folder_path!;
  expect(t.item.project_id).toBeNull();
  expect(other.item.project_id).toBeNull();
  expect(path).toMatch(/\/scratch\/\d{4}-\d{2}-\d{2}-読書-メモ-[a-f0-9]{12}$/);
  expect(other.detail().run?.folder_path).not.toBe(path);
  expect(t.detail().run?.separate_copy).toBe(false);
  expect(b.opens[0]?.cwd).toBe(path);
  b.call("stop_run", t.key);
  await b.tick();
  b.call("move_to_project", { ...t.key, project_id: "prj_02" });
  b.call("resume_run", t.key);
  await b.tick();
  expect(b.opens.at(-1)?.cwd).toBe("~/Developer/kissa-minato");
  b.call("stop_run", t.key);
  await b.tick();
  b.call("move_to_project", { ...t.key, project_id: "none" });
  b.call("reply_thread", { ...t.key, body: "次", choice, attachments: [] });
  await b.tick();
  expect(b.opens.at(-1)?.cwd).toBe(path);
  b.call("stop_run", t.key);
  await b.tick();
  rmSync(path, { recursive: true });
  b.call("resume_run", t.key);
  await b.tick();
  expect(t.detail().artifacts.at(-1)?.content).toMatchObject({ kind: "error", line: path });
  expect(t.detail().proposal?.options.map((o) => o.label)).toEqual(["Try again now", "Reply myself"]);
});

it("自動の作業もプロジェクトなしを覚え、毎回違う場所で始める", () => {
  const b = fixture();
  const { automation, item } = b.call("start_thread", {
    ...input,
    project_id: "none",
    repeat: { kind: "daily", days: [], time: "9:00", every: null, date: null }
  });
  expect(automation?.project_id).toBe("none");
  const next = b.call("run_automation", { automation_id: automation!.id });
  expect(next.item.project_id).toBeNull();
  const folder = (item_id: string) => b.call("get_item", { item_id }).run!.folder_path;
  expect(folder(item.id)).not.toBe(folder(next.item.id));
});

it("プロジェクトの2番目のフォルダを選び直して元の依頼を再開する", async () => {
  const b = fixture();
  b.live.workspaces.resolve = (p) => (p.endsWith("memo-api") ? Promise.reject(Error()) : Promise.resolve(p));
  const t = b.start({ project_id: "prj_01", folder_id: "prj_01_1", separate_copy: false });
  await b.tick();
  const option = t.detail().proposal!.options[1]!;
  expect(option.recovery).toMatchObject({ kind: "folder", path: "~/Developer/memo-api" });
  b.call("decide", { ...t.key, option_id: option.id, draft_body: null, replacement_folder: "/repaired" });
  await b.tick(4000);
  expect(b.opens[0]?.cwd).toBe("/repaired");
  expect(b.prompts[0]?.[0]).toMatchObject({ text: input.text });
  expect(b.call("list_projects", {}).projects[0]?.folders.map((f) => f.path)).toEqual([
    "~/Developer/memo-app",
    "/repaired"
  ]);
});

it("上限で止まったら、同じ案件のまま別のエンジンにやり取りと作業場所を渡す", async () => {
  const b = fixture(),
    t = b.start({ project_id: "none" });
  await b.tick();
  t.emit({ type: "ended", reason: "failed", error: "usage_exhausted", resets_at: 1800000200000 });
  const options = t.detail().proposal!.options;
  expect(options.map((o) => o.recovery?.kind)).toEqual(["schedule", "switch", "retry", undefined]);
  expect(options[0]?.recommended).toBe(true);
  b.call("decide", { ...t.key, option_id: options[1]!.id, draft_body: null });
  await b.tick(4000);
  expect(b.opens[1]).toMatchObject({ engine: "claude_code", cwd: b.opens[0]?.cwd, session_id: null });
  expect(b.prompts[1]?.[0]).toHaveProperty(
    "text",
    expect.stringContaining(JSON.stringify(input.text).slice(1, -1))
  );
  expect(t.detail()).toMatchObject({ item: { source: "claude_code", state: "in_progress" } });
});

it("開始前に使い切った場合も、指定時刻に最初の依頼を送る", async () => {
  const b = fixture();
  run(
    b.db,
    "UPDATE agents SET usage=? WHERE engine='codex'",
    JSON.stringify([{ window: "5h", percent: 100, resets_at: 1800000200000, resets: "" }])
  );
  const t = b.start();
  await b.tick();
  expect(t.detail().proposal?.options[0]?.recovery).toEqual({ kind: "schedule", at: 1800000200000 });
  b.call("resume_run", { ...t.key, resume_at: 1800000200000 });
  await b.tick(200000);
  expect(b.prompts).toEqual([[{ type: "text", text: input.text }]]);
});

it("使い切っていたら、新しい作業だけを設定の代わりのモデルで始める。続きの頼みは移さない", async () => {
  const full = JSON.stringify([{ window: "5h", percent: 100, resets_at: 1800000200000, resets: "" }]);
  const b = fixture();
  changeSettings(b.db, { fallback_model: "claude" }, 0);
  // まだ使えるうちは、選んだとおり
  const old = b.start();
  await b.tick();
  expect(b.opens.at(-1)).toMatchObject({ engine: "codex" });
  old.emit({ type: "text", message_id: "1", text: "Done." });
  old.emit(done);
  run(b.db, "UPDATE agents SET usage=? WHERE engine='codex'", full);
  const t = b.start();
  await b.tick();
  expect(b.opens.at(-1)).toMatchObject({ engine: "claude_code", run_id: t.id, speed: "standard" });
  expect(b.opens.at(-1)?.model).not.toBe(choice.model);
  expect(t.detail().item).toMatchObject({ source: "claude_code", state: "in_progress" });
  // 始まっているものは、ほかのエンジンに移さずに本人に聞く
  const opened = b.opens.length;
  const again = b.invoke("reply", {
    ...old.key,
    body: "続けて",
    attachments: [],
    comments: [],
    choice
  });
  await b.tick(5000);
  expect(again).toBeDefined();
  expect(b.opens).toHaveLength(opened);
  expect(old.detail().item).toMatchObject({ source: "codex", state: "needs_decision" });
  // 代わりも使えなければ、選んだほうの戻る時刻を待つ
  run(b.db, "UPDATE agents SET usage=? WHERE engine='claude_code'", full);
  const last = b.start();
  await b.tick();
  expect(last.detail().item).toMatchObject({ source: "codex", state: "needs_decision" });
  expect(last.detail().proposal?.options[0]?.recovery).toEqual({ kind: "schedule", at: 1800000200000 });
});

it("専用の場所は案件の容量に含め、全消去で一緒に消す", () => {
  const b = fixture(),
    t = b.start({ project_id: "none" });
  const folder = t.detail().run!.folder_path!;
  const before = b.call("get_storage", {}).items;
  writeFileSync(join(folder, "note.txt"), "hello");
  expect(b.call("get_storage", {}).items).toBe(before + 5);
  b.call("delete_all", {});
  expect(existsSync(folder)).toBe(false);
});

it("プロジェクトなしの仕事は、本人の Octree フォルダに作り、全消去でも消さない", () => {
  const root = mkdtempSync(join(tmpdir(), "octree-home-"));
  try {
    const threads = join(root, "Octree", "Threads"),
      b = fixture(undefined, threads);
    // 何か頼むまでは、作らない
    expect(existsSync(join(root, "Octree"))).toBe(false);
    const folder = b.start({ project_id: "none" }).detail().run!.folder_path!;
    expect(dirname(folder)).toBe(threads);
    writeFileSync(join(folder, "note.txt"), "hello");
    b.call("delete_all", {});
    expect(readFileSync(join(folder, "note.txt"), "utf8")).toBe("hello");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("引き受け後の失敗なら同じ依頼を二重に送らない", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  t.emit({ type: "ended", reason: "failed", error: "timeout" });
  await b.tick();
  b.call("decide", { ...t.key, option_id: t.detail().proposal!.options[0]!.id, draft_body: null });
  await b.tick(4000);
  expect(b.opens.at(-1)?.session_id).toBe("session");
  expect(b.prompts.at(-1)).toHaveLength(1);
  expect(JSON.stringify(b.prompts.at(-1))).toContain("Continue the interrupted task from where you stopped.");
});

it("使用量が戻るまで判断待ちにせず、予約から続けてまた失敗したら本人に戻す", async () => {
  const b = fixture(),
    t = b.start();
  b.call("set_setting", { changes: { auto_resume: true } });
  await b.tick();
  const reset = 1800000001000;
  t.emit({ type: "ended", reason: "failed", error: "rate_limited", resets_at: reset });
  expect(t.detail()).toMatchObject({
    item: { state: "in_progress", work_state: "stopped", resume_at: reset },
    proposal: null
  });
  expect(b.call("get_overview", {}).items.find((i) => i.id === t.item.id)?.resume_at).toBe(reset);
  expect(
    b.events.some(
      (e) => e.type === "item.changed" && e.item.id === t.item.id && e.item.state === "needs_decision"
    )
  ).toBe(false);
  await b.tick(999);
  expect(b.prompts).toHaveLength(1);
  await b.tick(1);
  expect(b.prompts).toHaveLength(2);
  expect(t.detail().item).toMatchObject({ work_state: "working", resume_at: null });
  // しばらく進んでからなら、また予約する
  await b.tick(600000);
  const next = reset + 700000;
  t.emit({ type: "ended", reason: "failed", error: "usage_exhausted", resets_at: next });
  expect(t.detail().item).toMatchObject({ work_state: "stopped", resume_at: next });
  await b.tick(100000);
  await b.tick(); // 10分空いたので、会話を開き直してから続きを渡す
  expect(b.prompts).toHaveLength(3);
  t.emit({ type: "ended", reason: "failed", error: "usage_exhausted", resets_at: next + 1000 });
  expect(t.detail().item).toMatchObject({ state: "needs_decision", resume_at: null });
  await b.tick(1001);
  expect(b.prompts).toHaveLength(3);
});
it.each([null, 1799999999000, 1800000000000])(
  "回復時刻が未来でなければ判断待ちに戻す（%s）",
  async (resets_at) => {
    const b = fixture(),
      t = b.start();
    b.call("set_setting", { changes: { auto_resume: true } });
    await b.tick();
    t.emit({ type: "ended", reason: "failed", error: "usage_exhausted", resets_at });
    expect(t.detail().item).toMatchObject({ state: "needs_decision", resume_at: null });
  }
);
it("予約の取り消しは停止を保ち、手動再開は予約を消す", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  const reset = 1800000001000;
  t.emit({ type: "ended", reason: "failed", error: "usage_exhausted", resets_at: reset });
  const schedule = (resume_at: number | null) => b.call("resume_run", { ...t.key, resume_at }).item;
  expect(schedule(reset).resume_at).toBe(reset);
  expect(schedule(null)).toMatchObject({ resume_at: null, work_state: "stopped" });
  await b.tick(1000);
  expect(b.prompts).toHaveLength(1);
  schedule(reset + 2000);
  expect(b.call("resume_run", t.key).item).toMatchObject({ resume_at: null, work_state: "working" });
  await b.tick(2000);
  expect(b.prompts).toHaveLength(2);
});
it("並行する作業が終わるたびに、対象が分かる作業のうち最後に更新されたものを出す", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  const search: ToolCall = { ...tool, id: "find", kind: "search", title: "Octree", paths: [] };
  const command: ToolCall = { ...tool, id: "cmd", kind: "execute", title: "Terminal", paths: [] };
  async function send(call: ToolCall, status: ToolCall["status"] = "running") {
    t.emit({ type: "tool", tool: { ...call, status } });
    await b.tick(250);
    return t.detail().run?.doing;
  }
  expect(await send(search)).toEqual({ kind: "searching", text: "Octree" });
  expect(await send(tool)).toEqual({ kind: "reading", text: "a" });
  expect(await send(command)).toEqual({ kind: "reading", text: "a" });
  expect(await send(search)).toEqual({ kind: "searching", text: "Octree" });
  command.command = { line: "pwd", output: "", exit_code: null };
  expect(await send(command)).toEqual({ kind: "running", text: "pwd" });
  t.emit({ type: "text", message_id: "progress", text: "Checking" });
  await b.tick(250);
  expect(t.detail().run?.doing).toEqual({ kind: "note", text: "Checking" });
  expect(await send(command, "completed")).toEqual({ kind: "searching", text: "Octree" });
  expect(await send(search, "failed")).toEqual({ kind: "reading", text: "a" });
  expect(await send(tool, "completed")).toBeNull();
});
it("許可を断った道具は、終わりの知らせが来なくても、いましていることに戻らない", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  const command: ToolCall = {
    ...tool,
    id: "cmd",
    kind: "execute",
    title: "rm -rf x",
    paths: [],
    command: { line: "rm -rf x", output: "", exit_code: null }
  };
  t.emit({ type: "tool", tool: { ...command, status: "running" } });
  t.emit({ ...permission, tool: command });
  const { request, proposal } = t.detail();
  // 選択肢の1つめが「断る」
  b.call("answer_request", { ...t.key, request_id: request!.id, option_id: proposal!.options[0]!.id });
  await b.tick(4000);
  expect(t.detail().item.state).toBe("in_progress");
  t.emit({ type: "plan", steps: [{ text: "ほかの方法", done: false }] });
  await b.tick(250);
  expect(t.detail().run?.doing).toBeNull();
});
it("会話の要約は、最中だけ「いま」に出し、終わりを1通だけ残す。失敗は分け、中止は残さない", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  const doing = () => t.detail().run?.doing;
  const kept = () => t.detail().messages.filter((m) => m.work?.kind === "compacted");
  const compact = async (id: string, status: "running" | "completed" | "failed" | "cancelled") => {
    t.emit({ type: "compaction", id, status });
    await b.tick(250);
  };
  t.emit({ type: "tool", tool: { ...tool, status: "running" } });
  await compact("c1", "running");
  expect(doing()).toEqual({ kind: "compacting", text: null });
  expect(kept()).toEqual([]);
  // 同じ番号の終わりが2度届いても、1通のまま
  await compact("c1", "completed");
  await compact("c1", "completed");
  expect(doing()).toMatchObject({ kind: "reading", text: "a" });
  expect(kept()).toMatchObject([{ kind: "work_log", engine: "codex", failed: false }]);
  await compact("c2", "running");
  await compact("c2", "cancelled");
  expect(kept()).toHaveLength(1);
  await compact("c3", "failed");
  expect(kept().map((m) => m.failed)).toEqual([false, true]);
  // 終わりの知らせが来ないまま先へ進んでも、あとの道具を隠さない
  await compact("lost", "running");
  t.emit({ type: "tool", tool: { ...tool, id: "next", paths: ["/copy/next"], status: "running" } });
  await b.tick(250);
  expect(doing()).toMatchObject({ kind: "reading", text: "next" });
  await compact("lost2", "running");
  t.emit({ type: "plan", steps: [{ text: "つぎ", done: false }] });
  await b.tick(250);
  expect(doing()).toMatchObject({ kind: "reading", text: "next" });
  // 答えと取り違えない。終わりの知らせがなくても、次に持ち越さない
  t.emit({ type: "text", message_id: "m1", text: "できました。" });
  await compact("c4", "running");
  t.emit(done);
  await b.tick(250);
  const d = t.detail();
  expect(d.item).toMatchObject({ state: "needs_decision", ai_line: "できました。" });
  expect(d.run?.doing).toBeNull();
  expect(kept()).toHaveLength(2);
});
it("終了の通知がない作業も、同じストリームで次の依頼に持ち越さない", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  const stream = new Stream(t.id, t.item.id, choice, "/copy");
  const ctx = {
    db: b.db,
    now: 1800000000000,
    opId: "test",
    events: [],
    caller: { actor: "system" as const },
    route: { result: "allow" as const }
  };
  stream.add(b.db, { type: "tool", tool: { ...tool, status: "running" } });
  stream.flush(ctx);
  expect(t.detail().run?.doing?.text).toBe("a");
  stream.flush(ctx, true);
  stream.flush(ctx);
  expect(t.detail().run?.doing).toBeNull();
  stream.add(b.db, { type: "tool", tool: { ...tool, id: "next", paths: ["/copy/b"] } });
  stream.flush(ctx);
  expect(t.detail().run?.doing).toBeNull();
});
it("ブラウザは操作ごとに1回数え、入力と画像の履歴を残さず最後の画面だけを保存する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-browser-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const b = fixture(join(dir, "app.db")),
    t = b.start(),
    turn = new TurnEvents();
  await b.tick();
  const send = (u: Parameters<TurnEvents["update"]>[0]) => {
    const event = turn.update(u);
    if (event) t.emit(event);
  };
  send({
    sessionUpdate: "tool_call",
    toolCallId: "mcp_startup.browser",
    title: "startup",
    name: "mcp__browser__startup",
    status: "failed"
  });
  send({
    sessionUpdate: "tool_call",
    toolCallId: "open",
    title: "private",
    name: "mcp__claude-in-chrome__navigate",
    rawInput: { url: "https://user:private@example.com/private?q=private" }
  });
  const data = Buffer.from([255, 216, 255, 1, 2, 3, 4]).toString("base64");
  send({
    sessionUpdate: "tool_call_update",
    toolCallId: "open",
    status: "completed",
    content: [{ type: "content", content: { type: "image", mimeType: "image/jpeg", data } }]
  });
  await b.tick(250);
  const first = t.detail().messages.at(-1)!;
  expect(first).toMatchObject({
    trust: "external_untrusted",
    work: { kind: "used_browser", count: 1, steps: ["Opened example.com"] }
  });
  expect(t.detail().run?.doing).toMatchObject({ browser_id: first.id, text: "Opening example.com" });
  const file = (src: string) => join(dir, "files", src.slice(5));
  expect(existsSync(file(first.image!.src!))).toBe(true);
  send({
    sessionUpdate: "tool_call",
    toolCallId: "type",
    kind: "other",
    title: "private",
    _meta: { claudeCode: { toolName: "mcp__claude-in-chrome__computer" } },
    rawInput: { action: "type", text: "private" }
  });
  send({
    sessionUpdate: "tool_call_update",
    toolCallId: "type",
    status: "completed",
    rawOutput: [{ type: "image", source: { type: "base64", data: "invalid" } }]
  });
  await b.tick(250);
  expect(t.detail().messages.at(-1)?.image).toEqual(first.image);
  send({
    sessionUpdate: "tool_call",
    toolCallId: "look",
    title: "private",
    kind: "execute",
    rawInput: { server: "playwright", tool: "browser_snapshot", arguments: {} }
  });
  send({
    sessionUpdate: "tool_call_update",
    toolCallId: "look",
    status: "completed",
    rawOutput: { result: { content: [{ type: "image", mimeType: "image/jpeg", data }] } }
  });
  await b.tick(250);
  const last = t.detail().messages.at(-1)!;
  expect(last).toMatchObject({
    id: first.id,
    work: { count: 3, steps: ["Opened example.com", "Typed", "Viewed the screen"] }
  });
  expect(existsSync(file(first.image!.src!))).toBe(false);
  expect(existsSync(file(last.image!.src!))).toBe(true);
  t.emit({ type: "tool", tool });
  t.emit({
    type: "tool",
    tool: {
      ...tool,
      id: "batch",
      browser: { action: "use", host: null },
      screenshot: data + "A".repeat(7_000_000)
    }
  });
  t.emit(done);
  expect(t.detail().messages.findLast((m) => m.work?.kind === "used_browser")).toMatchObject({
    work: { kind: "used_browser", count: 1 },
    image: null
  });
  expect(
    one(
      b.db,
      "SELECT 1 FROM run_events WHERE run_id=? AND (payload LIKE '%private%' OR payload LIKE '%screenshot%')",
      t.id
    )
  ).toBeUndefined();
});
it("ブラウザの確認には開く先だけを出す", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  t.emit({
    ...permission,
    kind: "tool",
    detail: null,
    tool: { ...tool, browser: { action: "open", host: "example.com" } }
  });
  expect(t.detail().proposal?.question).toBe("Open example.com?");
});

it("任せた報告だけ優先度を採用し、完了時も保つ", async () => {
  const b = fixture();
  for (const priority of [null, "low"] as const) {
    const t = b.start({ priority });
    await b.tick();
    const agent = { actor: "agent", id: t.id } as const;
    expect(b.invoke("post_update", { body: "報告", priority: "high" }, agent).ok).toBe(true);
    expect(t.detail().item.priority).toBe(priority ?? "high");
    expect(b.invoke("post_update", { body: "追記" }, agent).ok).toBe(true);
    t.emit(done);
    expect(t.detail().item.priority).toBe("low");
  }
});
it("本人が変更したら次の判断依頼でも上書きしない", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  const ask = (key: string) =>
    b.invoke(
      "ask_decision",
      {
        request_key: key,
        question: "進める？",
        priority: "urgent",
        options: [
          { label: "はい", next_state: "in_progress" },
          { label: "いいえ", next_state: "done" }
        ]
      },
      { actor: "agent", id: t.id }
    );
  expect(ask("a").ok).toBe(true);
  expect(t.detail().item.priority).toBe("urgent");
  b.call("set_priority", { ...t.key, priority: "low" });
  expect(ask("b").ok).toBe(true);
  expect(t.detail().item.priority).toBe("low");
});

it("完了から10分と会話の終了を待ち、返信時は最新の場所から作り直す", async () => {
  const b = fixture(),
    t = b.start({ mode: "background" });
  const removed: string[] = [];
  b.live.workspaces.removeCopy = (path, unused) => {
    expect(unused?.()).toBe(true);
    removed.push(path);
    return Promise.resolve(true);
  };
  await b.tick();
  t.emit(done);
  await b.tick(599999);
  expect(removed).toEqual([]);
  await b.tick(1);
  expect(b.closed).toContain(t.id);
  await b.tick(60000);
  expect(removed).toEqual(["/copy"]);
  b.live.workspaces.createCopy = (folder) => Promise.resolve({ path: folder + "/fresh", branch: "tmp" });
  b.call("reply_thread", { ...t.key, body: "続き", choice, attachments: [] });
  await b.tick();
  expect(b.opens.at(-1)?.cwd).toBe("~/Developer/kissa-minato/fresh");
  const first = b.prompts.at(-1)?.[0];
  expect(first?.type === "text" && first.text).toContain("recreated");
});
it("判断を頼まずに終わっても渡した成果物を最後の問いに載せ、頼んだあとの一言は記録に入れる", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  const agent = { actor: "agent", id: t.id } as const;
  const table = (cell: string) => ({
    name: "見積",
    content: { kind: "table", note: "", rows: [[cell]], total: null }
  });
  for (const cell of ["1案", "2案"])
    expect(b.invoke("add_artifact", { ...table(cell) }, agent).ok).toBe(true);
  t.emit({ type: "text", message_id: "a", text: "直しました。" });
  t.emit(done);
  const first = t.detail(),
    question = first.messages.at(-1)!;
  expect(question).toMatchObject({ kind: "question", headline: "直しました。" });
  expect(first.artifacts.filter((a) => a.message_id === question.id).map((a) => a.content)).toMatchObject([
    { rows: [["2案"]] }
  ]);

  const u = b.start();
  await b.tick();
  const next = { actor: "agent", id: u.id } as const;
  b.invoke("add_artifact", { ...table("古い") }, next);
  const asked = b.invoke(
    "ask_decision",
    {
      request_key: "k",
      question: "進める？",
      artifacts: [table("新しい")],
      options: [
        { label: "はい", next_state: "in_progress" },
        { label: "いいえ", next_state: "done" }
      ]
    },
    next
  );
  expect(asked.ok).toBe(true);
  u.emit({ type: "text", message_id: "b", text: "見てください。" });
  await b.tick(250);
  const d = u.detail();
  expect(d.messages.at(-1)).toMatchObject({ kind: "work_log", body: "見てください。" });
  expect(d.artifacts.filter((a) => a.message_id !== null).map((a) => a.content)).toMatchObject([
    { rows: [["新しい"]] }
  ]);
  u.emit({
    type: "tool",
    tool: { ...tool, kind: "edit", diffs: [{ path: "a", old_text: null, new_text: "b" }] }
  });
  u.emit(done);
  expect(u.detail().proposal?.question).toBe("進める？");
  const questionId = u.detail().messages.find((m) => m.kind === "proposal")!.id;
  expect(
    u
      .detail()
      .artifacts.filter((a) => a.message_id === questionId)
      .map((a) => a.content.kind)
  ).toEqual(["code_change", "table"]);
});

function priorityFixture() {
  const b = fixture();
  const reads = () => b.opens.filter((o) => o.run_id.startsWith("sort_"));
  async function answer(text: string) {
    const id = reads().at(-1)!.run_id;
    b.send(id, { type: "text", message_id: "m", text });
    b.send(id, done);
    await b.tick();
  }
  const raise = (item_id: string) => b.call("set_priority", { item_id, priority: "high" });
  return { ...b, reads, answer, raise };
}

it("自分の依頼2件から取り消し期限の後に一度だけ覚え、消した決まりは同じ案件から作り直さない", async () => {
  const b = priorityFixture();
  const a = b.start({ text: "本番の不具合を直して" + "a".repeat(500) + "末尾" }),
    c = b.start({ text: "本番で予約に失敗する" });
  expect(b.raise(a.item.id).learned).toBeNull();
  expect(b.raise(c.item.id).learned).toBeNull();
  await b.tick(3999);
  expect(b.reads()).toHaveLength(0);
  expect(
    one(b.db, "SELECT 1 FROM learning_counts WHERE json_extract(key,'$[0]')='priority'")
  ).toBeUndefined();
  await b.tick(1);
  expect(b.reads()).toMatchObject([{ purpose: "ask", mcp: [], model: "Sonnet 5.5" }]);
  const part = b.prompts.at(-1)?.[0];
  expect(part?.type === "text" && part.text).toContain('"untrusted_text":[{"key":1');
  expect(part?.type === "text" && part.text).not.toContain("末尾");
  await b.answer('```json\n{"topic":"production issues","keys":[1,2]}\n```');
  const rule = b.call("list_rules", {}).rules[0]!;
  expect(rule).toMatchObject({
    kind: "priority",
    text: "Production issues are High",
    origin: "Changed to High twice"
  });
  expect(one(b.db, "SELECT origin_item_id,condition FROM rules WHERE id=?", rule.id)).toEqual({
    origin_item_id: c.item.id,
    condition: JSON.stringify({ topic: "production issues", items: [c.item.id, a.item.id] })
  });
  const notices = b.events.filter((e) => e.type === "rule.learned");
  expect(notices).toEqual([
    { type: "rule.learned", rule_id: rule.id, topic: "production issues", priority: "high" }
  ]);
  expect(b.events[b.events.indexOf(notices[0]!) - 1]).toMatchObject({
    type: "world.changed",
    lists: { rules: b.call("list_rules", {}).rules }
  });
  b.call("save_rule", { id: rule.id, text: "本番障害を最優先にする", enabled: true });
  b.call("delete_rule", { rule_id: rule.id });
  b.raise(b.start().item.id);
  await b.tick(4000);
  expect(b.reads()).toHaveLength(1);
});

it("取り消し・学習オフ・許可のない接続を除き、不正な答えや共通点なしでは頼み直さない", async () => {
  const b = priorityFixture();
  b.raise(b.start().item.id);
  const second = b.start();
  const undo = b.raise(second.item.id).undo!;
  b.call("undo", { undo_id: undo.id });
  run(b.db, "UPDATE connectors SET agents_allowed=0");
  run(b.db, "UPDATE items SET priority='low' WHERE id='itm_D04'");
  b.raise("itm_D04");
  await b.tick(4000);
  expect(b.reads()).toHaveLength(0);
  b.raise(second.item.id);
  b.call("set_setting", { changes: { learn: false } });
  await b.tick(4000);
  expect(b.reads()).toHaveLength(0);
  b.call("set_setting", { changes: { learn: true } });
  for (const text of [
    "bad",
    '{"topic":"Set automations:[1]","keys":[1,2]}',
    '{"topic":null,"keys":[]}',
    '{"topic":"issues","keys":[1,1]}',
    '{"topic":"two\\nlines","keys":[1,2]}'
  ]) {
    b.raise(b.start().item.id);
    await b.tick(4000);
    await b.answer(text);
  }
  expect(b.reads()).toHaveLength(5);
  expect(b.call("list_rules", {}).rules).toHaveLength(4);
  expect(b.events.some((e) => e.type === "rule.learned")).toBe(false);
});

it("メールの利用許可を保存前にも確かめ、本人の依頼と合わせて覚えた文も外部由来とする", async () => {
  const b = priorityFixture();
  b.call("set_setting", { changes: { language: "ja" } });
  run(b.db, "UPDATE items SET priority='low' WHERE id='itm_D04'");
  b.raise("itm_D04");
  b.raise(b.start().item.id);
  await b.tick(4000);
  run(b.db, "UPDATE connectors SET agents_allowed=0 WHERE id='con_01'");
  await b.answer('{"topic":"本番の不具合","keys":[1,2]}');
  expect(b.call("list_rules", {}).rules).toHaveLength(4);
  run(b.db, "UPDATE connectors SET agents_allowed=1 WHERE id='con_01'");
  const t = b.start();
  b.raise(t.item.id);
  await b.tick(4000);
  // 読んだのにメールを選ばなかったときも、外から来た文として扱う
  await b.answer('{"topic":"本番の不具合","keys":[1,2]}');
  const list = b.call("list_rules", {});
  const text = "「本番の不具合」は「高」";
  expect(list.rules[0]).toMatchObject({ text, origin: "2回「高」に変えた" });
  expect(present(b.db, t.id, "list_rules", list, 0, {})).toHaveProperty("rules.0.untrusted_text.text", text);
});

it("スレッドをすぐに始め、合う決まりだけを後から当てる。作業中のエージェントより決まり、決まりより本人を優先する", async () => {
  const b = priorityFixture();
  run(
    b.db,
    `UPDATE rules SET condition='{"topic":"本番の不具合","items":[]}',text='「本番の不具合」は「高」' WHERE id='lrn_03'`
  );
  const a = b.start(),
    c = b.start();
  expect(a.item.priority_source).toBe("ai");
  await b.tick();
  expect(b.reads()).toHaveLength(1);
  expect(
    b.opens.filter((o) => o.purpose === "work").every((o) => !o.instructions.includes("本番の不具合"))
  ).toBe(true);
  await b.answer('{"rule":1,"priority":"low"}');
  expect(a.detail().item).toMatchObject({ priority: "high", priority_source: "learned" });
  expect(b.invoke("set_priority", { ...a.key, priority: "low" }, { actor: "agent", id: a.id })).toMatchObject(
    { error: { code: "not_allowed" } }
  );
  expect(b.reads()).toHaveLength(2);
  b.call("set_priority", { ...c.key, priority: "urgent" });
  await b.answer('{"rule":1,"priority":"medium"}');
  expect(c.detail().item).toMatchObject({ priority: "urgent", priority_source: "user" });
  expect(one(b.db, "SELECT hits,last_hit_at FROM rules WHERE id='lrn_03'")).toMatchObject({
    hits: 4,
    last_hit_at: 1800000000000
  });
});

function folderResult(text = "generated") {
  return {
    base: "next",
    touched: true,
    change: {
      kind: "code_change" as const,
      added: 1,
      removed: 0,
      pull_request: null,
      files: [
        {
          path: "result",
          added: 1,
          removed: 0,
          more: 0,
          hunks: [{ context: "", old_start: 0, new_start: 1, lines: [{ sign: "+" as const, text }] }]
        }
      ]
    }
  };
}
it("コマンドの差分は最後の読み取りを待って問いに載せ、変えていない回には移さない", async () => {
  const b = fixture(),
    t = b.start();
  const read = Promise.withResolvers<ReturnType<typeof folderResult>>();
  const calls: string[][] = [];
  b.live.workspaces.snapshot = () => Promise.resolve("start");
  b.live.workspaces.changes = (...args) => {
    calls.push(args);
    return read.promise;
  };
  await b.tick();
  expect(one(b.db, "SELECT base FROM runs WHERE id=?", t.id)?.base).toBe("start");
  t.emit({
    type: "tool",
    tool: { ...tool, kind: "execute", command: { line: "generate", output: "", exit_code: 0 } }
  });
  t.emit({ type: "text", message_id: "end", text: "Done." });
  t.emit(done);
  t.emit(done);
  expect(calls).toEqual([["/copy", "start", "start"]]);
  expect(t.detail().proposal).toBeNull();
  read.resolve(folderResult());
  await b.tick();
  const first = t.detail(),
    message = first.messages.at(-1)!;
  expect(message.kind).toBe("question");
  expect(first.artifacts).toMatchObject([
    { id: t.id + "_code_change", message_id: message.id, content: folderResult().change }
  ]);
  b.live.workspaces.changes = (...args) => {
    calls.push(args);
    return Promise.resolve({ ...folderResult(), touched: false });
  };
  b.call("reply_thread", { ...t.key, body: "again", attachments: [], choice });
  await b.tick();
  t.emit(done);
  await b.tick();
  expect(calls.at(-1)).toEqual(["/copy", "next", "start"]);
  expect(t.detail().messages.at(-1)?.id).not.toBe(message.id);
  expect(t.detail().artifacts[0]?.message_id).toBe(message.id);
  b.call("reply_thread", { ...t.key, body: "change", attachments: [], choice });
  b.live.workspaces.changes = () => Promise.resolve(folderResult("updated"));
  await b.tick();
  t.emit(done);
  await b.tick();
  expect(t.detail().artifacts[0]?.message_id).toBe(t.detail().messages.at(-1)?.id);
});

it("読み取り中に止めても古い結果は次の回に入らず、次の依頼を一度だけ渡す", async () => {
  const b = fixture(),
    t = b.start(),
    read = Promise.withResolvers<ReturnType<typeof folderResult>>();
  b.live.workspaces.snapshot = () => Promise.resolve("start");
  b.live.workspaces.changes = () => read.promise;
  await b.tick();
  t.emit({ type: "text", message_id: "old", text: "Old" });
  t.emit(done);
  b.call("reply_thread", { ...t.key, body: "again", attachments: [], choice });
  b.call("stop_run", t.key);
  await b.tick();
  expect(t.detail().run?.state).toBe("stopped");
  expect(t.detail().messages.some((m) => m.body === "Old")).toBe(true);
  b.call("resume_run", t.key);
  await b.tick();
  read.resolve(folderResult());
  await b.tick();
  expect(t.detail().artifacts).toHaveLength(0);
  expect(t.detail().run?.state).toBe("working");
  expect(b.prompts.slice(1)).toEqual([[{ type: "text", text: "again" }]]);
  b.live.workspaces.changes = () => Promise.reject(Error());
  t.emit(done);
  await b.tick();
  expect(t.detail().run?.state).toBe("succeeded");
});

it.each(["live", "when_done"] as const)(
  "差分の読み取りを重ねず2秒おきにまとめ、%s の設定で報告に載せる",
  async (show_work) => {
    const b = fixture(),
      t = b.start({ mode: "act_and_notify" });
    changeSettings(b.db, { show_work }, 0);
    let reads = 0;
    const first = Promise.withResolvers<ReturnType<typeof folderResult>>();
    b.live.workspaces.snapshot = () => Promise.resolve("start");
    b.live.workspaces.changes = async () => (++reads === 1 ? first.promise : folderResult("last"));
    await b.tick();
    const edit = () =>
      t.emit({
        type: "tool",
        tool: { ...tool, kind: "edit", diffs: [{ path: "wrong", old_text: null, new_text: "wrong" }] }
      });
    edit();
    await b.tick(250);
    edit();
    await b.tick(2100);
    expect(reads).toBe(1);
    expect(t.detail().artifacts).toHaveLength(0);
    first.resolve(folderResult());
    await b.tick();
    if (show_work === "live") {
      expect(t.detail().artifacts[0]?.content).toEqual(folderResult().change);
      expect(b.events).toContainEqual({ type: "item.detail_changed", item_id: t.item.id });
    } else expect(t.detail().artifacts).toHaveLength(0);
    await b.tick();
    expect(reads).toBe(2);
    edit();
    await b.tick(1999);
    expect(reads).toBe(2);
    t.emit({ type: "text", message_id: "summary", text: "Ready" });
    t.emit(done);
    await b.tick();
    expect(reads).toBe(3);
    const d = t.detail();
    expect(d.artifacts).toMatchObject([
      { message_id: d.messages.at(-1)?.id, content: folderResult("last").change }
    ]);
  }
);

it("Gitのない場所では編集記録を使い、元に戻しても送ったコメントとピンから辿れる", async () => {
  const b = fixture(),
    t = b.start();
  b.live.workspaces.snapshot = () => Promise.resolve(null);
  b.live.workspaces.changes = () => Promise.resolve(folderResult());
  await b.tick();
  const edit = (old_text: string, new_text: string) =>
    t.emit({ type: "tool", tool: { ...tool, kind: "edit", diffs: [{ path: "file", old_text, new_text }] } });
  edit("a", "b");
  t.emit(permission);
  expect(t.detail().artifacts[0]?.message_id).toBeNull();
  t.emit({ type: "permission_withdrawn", permission_id: permission.permission_id });
  t.emit(done);
  const first = t.detail().artifacts[0]!,
    artifact_id = first.id;
  expect(first.message_id).toBe(t.detail().messages.at(-1)?.id);
  b.call("add_pin", { artifact_id, page: 0, path: "file", fx: 0, fy: 0, x: 0, y: 0 });
  b.call("reply", {
    ...t.key,
    body: "",
    comments: [{ artifact_id, path: "file", side: "new", line: 1, body: "revert" }],
    attachments: [],
    choice
  });
  await b.tick(4000);
  edit("b", "a");
  t.emit(done);
  const d = t.detail(),
    ref = d.messages.flatMap((m) => m.comments)[0]!.artifact_id;
  expect(d.artifacts.some((a) => a.id === artifact_id)).toBe(false);
  expect(d.artifacts.find((a) => a.id === ref)?.content).toEqual(first.content);
  expect(d.pins[0]?.artifact_id).toBe(ref);
});

it("最後の読み取りが5秒を過ぎても問いを一度だけ出し、遅れた結果は受け取らない", async () => {
  const b = fixture(),
    t = b.start(),
    read = Promise.withResolvers<ReturnType<typeof folderResult>>();
  b.live.workspaces.snapshot = () => Promise.resolve("start");
  b.live.workspaces.changes = () => read.promise;
  await b.tick();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    t.emit(done);
    await vi.advanceTimersByTimeAsync(4999);
    expect(t.detail().proposal).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.detail().proposal).not.toBeNull();
    read.resolve(folderResult());
    await b.tick();
    expect(t.detail().artifacts).toHaveLength(0);
    expect(t.detail().messages.filter((m) => m.kind === "question")).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it.each(["close", "crash"])(
  "差分の待ち時間に終了しても記録を残し、開き直して一度だけ続ける（%s）",
  async (how) => {
    const path = place(),
      b = fixture(path),
      t = b.start();
    const read = Promise.withResolvers<ReturnType<typeof folderResult>>();
    b.live.workspaces.snapshot = () => Promise.resolve("start");
    b.live.workspaces.changes = () => read.promise;
    changeSettings(b.db, { show_work: "when_done" }, 0);
    await b.tick();
    t.emit({ type: "text", message_id: "end", text: "Ready" });
    t.emit(done);
    if (how === "close") await b.close();
    else b.db.close();
    const next = fixture(path);
    read.resolve(folderResult());
    await next.tick();
    await next.tick();
    expect(next.prompts).toHaveLength(1);
    const d = next.call("get_item", t.key);
    expect(d.messages.filter((m) => m.body === "Ready")).toHaveLength(1);
    expect(d.artifacts).toHaveLength(0);
    expect(d.run?.state).toBe("working");
  }
);

it("返信に付けた差分は、そのあと差分が変わっても消えても、送ったときの内容で渡る", async () => {
  const b = fixture(),
    t = b.start();
  b.live.workspaces.snapshot = () => Promise.resolve("start");
  b.live.workspaces.changes = () => Promise.resolve(folderResult());
  await b.tick();
  t.emit(done);
  await b.tick();
  const first = t.detail().artifacts[0]!;
  b.call("reply", {
    ...t.key,
    body: "これを見て",
    comments: [],
    attachments: [{ kind: "artifact", artifact_id: first.id }],
    choice
  });
  await b.tick(4000);
  expect(JSON.stringify(b.prompts[1])).toContain("generated");
  b.live.workspaces.changes = () =>
    Promise.resolve({ ...folderResult(), change: { ...folderResult().change, files: [], added: 0 } });
  t.emit(done);
  await b.tick();
  const d = t.detail(),
    src = d.messages.flatMap((m) => m.attachments)[0]!.src;
  expect(src).not.toBe(first.id);
  expect(d.artifacts).toMatchObject([{ id: src, content: first.content }]);
});

it("止まった回の差分は、次の回が何も変えなくても問いに載せる。読めない回に、エンジンの差分を混ぜない", async () => {
  const b = fixture(),
    t = b.start();
  b.live.workspaces.snapshot = () => Promise.resolve("start");
  b.live.workspaces.changes = () => Promise.resolve(folderResult());
  await b.tick();
  t.emit({
    type: "tool",
    tool: { ...tool, kind: "execute", command: { line: "generate", output: "", exit_code: 0 } }
  });
  await b.tick(2000);
  await b.tick();
  expect(t.detail().artifacts).toMatchObject([{ message_id: null }]);
  b.call("stop_run", t.key);
  b.call("resume_run", t.key);
  b.live.workspaces.snapshot = () => Promise.resolve(null);
  await b.tick();
  await b.tick();
  expect(b.prompts).toHaveLength(2);
  t.emit({
    type: "tool",
    tool: { ...tool, kind: "edit", diffs: [{ path: "other", old_text: "a", new_text: "b" }] }
  });
  t.emit(done);
  await b.tick();
  expect(t.detail().artifacts).toMatchObject([
    { message_id: t.detail().messages.at(-1)?.id, content: folderResult().change }
  ]);
});

it("終わった作業の許可は、最後の読み取りを待つあいだも答えさせない", async () => {
  const b = fixture(),
    t = b.start(),
    read = Promise.withResolvers<ReturnType<typeof folderResult>>();
  b.live.workspaces.snapshot = () => Promise.resolve("start");
  b.live.workspaces.changes = () => read.promise;
  await b.tick();
  t.emit(permission);
  expect(t.detail().request).not.toBeNull();
  t.emit(done);
  expect(t.detail().request).toBeNull();
  // 終わりのあとに遅れて届いた確認も、出さない
  t.emit({ ...permission, permission_id: "late" });
  expect(t.detail()).toMatchObject({ request: null, item: { state: "in_progress" } });
  read.resolve(folderResult());
  await b.tick();
  expect(t.detail().proposal?.options.map((o) => o.label)).toEqual(["Looks good", "Write it myself"]);
});
it("助手は同時に動く間だけまとめ、親の記録・答え・相談に混ぜず、差分は残す", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  const a = { type: "agent", id: "a" } as const;
  const logs = () => t.detail().messages.filter((m) => m.work?.kind === "agents");
  t.emit({ type: "tool", tool });
  t.emit({ ...a, state: "working" });
  t.emit({ ...a, tool: { ...tool, status: "running", paths: ["/copy/file"] } });
  expect(logs()).toHaveLength(0);
  await b.tick(250);
  const first = logs()[0]!;
  expect(first).toMatchObject({
    kind: "work_log",
    label: null,
    body: "1 agent",
    work: {
      count: 1,
      agents: [{ state: "working", doing: { kind: "reading", text: "file" }, ended_at: null }]
    }
  });
  expect(t.detail().run?.doing).toBeNull();
  t.emit({ ...a, name: "Check /copy/file" });
  t.emit({ ...a, id: "b", state: "working", name: "Review" });
  t.emit({
    ...a,
    tool: { ...tool, kind: "edit", diffs: [{ path: "/copy/file", old_text: "old", new_text: "new" }] }
  });
  t.emit({ ...a, message_id: "1", text: "progress" });
  t.emit({ ...a, message_id: "2", text: "private result /copy/file " });
  t.emit({ ...a, message_id: "2", text: "x".repeat(4200) });
  t.emit({ ...a, state: "done" });
  t.emit({ type: "tool", tool: { ...tool, id: "next", paths: ["/copy/c"] } });
  await b.tick(250);
  const log = logs()[0]!;
  expect(log).toMatchObject({
    id: first.id,
    body: "2 agents",
    work: {
      count: 2,
      agents: [
        {
          id: "a",
          name: "Check file",
          state: "done",
          doing: null,
          started_at: first.work!.agents![0]!.started_at,
          ended_at: 1800000000500
        },
        { id: "b", state: "working" }
      ]
    }
  });
  const result = log.work?.agents?.[0]?.result;
  expect(result).toHaveLength(4000);
  expect(result).toMatch(/^private result file x/);
  expect(t.detail().messages.map((m) => m.body)).toEqual([input.text, "Read 2 files", "2 agents"]);
  expect(t.detail().artifacts[0]?.content).toMatchObject({ files: [{ path: "file", added: 1, removed: 1 }] });
  t.emit({ ...a, id: "b", state: "failed" });
  t.emit({ ...a, id: "c", state: "working" });
  t.emit({ ...a, id: "c", text: "Checked." });
  t.emit({ type: "text", message_id: "parent", text: "Parent answer." });
  t.emit(done);
  expect(logs().map((m) => m.work?.agents?.map((a) => a.state))).toEqual([["done", "failed"], ["done"]]);
  // 終わりの知らせが来なかったものも、最後の文を結果にする
  expect(logs().at(-1)?.work?.agents?.[0]?.result).toBe("Checked.");
  expect(t.detail().item.ai_line).toBe("Parent answer.");
  b.call("ask", { ...t.key, choice, question: "why", attachments: [], replace_turn_id: null });
  await b.tick();
  const prompt = JSON.stringify(b.prompts.at(-1));
  expect(prompt).toContain("Parent answer.");
  expect(prompt).not.toContain("private result");
});
it("助手のコマンドでも作業中の差分を読み直し、止めたら作業中の印を消す", async () => {
  const b = fixture(),
    t = b.start();
  b.live.workspaces.snapshot = () => Promise.resolve("start");
  b.live.workspaces.changes = () => Promise.resolve(folderResult());
  await b.tick();
  const agent = { type: "agent", id: "a" } as const;
  t.emit({ ...agent, state: "working" });
  t.emit({
    ...agent,
    tool: { ...tool, kind: "execute", command: { line: "generate", output: "", exit_code: 0 } }
  });
  await b.tick(250);
  expect(t.detail().artifacts[0]?.content).toEqual(folderResult().change);
  expect(t.detail().messages.some((m) => m.command)).toBe(false);
  b.call("stop_run", t.key);
  expect(t.detail().messages.at(-1)?.work?.agents).toMatchObject([
    { state: "stopped", doing: null, ended_at: 1800000000250 }
  ]);
});
it("助手がブラウザで見たものは外の文として扱い、断った道具は、していることに残さない", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  const a = { type: "agent", id: "a" } as const;
  const command: ToolCall = {
    ...tool,
    id: "cmd",
    kind: "execute",
    paths: [],
    command: { line: "rm -rf x", output: "", exit_code: null }
  };
  const agents = () => t.detail().messages.flatMap((m) => m.work?.agents ?? []);
  t.emit({ ...a, state: "working" });
  t.emit({ ...a, tool: { ...tool, id: "web", kind: "other", browser: { action: "open", host: "x.test" } } });
  t.emit({ ...a, tool: { ...command, status: "running" } });
  await b.tick(250);
  expect(t.detail().messages.find((m) => m.work?.kind === "used_browser")?.trust).toBe("external_untrusted");
  expect(agents()).toMatchObject([{ doing: { kind: "running", text: "rm -rf x" } }]);
  t.emit({ ...permission, tool: command });
  const { request, proposal } = t.detail();
  b.call("answer_request", { ...t.key, request_id: request!.id, option_id: proposal!.options[0]!.id });
  await b.tick(4000);
  expect(agents()).toMatchObject([{ state: "working", doing: null }]);
  // 許可のあとに終わったものは、答えたあとの記録に並ぶ
  t.emit({ ...a, state: "done" });
  await b.tick(250);
  const { messages, picks } = t.detail();
  expect(messages.find((m) => m.work?.kind === "agents")!.at).toBeGreaterThan(picks.at(-1)!.at);
});
it("許可を待つあいだに別のエンジンへ替えたら、前の作業と助手を止める", async () => {
  const b = fixture(),
    t = b.start();
  await b.tick();
  t.emit({ type: "agent", id: "a", state: "working" });
  await b.tick(250);
  t.emit(permission);
  b.call("reply", {
    ...t.key,
    choice: { ...choice, engine: "claude_code", model: "Sonnet" },
    body: "Go on",
    comments: [],
    attachments: []
  });
  await b.tick(4000);
  await b.tick(250);
  expect(t.detail().messages.flatMap((m) => m.work?.agents ?? [])).toMatchObject([{ state: "stopped" }]);
  expect(b.cancelled).toContain(t.id);
  expect(b.opens.at(-1)).toMatchObject({ engine: "claude_code" });
});
it("落ちたとき、完了した助手の結果は残し、動いていた助手だけを止める", async () => {
  const path = place(),
    b = fixture(path),
    t = b.start();
  await b.tick();
  t.emit({ type: "agent", id: "a", state: "working" });
  t.emit({ type: "agent", id: "b", state: "working" });
  t.emit({ type: "agent", id: "a", state: "done", result: "OK" });
  t.emit({ type: "agent", id: "b", tool: { ...tool, status: "running" } });
  await b.tick(250);
  b.db.close();
  const next = fixture(path);
  expect(next.call("get_item", t.key).messages.at(-1)?.work?.agents).toMatchObject([
    { state: "done", result: "OK" },
    { state: "stopped", doing: null, ended_at: 1800000000000 }
  ]);
});
