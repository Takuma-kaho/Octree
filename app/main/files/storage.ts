import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { demoFiles } from "../demo/files";
import type { WorkingFolder } from "./names";
import type { OpOutput, OpParsed } from "@shared/ops";
import type { Repo } from "@shared/model/world";
import { afterTransaction, all, one, type Db } from "../db";
import { resolveInside } from "../safe-path";

export interface Dialogs {
  focus?(): void;
  openExternal?(url: string): void;
  openNotificationSettings?(): void;
  listEditors(): Promise<OpOutput<"list_editors">["editors"]>;
  openFolder(editor: string, folder: WorkingFolder, file: OpParsed<"open_folder">["file"]): Promise<void>;
  findFiles(folder: WorkingFolder, names: string[]): Promise<OpOutput<"find_files">>;
  readFile(folder: WorkingFolder, path: string): Promise<OpOutput<"read_file">>;
  chooseFolder(near?: string): string | null | Promise<string | null>;
  saveExport(name: string): string | null | Promise<string | null>;
  createFolder(path: string): Promise<void>;
  listRepos(now: number): Promise<Repo[]>;
  cloneRepo(url: string, path: string): Promise<void>;
}
export const demoDialogs: Dialogs = {
  ...demoFiles,
  listEditors: () =>
    Promise.resolve([
      { id: "cursor", name: "Cursor", icon: null },
      { id: "vscode", name: "VS Code", icon: null },
      { id: "finder", name: "Finder", icon: null }
    ]),
  chooseFolder: () => null,
  saveExport: () => null,
  createFolder: () => Promise.resolve(),
  listRepos(now) {
    const repo = (name: string, hours: number, privateRepo: boolean) => ({
      name,
      url: "https://github.com/memo-app/" + name,
      private: privateRepo,
      updated_at: now - hours * 3600000
    });
    return Promise.resolve([
      repo("memo-app", 2, true),
      repo("minato-site", 24, true),
      repo("open-notes", 168, false)
    ]);
  },
  // 段階1では demo_folders に記録するだけで、通信もディスクへの書き込みもしない。
  cloneRepo: () => Promise.resolve()
};
export function imageType(b: Buffer) {
  if (
    b.length >= 24 &&
    b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) &&
    b.toString("latin1", 12, 16) === "IHDR"
  )
    return "png";
  if (b[0] === 255 && b[1] === 216 && b[2] === 255 && b.length > 4) return "jpeg";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 15) === "WEBPVP8") return "webp";
  return null;
}
function folder(root: string, name: string) {
  const path = resolveInside(root, name);
  if (!path || !lstatSync(path).isDirectory()) throw Error("保存場所が不正です");
  return path;
}
// 表示名・URLの拡張子を信用しない。途中のシンボリックリンクもたどらない。
export function readAttachment(root: string, path: string) {
  const match = /^([a-zA-Z0-9_-]+)\/(art_[a-zA-Z0-9_-]+\.[a-z0-9]{1,12})$/.exec(path);
  if (!match || !lstatSync(root).isDirectory()) throw Error("添付の場所が不正です");
  const file = resolveInside(folder(root, match[1]!), match[2]!);
  if (!file || !lstatSync(file).isFile()) throw Error("添付がありません");
  return readFileSync(file);
}
export function attachmentResponse(root: string, path: string) {
  try {
    const data = readAttachment(root, path);
    const type = imageType(data);
    return new Response(data, {
      headers: {
        "Content-Type": type ? "image/" + type : "application/octet-stream",
        "Content-Disposition": type ? "inline" : "attachment",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store"
      }
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
function size(path: string): number {
  const stat = lstatSync(path);
  if (stat.isDirectory()) return readdirSync(path).reduce((n, name) => n + size(join(path, name)), 0);
  return stat.isFile() ? stat.size : 0;
}

// 同じフォルダには、窓の部品（Chromium）が使うものも入る。数えるのは自分で作ったものだけ
const OWN_SETTINGS = new Set(["window.json", "folders.json", "secrets"]);

// 最初のスレッドと自動の作業が同じファイルを参照する場合がある。
const references = `SELECT file_path path FROM artifacts WHERE file_path IS NOT NULL
  UNION SELECT substr(json_extract(f.value,'$.src'),6) FROM artifacts a,json_each(a.pages) f WHERE f.type='object' AND a.kind='prototype'
  UNION SELECT substr(json_extract(f.value,'$.src'),6) FROM automations a,json_each(a.files) f
  UNION SELECT substr(json_extract(f.value,'$.src'),6) FROM ask_turns t,json_each(t.refs) f
  UNION SELECT substr(json_extract(f.value,'$.src'),6) FROM messages m,json_each(m.attachments) f
    WHERE json_extract(f.value,'$.kind') IN ('image','file')
  UNION SELECT substr(json_extract(image,'$.src'),6) FROM messages`;
export class Storage {
  private readonly temporary: boolean;
  readonly dir: string;
  constructor(
    private readonly db: Db,
    path?: string
  ) {
    this.temporary = !path || path === ":memory:";
    this.dir = this.temporary ? mkdtempSync(join(tmpdir(), "octree-files-")) : dirname(resolve(path!));
  }
  get root() {
    return join(this.dir, "files");
  }
  // 設定の Data に出す内訳。items は案件（データベース、成果物、作業用の写し）、settings は残りの小さなファイル
  sizes() {
    const of = (match: (name: string) => boolean) =>
      readdirSync(this.dir)
        .filter(match)
        .reduce((sum, name) => sum + size(join(this.dir, name)), 0);
    const items = (name: string) =>
      name.startsWith("app.db") || name === "files" || name === "copies" || name === "scratch";
    const logs = (name: string) => name === "logs";
    return { items: of(items), logs: of(logs), settings: of((n) => OWN_SETTINGS.has(n)) };
  }
  close() {
    if (this.temporary) rmSync(this.dir, { recursive: true, force: true });
  }
  write(owner: string, key: string, ext: string, data: Buffer) {
    if (!/^[a-zA-Z0-9_-]+$/.test(owner) || !/^art_[a-zA-Z0-9_-]+$/.test(key) || !/^[a-z0-9]{1,12}$/.test(ext))
      throw Error("保存先が不正です");
    // 全消去の片付けが失敗したまま保存すると、次の起動で新しい添付まで消えてしまう。
    if (one(this.db, "SELECT 1 FROM pending_reset")) throw Error("全消去の片付けが未完了です");
    const createdRoot = mkdirSync(this.root, { recursive: true, mode: 0o700 });
    if (!lstatSync(this.root).isDirectory()) throw Error("保存先が不正です");
    const dir = join(this.root, owner);
    const created = mkdirSync(dir, { recursive: true, mode: 0o700 });
    const name = key + "." + ext,
      file = join(folder(this.root, owner), name);
    let written = false;
    afterTransaction(this.db, (committed) => {
      if (committed) return;
      if (written) rmSync(file, { force: true });
      if (created && !readdirSync(dir).length) rmdirSync(dir);
      if (createdRoot && !readdirSync(this.root).length) rmdirSync(this.root);
    });
    writeFileSync(file, data, { flag: "wx", mode: 0o600 });
    written = true;
    return owner + "/" + name;
  }
  remove(path: string) {
    const match = /^([a-zA-Z0-9_-]+)\/(art_[a-zA-Z0-9_-]+\.[a-z0-9]{1,12})$/.exec(path);
    if (!match) throw Error("添付の場所が不正です");
    afterTransaction(this.db, (committed) => {
      if (!committed || one(this.db, `SELECT 1 FROM (${references}) WHERE path=?`, path)) return;
      const dir = join(this.root, match[1]!);
      if (
        !lstatSync(this.root, { throwIfNoEntry: false })?.isDirectory() ||
        !lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()
      )
        return;
      rmSync(join(dir, match[2]!), { force: true });
      if (!readdirSync(dir).length) rmdirSync(dir);
    });
  }
  // 案件が消えたあと、その添付をまだ使っているものがあるか
  uses(owner: string) {
    return !!one(
      this.db,
      `SELECT 1 FROM (${references}) WHERE substr(path,1,?)=?`,
      owner.length + 1,
      owner + "/"
    );
  }
  removeOwner(owner: string) {
    if (!/^[a-zA-Z0-9_-]+$/.test(owner)) throw Error("添付の場所が不正です");
    afterTransaction(this.db, (committed) => {
      const dir = join(this.root, owner);
      if (committed && lstatSync(dir, { throwIfNoEntry: false })?.isDirectory())
        rmSync(dir, { recursive: true, force: true });
    });
  }
  // 片付け中に終了しても、確定済みの全消去だけを再開する（処理ロジック10章）。
  clear() {
    this.db.exec("INSERT OR IGNORE INTO pending_reset VALUES(1)");
    afterTransaction(this.db, (committed) => {
      if (committed) this.finishReset();
    });
  }
  finishReset() {
    const names = readdirSync(this.dir).filter((n) =>
      /^app\.db\.v\d+\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.bak$/.test(n)
    );
    for (const name of ["files", "copies", "scratch", "secrets", "logs", ...names])
      rmSync(join(this.dir, name), { recursive: true, force: true });
    // 古い本文が空き領域にも書き込み履歴にも残らないよう、確定後に作り直す。
    this.db.exec("VACUUM");
    if (one(this.db, "PRAGMA wal_checkpoint(TRUNCATE)")?.busy) throw Error("データベースを使用中です");
    this.db.exec("DELETE FROM pending_reset; PRAGMA wal_checkpoint(TRUNCATE)");
  }
  recover() {
    if (one(this.db, "SELECT 1 FROM pending_reset")) this.finishReset();
    for (const entry of readdirSync(this.dir, { withFileTypes: true }))
      if (entry.name.startsWith(".delete-"))
        rmSync(join(this.dir, entry.name), { recursive: true, force: true });
    if (!lstatSync(this.root, { throwIfNoEntry: false })?.isDirectory()) return;
    const live = new Set(all(this.db, references).map((row) => row.path));
    for (const entry of readdirSync(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = join(this.root, entry.name);
      if (
        !one(
          this.db,
          "SELECT 1 FROM items WHERE id=? UNION ALL SELECT 1 FROM automations WHERE id=?",
          entry.name,
          entry.name
        )
      ) {
        rmSync(dir, { recursive: true, force: true });
        continue;
      }
      for (const file of readdirSync(dir, { withFileTypes: true }))
        if (file.isFile() && file.name.startsWith("art_") && !live.has(entry.name + "/" + file.name))
          rmSync(join(dir, file.name));
      if (!readdirSync(dir).length) rmdirSync(dir);
    }
  }
}
