import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { resolveInside } from "../safe-path";

export interface Dialogs {
  chooseFolder(): string | null;
  saveExport(name: string): string | null;
  createFolder(name: string, github: boolean): { path: string; github_repo: string | null };
}
export const demoDialogs: Dialogs = {
  chooseFolder: () => null,
  saveExport: () => null,
  createFolder(name, github) {
    const slug =
      name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "new-project";
    return { path: "~/Developer/" + slug, github_repo: github ? slug : null };
  }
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
const OWN_SETTINGS = new Set(["window.json", "secrets"]);

export class Storage {
  private readonly temporary: boolean;
  readonly dir: string;
  private readonly rollback: (() => void)[] = [];
  private readonly cleanup: (() => void)[] = [];
  constructor(path?: string) {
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
    const items = (name: string) => name.startsWith("app.db") || name === "files" || name === "copies";
    const logs = (name: string) => name === "logs";
    return { items: of(items), logs: of(logs), settings: of((n) => OWN_SETTINGS.has(n)) };
  }
  close() {
    if (this.temporary) rmSync(this.dir, { recursive: true, force: true });
  }
  write(owner: string, key: string, ext: string, data: Buffer) {
    if (!/^[a-zA-Z0-9_-]+$/.test(owner) || !/^art_[a-zA-Z0-9_-]+$/.test(key) || !/^[a-z0-9]{1,12}$/.test(ext))
      throw Error("保存先が不正です");
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    if (!lstatSync(this.root).isDirectory()) throw Error("保存先が不正です");
    mkdirSync(join(this.root, owner), { recursive: true, mode: 0o700 });
    const name = key + "." + ext,
      file = join(folder(this.root, owner), name);
    writeFileSync(file, data, { flag: "wx", mode: 0o600 });
    this.rollback.push(() => rmSync(file, { force: true }));
    return owner + "/" + name;
  }
  // DB の書き込みが失敗したら元のフォルダを戻せるよう、確定前は名前だけを変える。
  clear() {
    for (const name of [
      "files",
      "copies",
      "secrets",
      ...readdirSync(this.dir).filter((n) =>
        /^app\.db\.v\d+\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.bak$/.test(n)
      )
    ]) {
      const from = join(this.dir, name);
      if (!existsSync(from)) continue;
      const to = join(this.dir, ".delete-" + randomUUID());
      renameSync(from, to);
      this.rollback.push(() => renameSync(to, from));
      this.cleanup.push(() => rmSync(to, { recursive: true, force: true }));
    }
  }
  // 通知を受けて再度操作が呼ばれても、外側の書き込みを巻き戻さない。
  begin() {
    const start = this.rollback.length,
      end = this.cleanup.length;
    return (committed: boolean) => {
      const rollback = this.rollback.splice(start);
      const cleanup = this.cleanup.splice(end);
      for (const action of committed ? cleanup : rollback.reverse()) action();
    };
  }
}
