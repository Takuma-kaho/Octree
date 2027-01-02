import { createHash } from "node:crypto";
import { command } from "./command";
import { fail } from "../ops/context";

// コミットと push の前に動く、本人の見回りやテストを待つ長さ
const HOOKS_MS = 5 * 60 * 1000;
export function repository(cwd: string, repo: string, check: () => void, timeout = 30000) {
  const git = (...args: string[]) => command("git", args, cwd, {}, timeout);
  async function remote() {
    // pushurl があるときは、取得元でなく実際の送り先を照合する。複数への一括送信はしない
    for (const name of (await git("remote")).split("\n")) {
      if (!name || name.startsWith("-")) continue;
      const url = await git("remote", "get-url", "--push", "--all", name);
      const match =
        /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
          url
        );
      if (match?.[1]?.toLowerCase() === repo.toLowerCase()) return name;
    }
    fail("not_connected", "Check the GitHub remote for this folder.");
  }
  async function counterpart() {
    const branch = await git("branch", "--show-current");
    if (!branch) return;
    const name = await remote();
    const ref = "refs/remotes/" + name + "/" + branch;
    if ((await git("for-each-ref", "--format=%(refname)", ref)) === ref) return branch;
  }
  async function push(
    input: { branch: string; commit_message: string },
    base: string,
    existing: string | null,
    separate: boolean,
    paths: string[],
    key: string
  ) {
    const name = await remote();
    const local = await git("branch", "--show-current");
    const create = !separate && (!local || local === base);
    // 別のコピーの手元の枝は、片付けるときの目印。送り先だけを提案された名前にする
    const chosen = existing || (create || separate ? input.branch : local);
    if (!chosen || chosen.startsWith("-") || chosen.includes("@{") || chosen === "HEAD")
      fail("invalid_request", "Choose a valid Git branch name.");
    await git("check-ref-format", "--branch", chosen).catch(() =>
      fail("invalid_request", "Choose a valid Git branch name.")
    );
    const tail = "-" + createHash("sha256").update(key).digest("hex").slice(0, 8),
      suffix = chosen + tail;
    // 共用のフォルダで別の枝にいたら、その枝のコミットまで PR に混ざる
    if (existing && !separate && existing !== local && existing !== local + tail)
      fail("busy", "Switch back to the pull request branch (" + existing + ") first.");
    const refs = (
      await git("ls-remote", "--heads", name, ...[base, chosen, suffix].map((x) => "refs/heads/" + x))
    ).split("\n");
    const tip = (branch: string) =>
      refs.find((line) => line.endsWith("\trefs/heads/" + branch))?.split("\t")[0];
    const before = await git("rev-parse", "HEAD");
    // 途中で止まっても、同じ枝の送信をやり直せるよう、枝の末尾は作業ごとに固定する
    const taken = tip(chosen);
    const ours =
      taken &&
      !create &&
      (separate
        ? taken === before && taken !== tip(base)
        : taken === before || (await git("merge-base", before, taken).catch(() => "")) === taken);
    const mine = create
      ? (
          await git(
            "for-each-ref",
            "--format=%(refname:short)",
            "refs/heads/" + chosen,
            "refs/heads/" + suffix
          )
        ).split("\n")
      : [];
    const branch =
      !existing && (chosen === base || (taken && !ours) || mine.includes(chosen)) ? suffix : chosen;
    if (
      branch === base ||
      (branch === suffix && !existing && ((tip(branch) && tip(branch) !== before) || mine.includes(suffix)))
    )
      fail("busy", "Choose another branch name.");
    // 既にコミットしたファイルは除く。ファイル名の * や : を Git の指定と解釈させない
    const status = paths.length
      ? await git(
          "--literal-pathspecs",
          "status",
          "--porcelain=v1",
          "-z",
          "--no-renames",
          "--untracked-files=all",
          "--",
          ...paths
        )
      : "";
    const files = status
      .split("\0")
      .filter(Boolean)
      .map((line) => line.slice(3));
    const prefix = await git("rev-parse", "--show-prefix");
    const relative = files.map((f) => f.slice(prefix.length));
    const allowed = new Set(paths);
    if (files.some((f, i) => !f.startsWith(prefix) || !allowed.has(relative[i]!))) fail("invalid_request");
    if (!files.length && !existing && before === tip(base))
      fail("invalid_request", "There are no changes to push.");
    if ((await git("rev-parse", "HEAD")) !== before || (await git("branch", "--show-current")) !== local)
      fail("busy");
    check();
    if (create && !existing) await git("switch", "-c", branch);
    if (files.length) {
      const fresh = status
        .split("\0")
        .filter((line) => line.startsWith("?? "))
        .map((line) => line.slice(3 + prefix.length));
      // 新しいファイルだけを予告登録する。ほかのステージはコミットにもフックにも混ぜない
      if (fresh.length) await git("--literal-pathspecs", "add", "-N", "--", ...fresh);
      check();
      await command(
        "git",
        ["--literal-pathspecs", "commit", "--only", "-m", input.commit_message, "--", ...relative],
        cwd,
        {},
        HOOKS_MS,
        undefined,
        true
      );
    }
    const head = await git("rev-parse", "HEAD");
    if (tip(branch) !== head) {
      if (
        (await remote()) !== name ||
        (await git("branch", "--show-current")) !== (create && !existing ? branch : local)
      )
        fail("busy");
      check();
      await command(
        "git",
        ["-c", "push.followTags=false", "push", "--no-force", name, "HEAD:refs/heads/" + branch],
        cwd,
        {},
        HOOKS_MS,
        undefined,
        true
      );
    }
    return { branch, head };
  }
  return { counterpart, push };
}
