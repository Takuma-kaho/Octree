import { constants } from "node:fs";
import { lstat, open, realpath, type FileHandle } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import type { OpOutput } from "@shared/ops";
import { directory, expand } from "../git";
import { command } from "../git/command";
import { fail } from "../ops/context";
import { findNames, inside, type WorkingFolder } from "./names";
import { imageType, type Dialogs } from "./storage";

const textLimit = 400 * 1024;
const imageLimit = 5 * 1024 * 1024;
const images = new Map([
  [".png", "png"],
  [".jpg", "jpeg"],
  [".jpeg", "jpeg"],
  [".gif", "gif"],
  [".webp", "webp"],
  [".svg", "svg+xml"]
]);

// 外付けディスクなどの応答がなくても、画面を待たせ続けない。
export async function limited<T>(work: Promise<T>) {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Error("timeout")), 5000);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export async function workingRoot({ path, scratch }: WorkingFolder) {
  if (scratch && (!(await lstat(dirname(path))).isDirectory() || !(await lstat(path)).isDirectory()))
    throw Error("folder");
  return directory(path);
}

async function regular(root: string, name: string) {
  const path = inside(root, resolve(root, name));
  if (!path) return null;
  const full = await realpath(join(root, path));
  if (!inside(root, full)) return null;
  const info = await lstat(full);
  return info.isFile() ? { root, path, full, info } : null;
}

export function workingFile(folder: WorkingFolder, name: string) {
  return limited(workingRoot(folder).then((root) => regular(root, name)))
    .catch(() => null)
    .then((file) => file ?? fail("not_found", "Check that the file still exists."));
}

async function find(folder: WorkingFolder, names: string[]) {
  const root = await workingRoot(folder);
  const roots = [root, expand(folder.path)];
  if (folder.original) {
    const original = expand(folder.original);
    if (isAbsolute(original)) {
      roots.push(original);
      if (names.some(isAbsolute)) roots.push(await realpath(original).catch(() => original));
    }
  }
  return findNames(
    names,
    roots,
    (path) => regular(root, path).then(Boolean, () => false),
    async () => {
      const files = await command(
        "git",
        [
          "-c",
          "core.fsmonitor=false",
          "ls-files",
          "--cached",
          "--others",
          "--exclude-standard",
          "-z",
          "--",
          "."
        ],
        root,
        { GIT_NO_LAZY_FETCH: "1" },
        3000
      ).catch(() => "");
      return files.split("\0");
    }
  );
}

function validImage(data: Buffer, type: string) {
  if (type === "gif") return /^GIF8[79]a/.test(data.toString("latin1", 0, 6));
  if (type === "svg+xml") {
    if (data.includes(0)) return false;
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(data);
    const header = /\s*(?:<\?xml[^>]*>|<!--[\s\S]*?-->|<!DOCTYPE svg[^>]*>)/y;
    let start = 0;
    while (header.test(xml)) start = header.lastIndex;
    return /^\s*<svg[\s/>]/.test(xml.slice(start));
  }
  return imageType(data) === type;
}

async function contents(handle: FileHandle, path: string, size: number): Promise<OpOutput<"read_file">> {
  const unsupported = { path, src: null, text: null, more: false };
  const type = images.get(extname(path).toLowerCase());
  if (type && size > imageLimit) return unsupported;
  const data = Buffer.allocUnsafe(Math.min(size, type ? imageLimit : textLimit));
  let end = 0;
  let lines = 0;
  // 読んでいるあいだに短くなることがある
  let all = false;
  while (end < data.length && lines < 5000) {
    const { bytesRead } = await handle.read(data, end, Math.min(data.length - end, 64 * 1024));
    all = !bytesRead;
    if (all) break;
    const start = end;
    end += bytesRead;
    if (!type) {
      for (let i = start; i < end; i++) {
        if (data[i] === 10 && ++lines === 5000) {
          end = i + 1;
          break;
        }
      }
    }
  }
  const bytes = data.subarray(0, end);
  try {
    if (type) {
      if (end !== size || !validImage(bytes, type)) return unsupported;
      return { ...unsupported, src: `data:image/${type};base64,${bytes.toString("base64")}` };
    }
    if (bytes.includes(0)) return unsupported;
    const more = !all && end < size;
    // バイト数の上限で文字や行を分断しない。
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: more });
    // 1行だけの大きなファイルは、行の途中まで見せる
    const last = more ? text.lastIndexOf("\n") + 1 : 0;
    return { ...unsupported, text: last ? text.slice(0, last) : text, more };
  } catch {
    return unsupported;
  }
}

async function read(file: Awaited<ReturnType<typeof workingFile>>) {
  const { root, path, full, info } = file;
  // 確認後にパイプやリンクに替わっても待たず、開いたファイルが同じかを読み出す前に確かめる。
  const handle = await open(full, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const current = await handle.stat();
    if (
      !current.isFile() ||
      current.dev !== info.dev ||
      current.ino !== info.ino ||
      (await realpath(join(root, path))) !== full
    )
      throw Error("file");
    return await contents(handle, path, current.size);
  } finally {
    await handle.close();
  }
}

export const workingFiles: Pick<Dialogs, "findFiles" | "readFile"> = {
  findFiles: (folder, names) => limited(find(folder, names)).catch(() => ({ files: [] })),
  async readFile(folder, path) {
    const file = await workingFile(folder, path);
    return limited(read(file)).catch(() => fail("not_found", "Check that the file still exists."));
  }
};
