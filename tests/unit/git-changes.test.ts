import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { createWorkspaces } from "../../app/main/git";

function repository() {
  const dir = mkdtempSync(join(tmpdir(), "changes-")),
    root = join(dir, "repo");
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(root);
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "commit.gpgSign=false",
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.org",
        ...args
      ],
      { cwd: root, encoding: "utf8", timeout: 5000 }
    ).trim();
  git("init", "-q");
  const work = createWorkspaces(dir);
  const write = (name: string, data: string | Buffer) => writeFileSync(join(root, name), data);
  return {
    root,
    dir,
    git,
    write,
    work,
    commit: () => {
      git("add", ".");
      git("commit", "-qm", "start", "--allow-empty");
    }
  };
}

it("実際の変更を拾い、作業前の編集・ステージ・HEAD・フックには触らない", async () => {
  const { root, git, write, work, commit } = repository();
  expect(await work.snapshot!(root)).toBeNull();
  write(".gitignore", "skip\n");
  write("gone", "gone\n");
  write("link", "old");
  write("dirty", "original\n");
  const lines = Array.from({ length: 30 }, (_, i) => String(i));
  write("many", lines.join("\n"));
  commit();
  write("dirty", "staged\n");
  git("add", "dirty");
  write("dirty", "unstaged\n");
  write("user", "mine");
  const head = git("rev-parse", "HEAD");
  const index = () => readFileSync(join(root, ".git/index"));
  const initial = index();
  write(".git/hooks/post-index-change", "#!/bin/sh\ntouch hook-ran\n");
  chmodSync(join(root, ".git/hooks/post-index-change"), 0o755);
  const start = (await work.snapshot!(root))!;
  lines[4] = "first";
  lines[22] = "last";
  write("many", lines.join("\n"));
  rmSync(join(root, "gone"));
  write("image", Buffer.from([0, 1, 2]));
  rmSync(join(root, "link"));
  symlinkSync("many", join(root, "link"));
  const name = '日本 語"\t\n.txt';
  execFileSync("/bin/sh", ["-c", 'printf "%s  \n" "$1/file" > "$2"', "generate", root, name], {
    cwd: root,
    timeout: 5000
  });
  write("skip", "ignored");
  write("large", Buffer.alloc(1024 * 1024 + 1));
  const result = (await work.changes!(root, start, start))!;
  expect(result).toMatchObject({ touched: true, change: { added: 4, removed: 4 } });
  expect(result.change.files.map((f) => f.path)).toEqual(["gone", "image", "link", "many", name]);
  expect(result.change.files[1]?.hunks).toEqual([]);
  expect(result.change.files[2]?.hunks).toHaveLength(2);
  expect(result.change.files[3]?.hunks.map((h) => [h.old_start, h.new_start, h.lines.length])).toEqual([
    [2, 2, 8],
    [20, 20, 8]
  ]);
  expect(result.change.files[4]?.hunks[0]?.lines).toEqual([{ sign: "+", text: "file  " }]);
  expect(await work.changedPaths!(root, result.base)).toEqual(["gone", "image", "link", "many", name]);
  expect(index()).toEqual(initial);
  expect(git("rev-parse", "HEAD")).toBe(head);
  expect(readFileSync(join(root, "dirty"), "utf8")).toBe("unstaged\n");
});

it("別コピーの下のフォルダだけを比べ、依頼の間の変更を除いて前回の追加と削除を引き継ぐ", async () => {
  const { root, dir, git, write, work, commit } = repository();
  mkdirSync(join(root, "sub"));
  write("sub/old", "old\n");
  write("sub/tracked", "start\n");
  commit();
  const copy = join(dir, "work");
  git("worktree", "add", "-q", "--detach", copy);
  const cwd = join(copy, "sub");
  const start = (await work.snapshot!(cwd))!;
  writeFileSync(join(copy, "other"), "outside");
  writeFileSync(join(cwd, "new"), "new");
  rmSync(join(cwd, "old"));
  writeFileSync(join(cwd, "tracked"), "edited");
  const first = (await work.changes!(cwd, start, start))!;
  expect(first.change.files.map((f) => f.path)).toEqual(["new", "old", "tracked"]);
  writeFileSync(join(cwd, "user"), "between");
  const next = (await work.snapshot!(cwd))!;
  const prior = (await createWorkspaces(dir).changes!(cwd, first.base, next))!;
  expect(prior.touched).toBe(false);
  expect(prior.change).toEqual(first.change);
  writeFileSync(join(cwd, "next"), "next");
  rmSync(join(cwd, "new"));
  const second = (await work.changes!(cwd, first.base, next))!;
  expect(second.touched).toBe(true);
  expect(await work.changedPaths!(cwd, second.base)).toEqual(["next", "old", "tracked"]);
  const lost = (await work.changes!(cwd, "0".repeat(40), next))!;
  expect(lost.change.files.map((f) => f.path)).toEqual(["new", "next"]);
});

