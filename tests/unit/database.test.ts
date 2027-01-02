import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { ArtifactContent } from "@shared/model/artifact";
import { createBackend } from "../../app/main/ops/entry";
import { initial } from "../../app/main/db/migrations/001-initial";
import { sending } from "../../app/main/db/migrations/002-sending";
import { all, openDatabase, one } from "../../app/main/db";
import { detail, itemRow } from "../../app/main/db/items";
import { codeChanges } from "../../app/main/db/migrations/028-code-changes";
import { engineList } from "../../app/main/db/migrations/022-engine-list";

it("既存のDBを更新前にコピーし失敗時は全体を戻す", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-"));
  try {
    const path = join(dir, "app.db");
    const db = openDatabase(path);
    expect(one(db, "PRAGMA auto_vacuum")?.auto_vacuum).toBe(2);
    expect(one(db, "PRAGMA journal_mode")?.journal_mode).toBe("wal");
    expect(one(db, "PRAGMA foreign_keys")?.foreign_keys).toBe(1);
    expect(one(db, "PRAGMA secure_delete")?.secure_delete).toBe(1);
    expect(() => db.exec("INSERT INTO logs(id,actor,op,at) VALUES ('x','unknown','reply',1)")).toThrow();
    db.exec("INSERT INTO logs(id,actor,op,at) VALUES ('x','user','reply',1)");
    expect(() => db.exec("INSERT INTO settings VALUES ('notify',json_quote('unknown'),1)")).toThrow();
    const current = Number(one(db, "PRAGMA user_version")?.user_version);
    db.close();
    const previous = Array.from({ length: current }, () => "");
    expect(() => openDatabase(path, [...previous, "DELETE FROM logs", "INVALID SQL"])).toThrow();
    for (const file of [path, join(dir, readdirSync(dir).find((f) => f.endsWith(".bak")) ?? "")]) {
      const copy = openDatabase(file);
      expect(one(copy, "SELECT op FROM logs")?.op).toBe("reply");
      copy.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("再試行しても直前の更新前コピーだけ残し、別のファイルには触れない", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-"));
  const path = join(dir, "app.db");
  try {
    const first = openDatabase(path, ["CREATE TABLE sample(n INTEGER)"]);
    first.close();
    const second = openDatabase(path, ["", "INSERT INTO sample VALUES (2)"]);
    second.close();
    writeFileSync(path + ".v1.personal.bak", "personal");
    expect(() => openDatabase(path, ["", "", "INVALID SQL"])).toThrow();
    expect(() => openDatabase(path, ["", "", "INVALID SQL"])).toThrow();
    const copies = readdirSync(dir).filter((f) => f.endsWith(".bak") && !f.includes("personal"));
    expect(copies).toHaveLength(1);
    expect(readFileSync(path + ".v1.personal.bak", "utf8")).toBe("personal");
    const copy = openDatabase(join(dir, copies[0]!), ["", ""]);
    expect(one(copy, "SELECT n FROM sample")?.n).toBe(2);
    copy.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("旧版の操作IDは引数を照合できないため再実行せず、保存済みの読み取り本文を消す", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-"));
  const path = join(dir, "app.db");
  try {
    const old = openDatabase(path, [initial, sending]);
    try {
      old.exec(`INSERT INTO op_receipts(op_id,op,actor,accepted_at,status,result)
        VALUES ('op_saved','mark_done','user',1,'succeeded','{}'),
               ('op_read','get_item','user',1,'succeeded','{"body":"private"}')`);
    } finally {
      old.close();
    }
    const backend = createBackend({ path });
    try {
      const { call, db } = backend;
      expect(one(db, "SELECT 1 FROM op_receipts WHERE result IS NOT NULL")).toBeUndefined();
      expect(call("mark_done", { item_id: "itm_D04" }, undefined, "op_saved")).toMatchObject({
        ok: false,
        error: { code: "duplicate" }
      });
      expect(one(db, "SELECT state FROM items WHERE id='itm_D04'")?.state).toBe("needs_decision");
      expect(call("mark_done", { item_id: "itm_D04" }, undefined, "op_new").ok).toBe(true);
      expect(one(db, "SELECT input_hash FROM op_receipts WHERE op_id='op_new'")?.input_hash).toMatch(
        /^[0-9a-f]{64}$/
      );
    } finally {
      backend.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("エンジンの一覧を表から外しても、案件・作業・設定とのつながりと並びが残る", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-"));
  const path = join(dir, "app.db");
  try {
    const demo = createBackend({ path });
    demo.close();
    const read = (db: ReturnType<typeof openDatabase>) => ({
      agents: all(db, "SELECT * FROM agents ORDER BY rowid").map((r) => ({ ...r })),
      items: all(db, "SELECT id,source,agent_id FROM items ORDER BY rowid"),
      runs: all(db, "SELECT id,agent_id FROM runs ORDER BY rowid"),
      messages: all(db, "SELECT id,engine FROM messages ORDER BY rowid"),
      automations: all(db, "SELECT id,engine FROM automations ORDER BY rowid"),
      turns: all(db, "SELECT id,engine FROM ask_turns ORDER BY rowid")
    });
    const db = openDatabase(path);
    const before = read(db);
    expect(before.agents.length).toBeGreaterThan(2);
    expect(before.runs.length).toBeGreaterThan(0);
    // もう一度かけても同じ（中身を写し替えるだけ）
    db.exec("BEGIN IMMEDIATE");
    db.exec(engineList);
    db.exec("COMMIT");
    expect(read(db)).toEqual(before);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    expect(() => db.exec("DELETE FROM agents")).toThrow();
    expect(() =>
      db.exec("INSERT INTO agents(id,engine,state,enabled) SELECT 'x',engine,state,1 FROM agents LIMIT 1")
    ).toThrow();
    db.exec("INSERT INTO agents(id,engine,state,enabled) VALUES ('new','later','not_installed',1)");
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("旧版で隠した相談を別々に戻し、続きとピンは開いていた相談に残す", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-chats-"));
  const path = join(dir, "app.db");
  try {
    const old = openDatabase(path, [initial, sending]);
    try {
      old.exec(`
        INSERT INTO items(id,state,origin,source,title,reason,prep,priority,priority_source,unread,arrived_at,state_changed_at)
          VALUES ('a','done','user','codex','A','fyi','none','medium','user',0,1,1),
                 ('b','done','user','codex','B','fyi','none','medium','user',0,1,1);
        INSERT INTO artifacts(id,item_id,trust,kind,name,data)
          VALUES ('art','a','user','file','file','{"kind":"file","src":"file:a/art.bin","size":1}');
        INSERT INTO ask_turns(id,item_id,seq,question,answer,state,engine,model,format,at,deleted_at)
          VALUES ('q2','a',1,'最初','一','done','codex','m','markdown',1,10),
                 ('q1','a',2,'続き','二','done','codex','m','markdown',2,10),
                 ('q3','a',3,'次','途中','answering','codex','m','markdown',11,20),
                 ('q4','a',4,'現在','四','done','codex','m','markdown',22,NULL),
                 ('q5','b',1,'別件','五','done','codex','m','markdown',1,10);
        INSERT INTO pins(id,item_id,artifact_id,n,page,path,fx,fy,x,y,sent,created_at)
          VALUES ('sent','a','art',1,0,'',0,0,0,0,1,21),('draft','a','art',2,0,'',0,0,0,0,0,23);
      `);
    } finally {
      old.close();
    }
    const db = openDatabase(path);
    try {
      const row = itemRow(db, "a")!;
      const { ask, pins } = detail(db, row);
      expect(ask.chats.map((c) => c.title)).toEqual(["現在", "次", "最初"]);
      expect(ask.chat_id).toBe(ask.chats[0]!.id);
      expect(ask.turns).toMatchObject([{ id: "q4", answer: "四" }]);
      expect(pins.map((p) => [p.id, p.sent, p.chat_id])).toEqual([
        ["sent", true, ask.chat_id],
        ["draft", false, ask.chat_id]
      ]);
      const history = (i: number) => detail(db, { ...row, ask_chat_id: ask.chats[i]!.id });
      expect(history(2)).toMatchObject({ ask: { turns: [{ answer: "一" }, { answer: "二" }] } });
      expect(history(1).ask.turns).toMatchObject([{ answer: "途中", state: "stopped" }]);
      expect(detail(db, itemRow(db, "b")!).ask).toMatchObject({
        chat_id: null,
        turns: [],
        chats: [{ title: "別件" }]
      });
      expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("差分の変わった所を、1つだけの形から、いくつも持てる形に移す", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE artifacts(kind TEXT, data TEXT); CREATE TABLE runs(id TEXT)");
  const lines = [{ sign: "+", text: '"a"' }];
  const file = (hunk: object | null) => ({ path: "a.ts", added: 1, removed: 0, hunk });
  const head = { kind: "code_change", added: 1, removed: 0, pull_request: null };
  const old = { old_start: 3, new_start: 4, context: "fn", lines, more: 7 };
  const save = db.prepare("INSERT INTO artifacts VALUES(?,?)");
  save.run("code_change", JSON.stringify({ ...head, files: [file(old), file(null)] }));
  save.run("code_change", JSON.stringify({ ...head, files: [] }));
  save.run("table", JSON.stringify({ files: [file(null)] }));
  db.exec(codeChanges);
  const [changed, empty, other] = db
    .prepare("SELECT data FROM artifacts")
    .all()
    .map((r) => JSON.parse(String(r.data)) as { files: unknown[] });
  expect(ArtifactContent.parse(changed)).toEqual({
    ...head,
    files: [
      {
        path: "a.ts",
        added: 1,
        removed: 0,
        hunks: [{ old_start: 3, new_start: 4, context: "fn", lines }],
        more: 7
      },
      { path: "a.ts", added: 1, removed: 0, hunks: [], more: 0 }
    ]
  });
  expect(empty?.files).toEqual([]);
  expect(other?.files).toEqual([file(null)]);
  db.close();
});
