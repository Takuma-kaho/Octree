import { isAbsolute, relative, resolve } from "node:path";
import type { OpOutput } from "@shared/ops";

export interface WorkingFolder {
  path: string;
  original: string | null;
  scratch: boolean;
}

export function inside(root: string, path: string) {
  const part = relative(root, path);
  return part && part !== ".." && !part.startsWith("../") && !isAbsolute(part) ? part : null;
}

// まずそのままの名前で探す。末尾の「:12」も名前の一部かもしれない。
export async function findNames(
  names: string[],
  roots: string[],
  exists: (path: string) => Promise<boolean>,
  list: () => Promise<string[]>
): Promise<OpOutput<"find_files">> {
  let paths: Promise<string[]> | undefined;
  async function lookup(name: string) {
    if (!name || name.includes("\0") || name.endsWith("/")) return null;
    if (isAbsolute(name)) {
      for (const root of roots) {
        const path = inside(root, name);
        if (path) return (await exists(path)) ? path : null;
      }
      return null;
    }
    const path = inside(roots[0]!, resolve(roots[0]!, name));
    if (!path || (await exists(path))) return path;
    paths ??= list();
    let found: string | null = null;
    for (const file of await paths) {
      if (!file.endsWith("/" + path) || file === found || !(await exists(file))) continue;
      if (found) return null;
      found = file;
    }
    return found;
  }
  const results = await Promise.all(
    names.map(async (name) => {
      const literal = await lookup(name);
      if (literal) return { name, path: literal, line: null };
      const match = /(?::(\d+)(?::\d+|-\d+)?|#L(\d+)(?:-L\d+)?)$/.exec(name);
      if (!match) return null;
      const line = Number(match[1] ?? match[2]);
      if (!Number.isSafeInteger(line) || line < 1) return null;
      const path = await lookup(name.slice(0, match.index));
      return path ? { name, path, line } : null;
    })
  );
  return { files: results.filter((result) => result !== null) };
}