it("表示を300ファイル・各400行に抑えても行数と対象は全部数える", async () => {
  const { root, write, work, commit } = repository();
  commit();
  const start = (await work.snapshot!(root))!;
  write("000", "line\n".repeat(410));
  for (let i = 1; i <= 300; i++) write(String(i), "one");
  const result = (await work.changes!(root, start, start))!;
  expect(result.change.added).toBe(710);
  expect(result.change.files).toHaveLength(300);
  expect(result.change.files[0]?.more).toBe(10);
  expect(result.change.files[0]?.hunks[0]?.lines).toHaveLength(400);
  expect(await work.changedPaths!(root, result.base)).toHaveLength(301);
});

it("はじめの回が読み取る前に止まっても、その回の変更を落とさない", async () => {
  const { root, write, work, commit } = repository();
  write("a", "a\n");
  commit();
  const first = (await work.snapshot!(root))!;
  write("a", "changed\n");
  const next = (await work.snapshot!(root))!;
  write("b", "b\n");
  const result = (await work.changes!(root, first, next))!;
  expect(result.change.files.map((f) => f.path)).toEqual(["a", "b"]);
  expect(await work.changedPaths!(root, result.base)).toEqual(["a", "b"]);
});

it("本人の Git の設定や、フォルダの外の食い違いがあっても読める", async () => {
  const { root, git, write, work, commit } = repository();
  mkdirSync(join(root, "sub"));
  write("sub/file", "1\n\n3\n4\n");
  write("outside", "base\n");
  commit();
  git("config", "diff.suppressBlankEmpty", "true");
  git("config", "core.autocrlf", "input");
  git("config", "core.safecrlf", "true");
  const main = git("branch", "--show-current");
  git("switch", "-qc", "other");
  write("outside", "theirs\n");
  commit();
  git("switch", "-q", main);
  write("outside", "ours\n");
  commit();
  expect(() => git("merge", "other")).toThrow();
  const cwd = join(root, "sub");
  const start = (await work.snapshot!(cwd))!;
  write("sub/file", "1\n\n3\nchanged\n");
  write("sub/mixed", "a\r\nb\n");
  const { change } = (await work.changes!(cwd, start, start))!;
  expect(change.files.map((f) => f.path)).toEqual(["file", "mixed"]);
  // 空の行も1行に数える。抜けると、行へのコメントがずれる
  expect(change.files[0]?.hunks[0]?.lines.map((l) => l.sign + l.text)).toEqual([
    " 1",
    " ",
    " 3",
    "-4",
    "+changed"
  ]);
  expect(git("ls-files", "--unmerged", "outside")).not.toBe("");
});

it("ファイルとフォルダが入れ替わっても、本人のものを作業のものにしない", async () => {
  const { root, write, work, commit } = repository();
  write("name", "before\n");
  commit();
  const start = (await work.snapshot!(root))!;
  write("name", "after\n");
  const first = (await work.changes!(root, start, start))!;
  rmSync(join(root, "name"));
  mkdirSync(join(root, "name"));
  write("name/mine", "mine\n");
  const next = (await work.snapshot!(root))!;
  write("more", "more\n");
  const second = (await work.changes!(root, first.base, next))!;
  expect(second.change.files.map((f) => f.path)).toEqual(["more"]);
  expect(await work.changedPaths!(root, second.base)).toEqual(["more"]);
});

it("1行だけの大きなファイルがあっても、ほかのファイルは見せる", async () => {
  const { root, write, work, commit } = repository();
  write("bundle", "a");
  write("small", "a\n");
  commit();
  const start = (await work.snapshot!(root))!;
  write("bundle", "b".repeat(17 * 1024 * 1024));
  write("small", "b\n");
  const { change } = (await work.changes!(root, start, start))!;
  expect(change.files.map((f) => f.path)).toEqual(["bundle", "small"]);
  expect(change.files[0]?.hunks[0]?.lines.at(-1)?.text).toHaveLength(1999);
  expect(change.files[1]?.hunks[0]?.lines.map((l) => l.text)).toEqual(["a", "b"]);
});
