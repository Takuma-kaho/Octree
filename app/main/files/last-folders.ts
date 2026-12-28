// OS の「開く」「保存」の窓を、どこから始めるか。何も渡さないと、Mac は両方で同じ「前に使った場所」を開く
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, sep } from "node:path";
import { expand } from "../git";

type Kind = "chosen" | "exported";
const isFolder = (path: string) => !!statSync(path, { throwIfNoEntry: false })?.isDirectory();
// ホームの中なら ~/ で始まる形にする
export const shortPath = (path: string) =>
  path.startsWith(homedir() + sep) ? "~/" + path.slice(homedir().length + 1).replaceAll("\\", "/") : path;

export function lastFolders(file: string) {
  function read(): Partial<Record<Kind, string>> {
    try {
      const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
      return saved && typeof saved === "object" ? saved : {};
    } catch {
      return {};
    }
  }
  return {
    // near がもうなければ、残っている上のフォルダから
    near(path: string) {
      let at = expand(path);
      while (!isFolder(at) && dirname(at) !== at) at = dirname(at);
      return at;
    },
    last(kind: Kind) {
      const path = read()[kind];
      return typeof path === "string" && isFolder(path) ? path : undefined;
    },
    remember(kind: Kind, path: string) {
      try {
        writeFileSync(file, JSON.stringify({ ...read(), [kind]: dirname(path) }), { mode: 0o600 });
      } catch {
        // 覚えられなくても、選ぶのは止めない
      }
    }
  };
}
