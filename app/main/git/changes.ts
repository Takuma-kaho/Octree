import { copyFile, lstat, mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FolderChanges } from "../engines/types";
import { display } from "../files/display";
import { command } from "./command";

type Git = (args: string[], input?: string, line?: (line: string) => void) => Promise<string>;
const diff = [
  "diff",
  "--no-renames",
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--relative",
  "--submodule=short"
];
// 1行に出す長さ。まとめて1行にしたファイルもある
const LINE = 2000;
const paths = (output: string) => output.split("\0").filter(Boolean);

// 作業コピーごとの index を複製する。更新時のフックや監視も本人のものを動かさない。
async function read<T>(cwd: string, use: (git: Git, tree: string) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), "octree-index-"));
  const path = join(dir, "index");
  const git: Git = (args, input, line) =>
    command(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.splitIndex=false",
        "-c",
        "submodule.recurse=false",
        // 本人の設定で、行が抜けたり、読めなくなったりしないように
        "-c",
        "diff.suppressBlankEmpty=false",
        "-c",
        "diff.ignoreSubmodules=none",
        "-c",
        "core.safecrlf=false",
        ...args
      ],
      cwd,
      { GIT_NO_LAZY_FETCH: "1" },
      5000,
      { path, input, line }
    );
  try {
    await git(["rev-parse", "--verify", "HEAD"]);
    const source = await command(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-path", "index"],
      cwd,
      {},
      5000
    );
    const index = await lstat(source);
    await copyFile(source, path);
    // 同じ秒に同じ長さで書き換えたファイルを Git が見逃さないようにする。
    await utimes(path, index.atime, Math.floor(index.mtimeMs / 1000));
    const edited = paths(await git(["ls-files", "--modified", "-z", "--", "."]));
    // 解決していない食い違いが1つでも残ると tree にできない。このフォルダの外のものも、いまの中身にする
    const unmerged = paths(await git(["ls-files", "--unmerged", "-z", "--", ":/"])).map((row) =>
      row.slice(row.indexOf("\t") + 1)
    );
    const stale = new Set([...edited, ...unmerged]);
    if (stale.size)
      await git(["update-index", "--add", "--remove", "-z", "--stdin"], [...stale].join("\0") + "\0");
    const untracked = paths(await git(["ls-files", "--others", "--exclude-standard", "-z", "--", "."]));
    const include: string[] = [];
    for (let i = 0; i < untracked.length; i += 64) {
      await Promise.all(
        untracked.slice(i, i + 64).map(async (name) => {
          // 動いているサーバーなどの一時ファイルは、調べるあいだに消えることがある
          const file = await lstat(join(cwd, name)).catch(() => null);
          if (file && (file.isFile() || file.isSymbolicLink()) && file.size <= 1024 * 1024)
            include.push(name);
        })
      );
    }
    if (include.length) await git(["update-index", "--add", "-z", "--stdin"], include.join("\0") + "\0");
    return await use(git, await git(["write-tree"]));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function snapshot(cwd: string) {
  return read(cwd, (_, tree) => Promise.resolve(tree)).catch(() => null);
}

// 前回の前後を1つの tree に取っておく。前だけでは、依頼の合間に増えた変更と区別できない。
async function previous(git: Git, base: string) {
  const entries = await git(["ls-tree", "--full-tree", base, "--", "octree-after", "octree-before"]);
  const match = /^040000 tree (\w+)\toctree-after\n040000 tree (\w+)\toctree-before$/.exec(entries);
  return match ? { before: match[2]!, after: match[1]! } : null;
}
async function beforeTree(git: Git, base: string, start: string) {
  if (base === start) return start;
  // はじめの回が読み取りの前に止まっていたら、base はまだ作業前の姿そのもの。そこからの変更は、その回のもの。
  // 古い tree が Git に片づけられていたら、今回から数える。
  const prior = await previous(git, base).catch(() => undefined);
  if (prior === undefined) return start;
  if (!prior) return base;
  if (prior.after === start) return prior.before;
  // 今回の開始時点に、前回までに触ったファイルだけ元の内容を戻す。追加ファイルは取り除く。
  const raw = paths(
    await git([...diff, "--no-relative", "--raw", "--no-abbrev", "-z", prior.before, prior.after, "--", "."])
  );
  if (!raw.length) return start;
  const remove: string[] = [],
    restore: string[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    const [mode, , hash] = raw[i]!.slice(1).split(" ");
    const name = raw[i + 1]!;
    if (mode === "000000") remove.push("0 " + hash + "\t" + name);
    else restore.push(mode + " " + hash + "\t" + name);
  }
  await git(["read-tree", start]);
  await git(["update-index", "-z", "--index-info"], [...remove, ...restore].join("\0") + "\0");
  const before = await git(["write-tree"]);
  // 本人が同じ名前でファイルとフォルダを入れ替えていると、戻したときに本人のものが押し出される。そのときも今回から数える
  const own = new Set(raw.filter((_, i) => i % 2));
  const moved = paths(await git([...diff, "--no-relative", "--name-only", "-z", start, before, "--", "."]));
  return moved.every((name) => own.has(name)) ? before : start;
}

async function content(git: Git, cwd: string, before: string, tree: string) {
  const change: FolderChanges["change"] = {
    kind: "code_change",
    files: [],
    added: 0,
    removed: 0,
    pull_request: null
  };
  if (before === tree) return change;
  // ファイル名はパッチの見出しから読まず、同じ順番の NUL 区切りの集計から取る。
  const stats = await git([...diff, "--numstat", "-z", before, tree, "--", "."]);
  for (const row of paths(stats)) {
    const [, plus, minus, path] = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(row)!;
    const added = Number(plus) || 0,
      removed = Number(minus) || 0;
    change.added += added;
    change.removed += removed;
    if (change.files.length < 300) change.files.push({ path: path!, added, removed, hunks: [], more: 0 });
  }
  if (!change.files.length) return change;
  let file: (typeof change.files)[number] | undefined;
  let index = 0,
    shown = 0,
    last = "",
    inHunk = false;
  await git(
    [
      "--literal-pathspecs",
      ...diff,
      "--unified=3",
      "--inter-hunk-context=0",
      before,
      tree,
      "--",
      ...change.files.map((f) => f.path)
    ],
    undefined,
    (line) => {
      if (line.startsWith("diff --git ")) {
        // 種類が変わったファイルは、削除と追加で同じ見出しが2度続く。
        if (line !== last) {
          file = change.files[index++];
          shown = 0;
          last = line;
        }
        inHunk = false;
        return;
      }
      if (!file) return;
      const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)/.exec(line);
      if (header) {
        inHunk = true;
        if (shown < 400)
          file.hunks.push({
            old_start: Number(header[1]),
            new_start: Number(header[2]),
            context: display(cwd, header[3]!),
            lines: []
          });
        return;
      }
      const sign = line[0],
        hunk = file.hunks.at(-1);
      if (!inHunk || !hunk || (sign !== " " && sign !== "+" && sign !== "-")) return;
      if (shown++ < 400)
        hunk.lines.push({ sign, text: display(cwd, line.slice(1, LINE).replace(/\r$/, "")) });
      else file.more++;
    }
  );
  return change;
}

export function changes(cwd: string, base: string, start: string): Promise<FolderChanges | null> {
  return read(cwd, async (git, tree) => {
    const before = await beforeTree(git, base, start);
    const change = await content(git, cwd, before, tree);
    const touched =
      before === start
        ? !!change.files.length
        : !!(await git([...diff, "--name-only", "-z", start, tree, "--", "."]));
    const next = await git(
      ["mktree"],
      `040000 tree ${tree}\toctree-after\n040000 tree ${before}\toctree-before\n`
    );
    return { base: next, touched, change };
  }).catch(() => null);
}

export function changedPaths(cwd: string, base: string) {
  return read(cwd, async (git, tree) => {
    const prior = await previous(git, base);
    const names = async (to: string) =>
      paths(await git([...diff, "--name-only", "-z", prior?.before ?? base, to, "--", "."]));
    const current = await names(tree);
    if (!prior || prior.after === tree) return current;
    const known = new Set(await names(prior.after));
    return current.filter((name) => known.has(name));
  });
}
