import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openDatabase, one } from "../../app/main/db";

it("既存のDBを更新前にコピーし失敗時は全体を戻す", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-"));
  try {
    const path = join(dir, "app.db");
    const db = openDatabase(path);
    expect(one(db, "PRAGMA auto_vacuum")?.auto_vacuum).toBe(2);
    expect(one(db, "PRAGMA journal_mode")?.journal_mode).toBe("wal");
    expect(one(db, "PRAGMA foreign_keys")?.foreign_keys).toBe(1);
    expect(() => db.exec("INSERT INTO logs(id,actor,op,at) VALUES ('x','unknown','reply',1)")).toThrow();
    db.exec("INSERT INTO logs(id,actor,op,at) VALUES ('x','user','reply',1)");
    expect(() => db.exec("INSERT INTO settings VALUES ('notify',json_quote('unknown'),1)")).toThrow();
    db.close();
    expect(() => openDatabase(path, ["", "", "DELETE FROM logs", "INVALID SQL"])).toThrow();
    for (const file of [path, join(dir, readdirSync(dir).find((f) => f.endsWith(".bak")) ?? "")]) {
      const copy = openDatabase(file);
      expect(one(copy, "SELECT op FROM logs")?.op).toBe("reply");
      copy.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
