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
  const b = createBackend({
    path,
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
  return { b, root, latest, host };
}
it("作業の途中でも相談でき、いましていることも渡す。作業は止まらない", async () => {
  const { b, host } = setup();
  const prompt = vi.spyOn(host, "prompt");
  run(b.db, "UPDATE items SET work_state='working' WHERE id='itm_P01'");
  run(
    b.db,
    'UPDATE runs SET state=\'working\',doing=\'{"kind":"running","text":"npm test"}\' WHERE item_id=\'itm_P01\''
  );
  const before = one(b.db, "SELECT state,work_state FROM items WHERE id='itm_P01'");
  const out = b.call("ask", {
    item_id: "itm_P01",
    question: "いまどこまで進んだ？",
    attachments: [],
    replace_turn_id: null,
    choice: { engine: "codex", model: "large", effort: "high", speed: "standard", permission: "ask" }
  });
  expect(out.ok).toBe(true);
  await vi.waitFor(() => expect(prompt).toHaveBeenCalled());
  const [data] = prompt.mock.calls[0]![1];
  expect(data).toMatchObject({ type: "text" });
  expect(data?.type === "text" && data.text).toContain(
    '"status":{"state":"in_progress","work":"working","doing":{"kind":"running","text":"npm test"}}'
  );
  await vi.waitFor(() =>
    expect(one(b.db, "SELECT state FROM ask_turns WHERE item_id='itm_P01'")?.state).toBe("done")
  );
  expect(one(b.db, "SELECT state,work_state FROM items WHERE id='itm_P01'")).toEqual(before);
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
  await b.close();
  const reopened = createBackend({ path });
  try {
    expect(one(reopened.db, "SELECT state,answer FROM ask_turns ORDER BY rowid DESC LIMIT 1")).toMatchObject({
      state: "stopped",
      answer: "wait"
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
