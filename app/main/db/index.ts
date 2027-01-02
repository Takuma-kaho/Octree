import { routine } from "./migrations/015-routine";
import { outside } from "./migrations/016-outside";
import { calendar } from "./migrations/017-calendar";
import { eventPlans } from "./migrations/018-event-plans";
import { issueMoves } from "./migrations/019-issue-moves";
import { messageQuotes } from "./migrations/020-message-quotes";
import { similar } from "./migrations/021-similar";
import { engineList } from "./migrations/022-engine-list";
import { saveLocation } from "./migrations/023-save-location";
import { ruleTrust } from "./migrations/025-rule-trust";
import { prioritySenders } from "./migrations/027-priority-senders";
import { pulls } from "./migrations/029-pulls";
import { codeChanges } from "./migrations/028-code-changes";
import { askChats } from "./migrations/026-ask-chats";
import { continueOnOpen } from "./migrations/024-continue-on-open";
import { autoResume } from "./migrations/013-auto-resume";
import { connections } from "./migrations/014-connections";
import { consultation } from "./migrations/011-consultation";
import { scratch } from "./migrations/012-scratch";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from "node:sqlite";
import { initial } from "./migrations/001-initial";
import { sending } from "./migrations/002-sending";
import { receipts } from "./migrations/003-receipts";
import { work } from "./migrations/004-work";
import { messageFiles } from "./migrations/005-message-files";
import { postImages } from "./migrations/006-post-images";
import { threadDetails } from "./migrations/007-thread-details";
import { folderIcon } from "./migrations/008-folder-icon";
import { folders } from "./migrations/010-folders";
import { appLogin } from "./migrations/009-app-login";

export type Db = DatabaseSync;
export type Row = Record<string, SQLOutputValue>;
export const id = (prefix: string) => prefix + "_" + randomUUID();
// 操作と送信担当のどちらが取り消しても、対応する書き込みが確定してからファイルを消す。
type Finish = (committed: boolean) => void;
const pending = new WeakMap<Db, Finish[]>();
export function afterTransaction(db: Db, action: Finish) {
  const actions = pending.get(db);
  if (!actions) throw Error("書き込みの外です");
  actions.push(action);
}
export function transaction<T>(db: Db, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  const actions: Finish[] = [];
  pending.set(db, actions);
  let committed = false;
  try {
    const value = work();
    db.exec("COMMIT");
    committed = true;
    return value;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  } finally {
    pending.delete(db);
    for (const action of committed ? actions : actions.reverse()) action(committed);
  }
}

function copyBeforeMigration(db: Db, path: string, version: number) {
  const dir = dirname(path);
  const prefix = basename(path) + ".v";
  const latest = prefix + version + "." + randomUUID() + ".bak";
  // WAL を含むコピーが完成してから、このDBの自動コピーだけを片付ける。
  db.prepare("VACUUM INTO ?").run(join(dir, latest));
  const backup = /^\d+\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.bak$/;
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (
      file.isFile() &&
      file.name !== latest &&
      file.name.startsWith(prefix) &&
      backup.test(file.name.slice(prefix.length))
    )
      unlinkSync(join(dir, file.name));
  }
}

export function openDatabase(
  path = ":memory:",
  migrations = [
    initial,
    sending,
    receipts,
    work,
    messageFiles,
    postImages,
    threadDetails,
    folderIcon,
    appLogin,
    folders,
    consultation,
    scratch,
    autoResume,
    connections,
    routine,
    outside,
    calendar,
    eventPlans,
    issueMoves,
    messageQuotes,
    similar,
    engineList,
    saveLocation,
    continueOnOpen,
    ruleTrust,
    askChats,
    prioritySenders,
    codeChanges,
    pulls
  ]
): Db {
  const existing = path !== ":memory:" && existsSync(path) && statSync(path).size > 0;
  const db = new DatabaseSync(path);
  try {
    if (!existing) db.exec("PRAGMA auto_vacuum=INCREMENTAL");
    db.exec(
      "PRAGMA secure_delete=ON; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL"
    );
    const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
    if (version > migrations.length) throw Error("このデータには新しい版が必要です");
    if (version < migrations.length) {
      if (existing) copyBeforeMigration(db, path, version);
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
