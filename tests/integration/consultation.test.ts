import type { AskTurn } from "@shared/model/item";
import { Engine } from "@shared/codes";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi, onTestFinished } from "vitest";
import { createEngineHost } from "../../app/main/engines/host";
import { secretFiles } from "../../app/main/engines/mcp-config";
import { servers } from "../../app/main/engines/runtime-prompt";
import { createBackend } from "../../app/main/ops/entry";
import { all, one, run } from "../../app/main/db";
import { mcpLists } from "../../app/main/db/world";

const adapter = fileURLToPath(new URL("../../app/main/engines/testing/fake-agent.ts", import.meta.url));
function setup() {
  const root = mkdtempSync(join(tmpdir(), "consult-"));
  const cli = join(root, "fake");
  writeFileSync(
    cli,
    `#!/bin/sh
echo "$*" >> "${root}/calls"
case "$*" in
--version) echo 1.0.0;;
"mcp list") echo "design: https://example.org/mcp (HTTP) - Connected";;
"mcp list --json") echo '[{"name":"design","transport":{"url":"https://example.org/mcp","headers":{"Authorization":"never-import"}}},{"name":"private","transport":{"url":"https://x.org/?token=never-import"}}]';;
esac
`,
    { mode: 0o700 }
  );
  const host = createEngineHost({ adapter, cli });
  const latest = vi.fn(() => Promise.resolve("1.1.0"));
  host.latest = latest;
  const secrets = secretFiles(root, {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => b.reverse().toString()
  });
  const path = join(root, "app.db");
  const changes: AskTurn[] = [];
  const b = createBackend({
    path,
    emit(event) {
      if (event.type === "ask.changed") changes.push(event.turn);
    },
    live: {
      host,
      secrets,
      gateway: { url: "", issue: () => "", revoke: () => {}, close: () => Promise.resolve() },
      workspaces: {
        resolve: () => Promise.resolve(root),
        createCopy: () => Promise.resolve(null),
        removeCopy: () => Promise.resolve(false)
      }
    }
  });
  run(b.db, "UPDATE automations SET enabled=0");
  onTestFinished(async () => {
    if (b.db.isOpen) await b.close();
    rmSync(root, { force: true, recursive: true });
  });
  return { b, root, latest, host, changes };
}
function chat() {
  const { b, host, root, changes } = setup();
  const open = vi.spyOn(host, "open");
  const prompt = vi.spyOn(host, "prompt");
  const item_id = "itm_P01";
  run(b.db, "UPDATE runs SET session_id='main' WHERE item_id=?", item_id);
  function ask(question: string, engine: Engine = "claude_code") {
    const out = b.call("ask", {
      item_id,
      question,
      attachments: [],
      replace_turn_id: null,
      choice: { engine, model: "large", effort: "high", speed: "standard", permission: "ask" }
    });
    if (!out.ok) throw Error(out.error.code);
    return (out.value as { turn: AskTurn }).turn;
  }
  const turn = (t: AskTurn) => one(b.db, "SELECT * FROM ask_turns WHERE id=?", t.id);
  const done = (t: AskTurn) => vi.waitFor(() => expect(turn(t)?.state).toBe("done"), { timeout: 4000 });
  const data = (i: number) => {
    const part = prompt.mock.calls[i]![1][0]!;
    if (part.type !== "text") throw Error("資料なし");
    return part.text;
  };
  return { b, host, root, open, prompt, changes, item_id, ask, turn, done, data };
}
it("作業の途中で分岐し、次の問いには増えた分だけを渡す。作業は止まらない", async () => {
  const { b, ask, open, prompt, done, data } = chat();
  run(b.db, "UPDATE items SET work_state='working' WHERE id='itm_P01'");
  run(
    b.db,
    `UPDATE runs SET state='working',doing='{"kind":"running","text":"npm test"}' WHERE item_id='itm_P01'`
  );
  const before = one(b.db, "SELECT state,work_state FROM items WHERE id='itm_P01'");
  const first = ask("いまどこまで進んだ？");
  await done(first);
  expect(open.mock.calls[0]![0]).toMatchObject({ fork_from: "main", session_id: null });
  expect(data(0)).toContain("side conversation starts here");
  expect(data(0)).toContain("was not interrupted: it is still running there");
  expect(data(0)).toContain(
    '"status":{"state":"in_progress","work":"working","doing":{"kind":"running","text":"npm test"}}'
  );
  expect(data(0)).not.toMatch(/"messages"|"history"/);
  const saved = () => one(b.db, "SELECT * FROM ask_chats WHERE id=?", first.chat_id);
  const seq = Number(one(b.db, "SELECT max(seq) n FROM messages WHERE item_id='itm_P01'")?.n);
  expect(saved()).toMatchObject({ session_id: "forked", engine: "claude_code" });
  run(
    b.db,
    `INSERT INTO messages(id,item_id,seq,author_kind,failed,kind,body,trust,at)
    VALUES('new','itm_P01',?,'person',0,'message','new data','external_untrusted',1)`,
    seq + 1
  );
  await done(ask("次は？"));
  expect(open.mock.calls[1]![0]).toMatchObject({ session_id: "forked", fork_from: null });
  expect(data(1)).toContain("new data");
  expect(data(1)).toContain('"trust":"external_untrusted"');
  expect(data(1)).not.toMatch(/msg_P01_|"history"/);
  expect(prompt.mock.calls[1]![1].at(-1)).toEqual({ type: "text", text: "次は？" });
  expect(Object.keys(JSON.parse(String(saved()?.told)) as object)).toContain("new");
  expect(one(b.db, "SELECT state,work_state FROM items WHERE id='itm_P01'")).toEqual(before);
});
it.each(["別のエンジン", "分岐なし", "分岐失敗"])(
  "%s なら資料を渡して始め、次からその会話を続ける",
  async (why) => {
    const { b, root, open, ask, done, data } = chat();
    if (why === "分岐なし") writeFileSync(join(root, "no-fork"), "");
    if (why === "分岐失敗") run(b.db, "UPDATE runs SET session_id='missing' WHERE item_id='itm_P01'");
    const engine = why === "別のエンジン" ? "codex" : "claude_code";
    const first = ask("最初", engine);
    const second = ask("次", engine);
    await done(first);
    expect(data(0)).toContain("msg_P01_1");
    await done(second);
    expect(open.mock.calls[1]![0].session_id).toBe("session");
    expect(data(1)).not.toMatch(/"messages"|"history"/);
  }
);
it("別のエンジンに渡す長い案件は省略を知らせ、次の問いに省いた分を送り直さない", async () => {
  const { b, ask, done, data, item_id } = chat();
  const seq = Number(one(b.db, "SELECT max(seq) n FROM messages WHERE item_id=?", item_id)?.n);
  for (let i = 1; i <= 10; i++)
    run(
      b.db,
      `INSERT INTO messages(id,item_id,seq,author_kind,failed,kind,body,trust,at)
       VALUES(?,?,?,'person',0,'message',?,'external_untrusted',?)`,
      "long_" + i,
      item_id,
      seq + i,
      "日本語".repeat(1000),
      i
    );
  await done(ask("ここまでの経緯は？", "codex"));
  const [note, record] = data(0).split("\nReference data (JSON):\n");
  expect(note).toContain("omitted to save usage");
  expect(Buffer.byteLength(record!)).toBeLessThanOrEqual(64_000);
  expect(record).toContain('"long_10"');
  expect(record).not.toContain('"long_1"');
  await done(ask("次は？", "codex"));
  expect(data(1)).not.toMatch(/"messages"|long_|omitted to save usage/);
});
it("枝分かれのあとに書き変わった報告と成果物、まだ作業に渡していない返信も伝える", async () => {
  const { b, ask, done, data } = chat();
  const seq = Number(one(b.db, "SELECT max(seq) n FROM messages WHERE item_id='itm_P01'")?.n);
  run(
    b.db,
    `INSERT INTO messages(id,item_id,seq,author_kind,engine,failed,kind,body,trust,at)
     VALUES('report','itm_P01',?,'agent','claude_code',0,'report','途中の報告','local_workspace',1),
           ('mine','itm_P01',?,'user',NULL,0,'message','まだ届いていない返信','user',2)`,
    seq + 1,
    seq + 2
  );
  run(
    b.db,
    `INSERT INTO effect_outbox(id,op_id,run_id,kind,payload,status,available_at,created_at)
     SELECT 'waiting','op',id,'prompt_engine','{"item_id":"itm_P01","message_id":"mine"}','pending',9999999999999,1
     FROM runs WHERE item_id='itm_P01'`
  );
  await done(ask("最初"));
  expect(data(0)).toContain("まだ届いていない返信");
  expect(data(0)).not.toContain("途中の報告");
  // 作業の報告は、同じ1通のまま最後の答えに書き変わる
  run(b.db, "UPDATE messages SET body='最後の答え' WHERE id='report'");
  run(
    b.db,
    `INSERT INTO artifacts(id,item_id,kind,name,data,trust)
     VALUES('diff','itm_P01','code_change','変更','{"kind":"code_change","added":1,"removed":0,"pull_request":null,"files":[]}','local_workspace')`
  );
  await done(ask("次"));
  expect(data(1)).toContain("最後の答え");
  expect(data(1)).toContain('"id":"diff"');
  expect(data(1)).not.toContain("まだ届いていない返信");
  await done(ask("その次"));
  expect(data(2)).not.toMatch(/最後の答え|"id":"diff"/);
});
it("作業が許可を待っているなら、まだ動かしていないと伝える", async () => {
  const { b, ask, done, data } = chat();
  run(
    b.db,
    `INSERT INTO requests(id,item_id,run_id,kind,state,engine_options,created_at)
     SELECT 'req','itm_P01',id,'command','pending','[]',1 FROM runs WHERE item_id='itm_P01'`
  );
  await done(ask("許可していい？"));
  expect(data(0)).toContain("It has not run yet: it was not interrupted");
  expect(data(0)).toContain('"approval":{"kind":"command"');
  expect(data(0)).not.toContain("is still working right now");
});
it("エンジンが受け取らずに終わった問いの資料は、次にもう一度渡す", async () => {
  const { ask, turn, done, data, open } = chat();
  const failed = ask("quota", "codex");
  await vi.waitFor(() => expect(turn(failed)?.state).toBe("stopped"), { timeout: 4000 });
  expect(data(0)).toContain("msg_P01_1");
  await done(ask("もう一度", "codex"));
  expect(open.mock.calls[1]![0].session_id).toBe("session");
  expect(data(1)).toContain("msg_P01_1");
});
it("会話を開いているあいだに案件が消えたら、開いた会話も閉じて、次の問いに進む", async () => {
  const { b, host, ask, item_id, open } = chat();
  const close = vi.spyOn(host, "close");
  const real = open.getMockImplementation() ?? host.open.bind(host);
  open.mockImplementationOnce(async (start) => {
    const out = await real(start);
    run(b.db, "UPDATE items SET deleted_at=1 WHERE id=?", item_id);
    return out;
  });
  const t = ask("最初");
  await vi.waitFor(() => expect(close).toHaveBeenCalledWith(t.id), { timeout: 4000 });
});
it("同じ相談は順に答え、待つ問いも答え中の問いも止められる。別の相談は並行できる", async () => {
  const { b, ask, turn, done, item_id, open, prompt, data } = chat();
  const other = ask("別の相談");
  await done(other);
  b.call("reset_ask", { item_id });
  const first = ask("compact:wait");
  const waiting = ask("待ち");
  const last = ask("最後");
  await vi.waitFor(() => expect(turn(first)?.compaction).toBe("running"));
  expect(open).toHaveBeenCalledTimes(2);
  expect(turn(waiting)?.state).toBe("answering");
  const stop = (t: AskTurn) => b.call("stop_ask", { turn_id: t.id, shown_answer: "" });
  stop(waiting);
  expect(turn(waiting)?.state).toBe("stopped");
  b.call("open_ask_chat", { item_id, chat_id: other.chat_id });
  await done(ask("別の相談の続き"));
  expect(turn(first)?.state).toBe("answering");
  expect(turn(last)?.state).toBe("answering");
  run(b.db, "UPDATE ask_chats SET session_id='missing' WHERE id=?", first.chat_id);
  stop(first);
  expect(turn(first)).toMatchObject({ state: "stopped", compaction: null });
  await done(last);
  expect(prompt.mock.calls.map(([id]) => id)).toEqual([other.id, first.id, expect.any(String), last.id]);
  expect(data(3)).toContain('"history":[{"question":"compact:wait"');
  expect(data(3)).not.toContain("別の相談");
});
it("要約中はすぐに知らせ、完了の重複、失敗、取り消し、要約中の終了を扱う", async () => {
  const { ask, done, changes } = chat();
  for (const [status, expected] of [
    ["completed", "done"],
    ["failed", "failed"],
    ["cancelled", null],
    ["unfinished", null]
  ] as const) {
    const t = ask("compact:" + status);
    await done(t);
    const events = changes.filter((e) => e.id === t.id);
    expect(events.filter((e) => e.state === "answering").map((e) => e.compaction)).toEqual(
      status === "unfinished" ? [null, "running"] : [null, "running", expected]
    );
    expect(events.at(-1)).toMatchObject({ compaction: expected, answer: "after" });
  }
});
it("別の会話で答えを受け、止めて同じ会話に戻り、終了時も答えを残す", async () => {
  const { b } = setup();
  const input = {
    item_id: "itm_D04",
    question: "wait",
    attachments: [],
    replace_turn_id: null,
    choice: { engine: "codex", model: "large", effort: "high", speed: "fast", permission: "full" }
  };
  const current = () => one(b.db, "SELECT * FROM ask_turns ORDER BY rowid DESC LIMIT 1");
  expect(b.call("ask", input).ok).toBe(true);
  await vi.waitFor(
    () => {
      b.tick();
      expect(current()?.answer).toBe("wait");
    },
    { timeout: 4000 }
  );
  const key = { turn_id: current()?.id };
  b.call("stop_ask", { ...key, shown_answer: "" });
  b.call("resume_ask", key);
  await vi.waitFor(() => expect(current()?.state).toBe("done"), { timeout: 4000 });
  expect(b.call("use_as_reply", key)).toMatchObject({ value: { body: "wait continued", target: "draft" } });
  b.call("ask", input);
  await vi.waitFor(
    () => {
      b.tick();
      expect(current()?.answer).toBe("wait");
    },
    { timeout: 4000 }
  );
  const path = String(one(b.db, "PRAGMA database_list")?.file);
  const running = current()?.id;
  b.call("ask", { ...input, question: "順番待ち" });
  await b.close();
  const reopened = createBackend({ path });
  try {
    expect(one(reopened.db, "SELECT state,answer FROM ask_turns WHERE id=?", running!)).toMatchObject({
      state: "stopped",
      answer: "wait"
    });
    expect(one(reopened.db, "SELECT state,answer FROM ask_turns WHERE question='順番待ち'")).toMatchObject({
      state: "stopped",
      answer: ""
    });
  } finally {
    reopened.close();
  }
});
it("公式コマンドを待つ間は書き込みを閉じ、再調査し、配布元は一日一度だけ調べる", async () => {
  const { b, latest, root, host } = setup();
  const check = b.call("check_engines", {});
  expect(b.db.isTransaction).toBe(false);
  expect(b.call("get_item", { item_id: "itm_D04" }).ok).toBe(true);
  expect(await check).toMatchObject({ ok: true });
  await b.call("check_engines", {});
  expect(latest).toHaveBeenCalledTimes(Engine.options.length);
  expect(
    mcpLists(b.db)
      .found_mcp_servers.find((m) => m.name === "design")
      ?.found_in.sort()
  ).toEqual(["claude_code", "codex"]);
  expect(JSON.stringify(all(b.db, "SELECT * FROM mcp_servers"))).not.toContain("never-import");
  const key = { engine_id: "agt_01" };
  expect(await b.call("sign_in_engine", key)).toMatchObject({
    value: { engine: { state: "update_available" } }
  });
  await b.call("update_engine", key);
  const probe = host.probe.bind(host);
  host.probe = async (e) => ({ ...(await probe(e)), state: "signed_out" });
  expect(await b.call("sign_out_engine", { engine_id: "agt_02" })).toMatchObject({
    value: { engine: { state: "signed_out" } }
  });
  expect(readFileSync(join(root, "calls"), "utf8")).toMatch(/auth login[\s\S]*update[\s\S]*logout/);
});
it("コマンドを引数に分け、鍵はファイルにだけ保管し、宛先が変われば外す", async () => {
  const { b, root } = setup();
  const local = {
    id: null,
    local: true,
    address: 'tool "two words" \'a;b\' ""',
    enabled: true,
    name: "tools",
    secret: null
  };
  expect((await b.call("save_mcp", local)).ok).toBe(true);
  expect(servers(b.db, "http://127.0.0.1:7425/mcp", "work")).toContainEqual({
    name: "tools",
    command: ["tool", "two words", "a;b", ""]
  });
  expect((await b.call("save_mcp", { ...local, name: "bad", address: 'tool "' })).ok).toBe(false);
  const remote = {
    ...local,
    local: false,
    name: "remote",
    address: "https://example.org/mcp",
    secret: "must-not-leak"
  };
  const mock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => Promise.resolve(Response.json({ jsonrpc: "2.0", id: 1, result: {} })));
  onTestFinished(() => {
    mock.mockRestore();
  });
  expect((await b.call("save_mcp", remote, undefined, "save_key")).ok).toBe(true);
  const id = one(b.db, "SELECT id FROM mcp_servers WHERE name='remote'")?.id;
  expect(servers(b.db, "http://127.0.0.1:7425/mcp", "work")).toContainEqual({
    name: "remote",
    url: "http://127.0.0.1:7425/servers/" + String(id),
    headers: { Authorization: "Bearer work" }
  });
  for (const table of ["op_receipts", "logs", "mcp_servers"])
    expect(JSON.stringify(all(b.db, "SELECT * FROM " + table))).not.toContain(remote.secret);
  const dir = join(root, "secrets");
  expect(readFileSync(join(dir, readdirSync(dir)[0]!)).toString()).not.toContain(remote.secret);
  await b.call("save_mcp", { ...remote, id, address: "https://new.org", secret: null });
  expect(readdirSync(dir)).toHaveLength(0);
});
