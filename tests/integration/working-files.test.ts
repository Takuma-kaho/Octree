import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { update } from "../../app/main/db";
import { workingFiles } from "../../app/main/files/working";
import * as git from "../../app/main/git/command";
import { createBackend } from "../../app/main/ops/entry";

const item_id = "itm_D01";
const path = "src/sync/queue.ts";
const missing = { ok: false, error: { code: "not_found" } };
function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "octree-read-")));
  const root = join(base, "copy");
  const original = join(base, "original");
  const backend = createBackend({ dialogs: workingFiles });
  onTestFinished(() => {
    vi.restoreAllMocks();
    backend.close();
    rmSync(base, { recursive: true, force: true });
  });
  mkdirSync(join(root, "src/sync"), { recursive: true });
  mkdirSync(join(original, "src/sync"), { recursive: true });
  writeFileSync(join(root, path), "copy");
  writeFileSync(join(original, path), "original");
  update(backend.db, "project_folders", "prj_01_0", { path: original });
  update(backend.db, "runs", "run_D01", { copy_path: root });
  return {
    root,
    original,
    backend,
    find: (...names: string[]) => backend.call("find_files", { item_id, names }),
    read: (path: string) => backend.call("read_file", { item_id, path })
  };
}

it("見本の作業では実ファイルを使わず、本人だけが探して読める", async () => {
  const backend = createBackend();
  onTestFinished(() => backend.close());
  const name = "queue.ts:21";
  const query = { item_id, names: [name, "missing"] };
  expect(await backend.call("find_files", query)).toEqual({
    ok: true,
    value: { files: [{ name, path, line: 21 }] }
  });
  const reply = await backend.call("read_file", { item_id, path });
  expect(reply).toMatchObject({ ok: true, value: { path, src: null, more: false } });
  expect(reply).toHaveProperty("value.text", expect.stringContaining("class SyncQueue"));
  expect(await backend.call("find_files", query, { actor: "system" })).toMatchObject({ ok: false });
  expect(await backend.call("read_file", { item_id, path }, { actor: "system" })).toMatchObject({
    ok: false
  });
});

it("行・列・範囲と実名を区別し、元の絶対パスも写しで読む。Git の一覧は一度だけ使う", async () => {
  const { root, original, find, read } = setup();
  const run = (...args: string[]) => execFileSync("git", args, { cwd: root, timeout: 5000 });
  run("init", "-q");
  run("add", "--", path);
  writeFileSync(join(root, ".gitignore"), "ignored/\n");
  mkdirSync(join(root, "ignored"));
  writeFileSync(join(root, "ignored/queue.ts"), "");
  writeFileSync(join(root, "src/sync/queue.ts:2"), "");
  writeFileSync(join(root, "src/sync/new.ts"), "");
  writeFileSync(join(root, "src/index.ts"), "");
  writeFileSync(join(root, "src/sync/index.ts"), "");
  const command = vi.spyOn(git, "command");
  const names = [
    "./" + path,
    "queue.ts:12",
    "sync/queue.ts:12:5",
    path + ":12-20",
    join(original, path) + "#L12",
    join(root, path) + "#L12-L20"
  ];
  expect(await find(...names, "queue.ts:2", "new.ts", "index.ts", "ueue.ts", "queue.ts:0")).toEqual({
    ok: true,
    value: {
      files: [
        ...names.map((name, i) => ({ name, path, line: i ? 12 : null })),
        { name: "queue.ts:2", path: path + ":2", line: null },
        { name: "new.ts", path: "src/sync/new.ts", line: null }
      ]
    }
  });
  expect(command).toHaveBeenCalledTimes(1);
  expect(await read(path)).toMatchObject({ value: { path, text: "copy" } });
  command.mockRejectedValueOnce(Error("timeout"));
  expect(await find("queue.ts", path)).toEqual({
    ok: true,
    value: { files: [{ name: path, path, line: null }] }
  });
});

it("外へのリンク・フォルダ・パイプ・消えたファイルを開かない。作業場所がなければ空の一覧", async () => {
  const { root, original, backend, find, read } = setup();
  const outside = join(original, path);
  const empty = { ok: true, value: { files: [] } };
  symlinkSync(original, join(root, "escape"));
  symlinkSync(path, join(root, "link"));
  execFileSync("mkfifo", [join(root, "pipe")], { timeout: 5000 });
  const invalid = ["../original/" + path, "escape/" + path, "/dev/null", "src", "pipe", "bad\0name"];
  expect(await find(...invalid, "link")).toEqual({
    ok: true,
    value: { files: [{ name: "link", path: "link", line: null }] }
  });
  for (const name of [...invalid, outside]) expect(await read(name)).toMatchObject(missing);
  expect(await read("link")).toMatchObject({ value: { text: "copy" } });
  rmSync(join(root, path));
  symlinkSync(outside, join(root, path));
  expect(await read("link")).toMatchObject(missing);
  rmSync(root, { recursive: true });
  expect(await find(path)).toEqual(empty);
  expect(await read(path)).toMatchObject(missing);
  expect(await backend.call("find_files", { item_id: "itm_missing", names: [path] })).toEqual(empty);
});

it("UTF-8 は行末までで切り、バイナリや拡張子だけの画像、5 MB 超の画像は返さない", async () => {
  const { root, read } = setup();
  function save(name: string, data: string | Buffer) {
    writeFileSync(join(root, name), data);
    return read(name);
  }
  const lines = "行\r\n".repeat(5000);
  expect(await save("a", lines)).toMatchObject({ value: { text: lines, more: false } });
  expect(await save("a", lines + "次")).toMatchObject({ value: { text: lines, more: true } });
  expect(await save("a", "a\n" + "字".repeat(150000))).toMatchObject({ value: { text: "a\n", more: true } });
  expect(await save("a", "x".repeat(500000))).toMatchObject({
    value: { text: "x".repeat(400 * 1024), more: true }
  });
  const unsupported = { value: { text: null, src: null, more: false } };
  expect(await save("a", "a\0b")).toMatchObject(unsupported);
  expect(await save("a", Buffer.from([0xff]))).toMatchObject(unsupported);
  expect(await save("a.jpg", "text")).toMatchObject(unsupported);
  expect(await save("a.svg", "<html/>")).toMatchObject(unsupported);
  for (const [ext, mime, data] of [
    ["png", "png", Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001", "hex")],
    ["jpg", "jpeg", Buffer.from("ffd8ff0011", "hex")],
    ["gif", "gif", Buffer.from("GIF89a")],
    ["webp", "webp", Buffer.from("RIFF1234WEBPVP8 ")],
    ["svg", "svg+xml", Buffer.from('<?xml version="1.0"?><svg/>')]
  ] as const) {
    expect(await save("a." + ext, data)).toMatchObject({
      value: { text: null, src: `data:image/${mime};base64,${data.toString("base64")}`, more: false }
    });
  }
  truncateSync(join(root, "a.jpg"), 5 * 1024 * 1024 + 1);
  expect(await read("a.jpg")).toMatchObject(unsupported);
});
