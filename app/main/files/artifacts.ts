import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { isUtf8 } from "node:buffer";
import { id, type Db } from "../db";
import { fail, Failure } from "../ops/context";
import { imageType, type Storage } from "./storage";

const MiB = 1024 * 1024;
type Folder = { cwd: string; path: string; dev: number; ino: number };
const roots = new WeakMap<Db, Map<string, Folder>>();
// 実際にエンジンに渡した場所を固定する。作業中に設定やリンクが変わっても追わない。
export function bindFolder(db: Db, run: string, cwd?: string) {
  const map = roots.get(db) ?? new Map<string, Folder>();
  roots.set(db, map);
  map.delete(run);
  if (!cwd || !isAbsolute(cwd)) return;
  try {
    const path = realpathSync(cwd);
    const { dev, ino } = lstatSync(path);
    map.set(run, { cwd, path, dev, ino });
  } catch {
    /* 場所を確かめられない作業ではファイルを受け取らない */
  }
}
function invalid(): never {
  fail("invalid_request", "Use a visible regular file inside this workspace, without links.");
}
function inside(base: string, file: string) {
  const name = relative(base, file);
  return (
    name && !isAbsolute(name) && !name.split(sep).some((part) => part.startsWith(".") || part.includes(":"))
  );
}
function read(base: string, name: string, limit: number) {
  const path = resolve(base, name);
  if (!inside(base, path) || name.includes("\0")) invalid();
  // 途中のリンクとハードリンクも断り、開いた実体と読み終えた時点の実体を照合する。
  function check() {
    if (realpathSync.native(path) !== path) invalid();
    const s = lstatSync(path);
    if (!s.isFile() || s.nlink !== 1) invalid();
    if (s.size > limit) fail("too_large", "Reduce the file size.");
    return s;
  }
  const before = check();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (stat.ino !== before.ino || stat.dev !== before.dev || stat.size !== before.size) invalid();
    const bytes = Buffer.alloc(stat.size);
    let n = 0;
    while (n < bytes.length) {
      const count = readSync(fd, bytes, n, bytes.length - n, null);
      if (!count) invalid();
      n += count;
    }
    const after = check();
    if (after.ino !== stat.ino || after.dev !== stat.dev || after.ctimeMs !== stat.ctimeMs) invalid();
    return bytes;
  } finally {
    closeSync(fd);
  }
}
function utf8(data: Buffer) {
  if (!isUtf8(data) || data.includes(0)) invalid();
  return data.toString();
}
export interface PageFile {
  page: number;
  path: string;
  src: string;
  mime: string;
}
export function artifactImports(db: Db, run: string, storage: Storage, item: string) {
  function fromFolder<T>(fn: (base: string, local: (path: string) => string) => T) {
    const root = roots.get(db)?.get(run);
    if (!root) invalid();
    try {
      const s = lstatSync(root.path);
      if (!s.isDirectory() || s.ino !== root.ino || s.dev !== root.dev) invalid();
      return fn(root.path, (name) =>
        isAbsolute(name) && inside(root.cwd, name) ? relative(root.cwd, name) : name
      );
    } catch (e) {
      if (e instanceof Failure) throw e;
      return invalid();
    }
  }
  let left = 10 * MiB,
    count = 100;
  return {
    image: (path: string) => fromFolder((base, local) => read(base, local(path), 10 * MiB)),
    prototype: (pages: { name: string; path: string }[]) =>
      fromFolder((base, local) => {
        const files: PageFile[] = [];
        const html_pages = pages.map(({ name, path }, page) => {
          if (!/\.html?$/i.test(path)) invalid();
          path = local(path);
          const html = read(base, path, 2 * MiB);
          const source = utf8(html);
          if (!/<(?:!doctype\s+html|[a-z][\w-]*[\s/>])/i.test(source)) invalid();
          const dir = dirname(resolve(base, path));
          const seen = new Set<string>();
          function save(path: string, mime: string, data: Buffer) {
            if (--count < 0 || (left -= data.length) < 0)
              fail("too_large", "Use at most 100 files and 10 MiB for prototypes.");
            const src = "file:" + storage.write(item, id("art"), path === "/" ? "html" : "bin", data);
            files.push({ page, path, src, mime });
            return src;
          }
          const src = save("/", "text/html", html);
          function collect(text: string, url: URL, css = false) {
            const refs = css
              ? /(?:url\(\s*|@import\s+)["']?([^"'()\s]{1,2048})/gi
              : /\b(?:src|href)\s*=\s*(?:"([^"]{1,2048})"|'([^']{1,2048})'|([^\s>"']{1,2048}))/gi;
            for (const m of text.matchAll(refs)) {
              const ref = m[1] ?? m[2] ?? m[3] ?? "";
              if (/^(?:[\w+.-]+:|\/\/|#)/.test(ref)) continue;
              const next = new URL(ref, url);
              if (next.origin !== url.origin) continue;
              const local = decodeURIComponent(next.pathname);
              if (!local.startsWith("/root/") || local.includes("\\") || local.split("/").includes(".."))
                continue;
              const key = next.pathname.slice(5);
              const file = local.slice(6);
              const ext = extname(file).toLowerCase();
              if (![".css", ".js", ".mjs", ".png", ".jpg", ".jpeg", ".webp"].includes(ext) || seen.has(key))
                continue;
              seen.add(key);
              const bytes = read(dir, file, left);
              if (ext === ".css") {
                save(key, "text/css", bytes);
                collect(utf8(bytes), next, true);
              } else if (ext === ".js" || ext === ".mjs") {
                utf8(bytes);
                save(key, "text/javascript", bytes);
              } else {
                const type = imageType(bytes);
                if (!type) invalid();
                save(key, "image/" + type, bytes);
              }
            }
          }
          const url = new URL("https://local/root/");
          collect(source, url);
          collect(source, url, true);
          return { name, src };
        });
        return { files, html_pages };
      })
  };
}
