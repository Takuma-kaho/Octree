import { existsSync, lstatSync, readlinkSync, renameSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export class ModeMismatch extends Error {
  constructor() {
    super("本物と見本には別のデータフォルダを指定してください");
  }
}

// 旧版の判定は移行 010 とそろえる。移す前にデータベースを書き換えない
function isSample(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const has = (name: string) =>
      db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
    if (has("database_mode")) return db.prepare("SELECT mode FROM database_mode").get()?.mode === "demo";
    const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
    return (
      version > 0 &&
      version < 10 &&
      has("items") &&
      has("settings") &&
      !!db.prepare("SELECT 1 FROM settings UNION ALL SELECT 1 FROM items LIMIT 1").get()
    );
  } finally {
    db.close();
  }
}

export function moveSample(dir: string) {
  const path = join(dir, "app.db");
  if (!existsSync(path)) return;
  // 動いている旧版のフォルダは移さず、Electron の二重起動防止に任せる
  const lock = join(dir, "SingletonLock");
  if (lstatSync(lock, { throwIfNoEntry: false })?.isSymbolicLink()) {
    const pid = Number(readlinkSync(lock).split("-").at(-1));
    if (Number.isSafeInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    }
  }
  if (!isSample(path)) return;
  const base = dir + " Sample";
  const dated = base + " " + new Date().toISOString().slice(0, 10);
  let target = base;
  for (let n = 1; lstatSync(target, { throwIfNoEntry: false }); n++)
    target = n === 1 ? dated : dated + "-" + n;
  // 同じ親の中で一度に移す。新しいフォルダは成功してから作る
  renameSync(dir, target);
}
