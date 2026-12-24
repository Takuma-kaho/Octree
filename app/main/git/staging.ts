import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { all, run, type Db } from "../db";
import { fail } from "../ops/context";
import { expand } from ".";

// 予約ごとの箱だけを消す。公開済みの行き先は、異常終了後も本人のもの。
export function staging(path: string, token: string) {
  const destination = expand(path);
  const parent = dirname(destination);
  const box = join(parent, ".octree-" + token);
  const marker = join(box, "owner");
  const work = join(box, "work");
  function owned() {
    if (
      !lstatSync(box, { throwIfNoEntry: false })?.isDirectory() ||
      !lstatSync(marker, { throwIfNoEntry: false })?.isFile()
    )
      return false;
    return readFileSync(marker, "utf8") === token;
  }
  return {
    start() {
      mkdirSync(parent, { recursive: true });
      mkdirSync(box, { mode: 0o700 });
      writeFileSync(marker, token, { flag: "wx", mode: 0o600 });
      return work;
    },
    publish() {
      if (!owned() || lstatSync(destination, { throwIfNoEntry: false }))
        fail("duplicate", "Choose another folder name.");
      renameSync(work, destination);
    },
    async cleanup() {
      if (owned()) await rm(box, { recursive: true, force: true });
    },
    recover() {
      if (owned()) rmSync(box, { recursive: true, force: true });
    }
  };
}

export function recoverFolders(db: Db, live: boolean) {
  for (const row of all(db, "SELECT * FROM folder_jobs")) {
    if (live && typeof row.path === "string" && /^job_[0-9a-f-]{36}$/.test(String(row.token)))
      staging(row.path, String(row.token)).recover();
    run(db, "DELETE FROM folder_jobs WHERE token=?", row.token!);
  }
}
