import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createBackend } from "../../app/main/ops/entry";
import { initial } from "../../app/main/db/migrations/001-initial";
import { sending } from "../../app/main/db/migrations/002-sending";
import { all, openDatabase, one } from "../../app/main/db";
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
