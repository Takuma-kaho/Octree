import { createHash } from "node:crypto";
import { mkdir, realpath, stat, lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Workspaces } from "../engines/types";
import { Failure, fail } from "../ops/context";
import { command } from "./command";

export function expand(path: string) {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}
async function directory(path: string) {
  const full = expand(path);
  if (isAbsolute(full) && (await stat(full).catch(() => null))?.isDirectory()) return realpath(full);
  return fail("not_found", "Choose an existing folder.");
}
function branchFor(key: string) {
  return "octree/" + createHash("sha256").update(key).digest("hex").slice(0, 16);
}
export function createWorkspaces(dataDir: string): Workspaces {
  const copies = resolve(dataDir, "copies");
  return {
    resolve: directory,
    async createCopy(folder, key) {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(key)) fail("invalid_request", "Choose a valid copy ID.");
      const source = await directory(folder);
      const git = (...args: string[]) => command("git", args, source);
      try {
        if ((await git("rev-parse", "--is-inside-work-tree")) !== "true") return null;
      } catch (error) {
        if (error instanceof Failure && error.code === "not_found") return null;
        throw error;
      }
      if (
        (await git("status", "--porcelain=v2", "--branch", "--untracked-files=no")).startsWith(
          "# branch.oid (initial)"
        )
      )
        return null;
      const root = await git("rev-parse", "--show-toplevel");
      const branch = branchFor(key);
      await mkdir(copies, { recursive: true, mode: 0o700 });
      if (!(await lstat(copies)).isDirectory()) fail("not_allowed", "Check the copies folder.");
      const target = join(await realpath(copies), key);
      await git("worktree", "add", "-b", branch, target, "HEAD");
      const path = join(target, relative(root, source));
      if (!(await lstat(path).catch(() => null))?.isDirectory()) {
        await this.removeCopy(target);
        return null;
      }
      return { path, branch };
    },
    async removeCopy(path) {
      try {
        if (!(await lstat(copies)).isDirectory()) return false;
        const parent = await realpath(copies);
        const key = relative(parent, await directory(path)).split(sep)[0]!;
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(key)) return false;
        const target = join(parent, key);
        const git = (...args: string[]) => command("git", args, target);
        const branch = branchFor(key);
        if (
          (await git("rev-parse", "--show-toplevel")) !== target ||
          (await git("branch", "--show-current")) !== branch
        )
          return false;
        if (
          await git("status", "--porcelain", "--untracked-files=all", "--ignored", "--ignore-submodules=none")
        )
          return false;
        const refs = await git(
          "for-each-ref",
          "--contains=HEAD",
          "--format=%(refname)",
          "refs/heads",
          "refs/remotes"
        );
        if (!refs.split("\n").some((ref) => ref && ref !== "refs/heads/" + branch)) return false;
        const common = await git("rev-parse", "--path-format=absolute", "--git-common-dir");
        await command("git", ["worktree", "remove", target], common);
        return true;
      } catch {
        return false;
      }
    }
  };
}
