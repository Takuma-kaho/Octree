import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from "node:sqlite";
import { initial } from "./migrations/001-initial";

import { sending } from "./migrations/002-sending";

export type Db = DatabaseSync;
export type Row = Record<string, SQLOutputValue>;
export const id = (prefix: string) => prefix + "_" + randomUUID();
export function transaction<T>(db: Db, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = work();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function openDatabase(path = ":memory:", migrations = [initial, sending]): Db {
  const existing = path !== ":memory:" && existsSync(path) && statSync(path).size > 0;
  const db = new DatabaseSync(path);
  try {
    if (!existing) db.exec("PRAGMA auto_vacuum=INCREMENTAL");
    db.exec(
      "PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL"
    );
    const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
    if (version > migrations.length) throw Error("このデータには新しい版が必要です");
    if (version < migrations.length) {
      // WAL に残っている変更も含む、一貫したコピーを作る。
      if (existing) db.prepare("VACUUM INTO ?").run(path + ".v" + version + "." + randomUUID() + ".bak");
      transaction(db, () =>
        migrations.slice(version).forEach((sql, i) => {
          db.exec(sql);
          db.exec("PRAGMA user_version=" + (version + i + 1));
        })
      );
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export const all = (db: Db, sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params);
export const one = (db: Db, sql: string, ...params: SQLInputValue[]) => db.prepare(sql).get(...params);
export const run = (db: Db, sql: string, ...params: SQLInputValue[]) => db.prepare(sql).run(...params);
export const json = (value: unknown): unknown =>
  typeof value === "string" ? (JSON.parse(value) as unknown) : null;
function encode(value: unknown): SQLInputValue {
  if (value === null || typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return Number(value);
  return JSON.stringify(value);
}
function column(key: string) {
  if (!/^[a-z_]+$/.test(key)) throw Error("列名が不正です");
  return '"' + key + '"';
}
// 表と列は内部で指定し、値だけを束縛する。
export function insert(db: Db, table: string, row: Record<string, unknown>) {
  const keys = Object.keys(row);
  run(
    db,
    `INSERT INTO ${column(table)} (${keys.map(column).join()}) VALUES (${keys.map(() => "?").join()})`,
    ...Object.values(row).map(encode)
  );
}
export function update(db: Db, table: string, key: string, row: Record<string, unknown>) {
  run(
    db,
    `UPDATE ${column(table)} SET ${Object.keys(row)
      .map((k) => column(k) + "=?")
      .join()} WHERE id=?`,
    ...Object.values(row).map(encode),
    key
  );
}
