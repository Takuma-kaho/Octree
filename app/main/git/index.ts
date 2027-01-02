import { createHash } from "node:crypto";
import { mkdir, realpath, stat, lstat, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Workspaces } from "../engines/types";
import { Failure, fail } from "../ops/context";
import { snapshot, changes, changedPaths } from "./changes";
import { command } from "./command";

export function expand(path: string) {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}
export async function directory(path: string) {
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
    snapshot,
    changes,
    changedPaths,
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
      const original = await git("branch", "--show-current");
      await git("worktree", "add", "-b", branch, target, "HEAD");
      // Git がコピーと一緒に消す管理領域に、作成元と枝を記録する。
      try {
        const admin = await command("git", ["rev-parse", "--absolute-git-dir"], target);
        await writeFile(join(admin, "octree-source"), JSON.stringify({ source, original, branch }), {
          flag: "wx"
        });
      } catch {
        // 作成元を記録できないコピーは、そのまま使って自動削除しない。
      }
      const path = join(target, relative(root, source));
      if (!(await lstat(path).catch(() => null))?.isDirectory()) {
        await this.removeCopy(target);
        return null;
      }
      return { path, branch };
    },
    async copyMissing(path) {
      if (!(await lstat(copies)).isDirectory()) return false;
      const parent = await realpath(copies);
      const key = relative(parent, path).split(sep)[0]!;
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(key)) return false;
      try {
        await lstat(join(parent, key));
        return false;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "ENOENT";
      }
    },
    async removeCopy(path, unused = () => true) {
      try {
        if (!(await lstat(copies)).isDirectory()) return false;
        const parent = await realpath(copies);
        if ((await directory(path)) !== path) return false;
        const key = relative(parent, path).split(sep)[0]!;
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(key)) return false;
        const target = join(parent, key);
        const git = (...args: string[]) => command("git", args, target);
        const branch = branchFor(key);
        if (
          (await git("rev-parse", "--show-toplevel")) !== target ||
          (await git("branch", "--show-current")) !== branch
        )
          return false;
        const admin = await git("rev-parse", "--absolute-git-dir");
        const meta = JSON.parse(await readFile(join(admin, "octree-source"), "utf8")) as Record<
          string,
          unknown
        >;
        if (meta.branch !== branch || typeof meta.source !== "string" || typeof meta.original !== "string")
          return false;
        const source = await directory(meta.source);
        if (source !== meta.source) return false;
        const base = (...args: string[]) => command("git", args, source);
        const common = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
        if ((await base(...common)) !== (await git(...common))) return false;
        const current = await base("branch", "--show-current");
        if (!current || current === branch) return false;
        const head = await git("rev-parse", "HEAD");
        const refs = ["refs/heads/" + current];
        if (meta.original) {
          const upstream = await base("for-each-ref", "--format=%(upstream)", "refs/heads/" + meta.original);
          if (upstream.startsWith("refs/remotes/") && !upstream.includes("\n")) refs.push(upstream);
        }
        // squash は、取り込み後の全ファイルが一致するときだけ認める。
        let merged: { ref: string; tip: string } | undefined;
        for (const ref of refs) {
          const tip = await base("rev-parse", "--verify", ref);
          const ancestor = await base("merge-base", head, tip);
          const [copyTree, tipTree, baseTree] =
            ancestor === head
              ? []
              : (await base("rev-parse", head + "^{tree}", tip + "^{tree}", ancestor + "^{tree}")).split(
                  "\n"
                );
          if (ancestor === head || (copyTree && tipTree === copyTree && baseTree && baseTree !== copyTree)) {
            merged = { ref, tip };
            break;
          }
        }
        if (
          !merged ||
          (await git("status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"))
        )
          return false;
        const ref = "refs/heads/" + branch;
        if (
          (await base("worktree", "list", "--porcelain"))
            .split("\n")
            .filter((line) => line === "branch " + ref).length !== 1 ||
          (await base("branch", "--show-current")) !== current ||
          (await base("rev-parse", "--verify", merged.ref)) !== merged.tip ||
          (await git("symbolic-ref", "HEAD")) !== ref ||
          (await git("rev-parse", "HEAD")) !== head ||
          !unused()
        )
          return false;
        await base("worktree", "remove", target);
        // 別の場所で使われた枝、先端が動いた枝は残す。
        if (
          (await base("rev-parse", "--verify", merged.ref)) === merged.tip &&
          !(await base("for-each-ref", "--format=%(worktreepath)", ref))
        )
          await base("update-ref", "-d", ref, head);
        return true;
      } catch {
        return false;
      }
    }
  };
}
