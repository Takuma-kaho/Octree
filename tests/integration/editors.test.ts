import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { insert, one, update } from "../../app/main/db";
import { createBackend } from "../../app/main/ops/entry";
import { editorDialogs } from "../../app/main/platform/editors";

const { installed, execute, started, ending, thumbnail } = vi.hoisted(() => ({
  installed: new Set<string>(),
  execute: vi.fn((_file: string, _args: string[], _options: object, done: (error?: Error) => void) => done()),
  // エディタ付属のコマンド。ending：終わり方（null なら動き続ける）
  started: vi.fn(),
  ending: new (class {
    code: number | null = 0;
  })(),
  thumbnail: vi.fn((path: string) =>
    path === "/Applications/Cursor.app"
      ? Promise.reject(Error())
      : Promise.resolve({ isEmpty: () => false, toDataURL: () => "data:image/png;base64,WA==" })
  )
}));
vi.mock("electron", () => ({ nativeImage: { createThumbnailFromPath: thumbnail } }));
vi.mock("node:child_process", async (load) => ({
  ...(await load<typeof import("node:child_process")>()),
  execFile: execute,
  spawn: (...args: unknown[]) => {
    started(...args);
    const child = Object.assign(new EventEmitter(), { unref() {}, kill: () => expect.unreachable() });
    const { code } = ending;
    if (code !== null) setTimeout(() => (child.emit("exit", code), child.emit("close")));
    return child;
  }
}));
vi.mock("node:fs/promises", async (load) => {
  const fs = await load<typeof import("node:fs/promises")>();
  return {
    ...fs,
    access: (path: string) => {
      if (!path.endsWith(".app")) return fs.access(path);
      return installed.has(path) ? Promise.resolve() : Promise.reject(Error());
    }
  };
});
afterEach(() => {
  installed.clear();
  ending.code = 0;
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const input = { item_id: "itm_D01", editor: "vscode" };
const code = "/Applications/Visual Studio Code.app";
const ok = { ok: true, value: {} };
const missing = { ok: false, error: { code: "not_found" } };
it("見本では3つだけを出し、アプリを開かない。本人以外は呼べない", async () => {
  const backend = createBackend();
  try {
    expect(await backend.call("list_editors", {})).toEqual({
      ok: true,
      value: {
        editors: [
          { id: "cursor", name: "Cursor", icon: null },
          { id: "vscode", name: "VS Code", icon: null },
          { id: "finder", name: "Finder", icon: null }
        ]
      }
    });
    expect(await backend.call("open_folder", input)).toEqual(ok);
    expect(await backend.call("list_editors", {}, { actor: "system" })).toMatchObject({ ok: false });
    expect(await backend.call("open_folder", input, { actor: "system" })).toMatchObject({ ok: false });
    expect(execute).not.toHaveBeenCalled();
    expect(thumbnail).not.toHaveBeenCalled();
  } finally {
    backend.close();
  }
});

it("3か所で見つけたものだけを順に並べ、絵が取れなくても最後に Finder を出す", async () => {
  installed.add(join(homedir(), "Applications/WebStorm.app"));
  installed.add("/Applications/Utilities/Zed.app");
  installed.add(code);
  installed.add("/Applications/Antigravity IDE.app");
  for (const name of ["IntelliJ IDEA", "Sublime Text", "Xcode", "Windsurf", "Cursor"])
    installed.add("/Applications/" + name + ".app");
  installed.add("/Applications/Utilities/Cursor.app");
  const backend = createBackend({ dialogs: editorDialogs });
  try {
    const icon = "data:image/png;base64,WA==";
    expect(await backend.call("list_editors", {})).toEqual({
      ok: true,
      value: {
        editors: [
          { id: "cursor", name: "Cursor", icon: null },
          { id: "vscode", name: "VS Code", icon },
          { id: "windsurf", name: "Windsurf", icon },
          { id: "zed", name: "Zed", icon },
          { id: "antigravity", name: "Antigravity IDE", icon },
          { id: "xcode", name: "Xcode", icon },
          { id: "sublime", name: "Sublime Text", icon },
          { id: "idea", name: "IntelliJ IDEA", icon },
          { id: "webstorm", name: "WebStorm", icon },
          { id: "finder", name: "Finder", icon }
        ]
      }
    });
    expect(thumbnail).toHaveBeenCalledWith("/Applications/Cursor.app", { width: 64, height: 64 });
    installed.clear();
    installed.add("/Applications/Antigravity.app");
    expect(await backend.call("list_editors", {})).toEqual({
      ok: true,
      value: { editors: [{ id: "finder", name: "Finder", icon }] }
    });
    expect(await backend.call("open_folder", input)).toMatchObject({
      error: { code: "not_found", hint: "Choose another app to open this folder." }
    });
    expect(await backend.call("open_folder", { ...input, editor: "/Applications/Cursor.app" })).toMatchObject(
      missing
    );
    expect(execute).not.toHaveBeenCalled();
  } finally {
    backend.close();
  }
});

it("最新の作業の写し、指定フォルダ、先頭、プロジェクトなしを開き分け、消えた場所は開かない", async () => {
  installed.add(code);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octree-editors-")));
  const backend = createBackend({ dialogs: editorDialogs });
  const { db } = backend;
  try {
    const copy = join(root, "copy $(pwd); #");
    const chosen = join(root, "chosen");
    const first = join(root, "first");
    const scratch = join(root, "scratch");
    for (const folder of [copy, chosen, first, scratch]) mkdirSync(folder);
    update(db, "project_folders", "prj_01_0", { path: first });
    update(db, "project_folders", "prj_01_1", { path: chosen });
    insert(db, "runs", {
      ...one(db, "SELECT * FROM runs WHERE id='run_D01'"),
      id: "run_new",
      folder_id: "prj_01_1",
      copy_path: copy
    });
    async function opens(folder: string) {
      expect(await backend.call("open_folder", input)).toEqual(ok);
      expect(execute).toHaveBeenLastCalledWith(
        "/usr/bin/open",
        ["-a", code, folder],
        expect.objectContaining({ timeout: 5000 }),
        expect.any(Function)
      );
    }
    await opens(copy);
    rmSync(copy, { recursive: true });
    expect(await backend.call("open_folder", input)).toMatchObject({
      error: { code: "not_found", hint: "Check that the working folder still exists." }
    });
    update(db, "runs", "run_new", { copy_path: "rebuild/" });
    await opens(chosen);
    update(db, "runs", "run_new", { folder_id: null, copy_path: null });
    await opens(first);
    update(db, "items", input.item_id, { project_id: null });
    update(db, "runs", "run_new", { scratch_path: scratch });
    await opens(scratch);
    rmSync(scratch, { recursive: true });
    symlinkSync(first, scratch);
    expect(await backend.call("open_folder", input)).toMatchObject(missing);
    expect(execute).toHaveBeenCalledTimes(4);
  } finally {
    backend.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it("ファイルと行を各アプリに渡し、起動コマンドが使えないときだけファイルを直接開く", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octree-open-")));
  const backend = createBackend({ dialogs: editorDialogs });
  const path = "--help $(pwd); #.ts";
  const full = join(root, path);
  const line = full + ":21";
  const go = [root, "--goto", line];
  const open = (editor: string, line: number | null = 21) =>
    backend.call("open_folder", { ...input, editor, file: { path, line } });
  try {
    writeFileSync(full, "text");
    update(backend.db, "runs", "run_D01", { copy_path: root });
    for (const key of ["ELECTRON_RUN_AS_NODE", "ELECTRON_RENDERER_URL", "NODE_OPTIONS", "NODE_PATH"])
      vi.stubEnv(key, "test");
    for (const [id, name, command, args] of [
      ["cursor", "Cursor", "Resources/app/bin/cursor", ["--classic", ...go]],
      ["vscode", "Visual Studio Code", "Resources/app/bin/code", go],
      ["windsurf", "Windsurf", "Resources/app/bin/windsurf", go],
      ["zed", "Zed", "MacOS/cli", [root, line]],
      ["antigravity", "Antigravity IDE", "Resources/app/bin/antigravity-ide", go],
      ["xcode", "Xcode", "Developer/usr/bin/xed", ["--line", "21", full]],
      ["sublime", "Sublime Text", "SharedSupport/bin/subl", [root, line]],
      ["idea", "IntelliJ IDEA", "MacOS/idea", [root, "--line", "21", full]],
      ["webstorm", "WebStorm", "MacOS/webstorm", [root, "--line", "21", full]]
    ] as const) {
      const bundle = "/Applications/" + name + ".app";
      installed.add(bundle);
      expect(await open(id)).toEqual(ok);
      expect(started.mock.calls.at(-1)?.slice(0, 2)).toEqual([join(bundle, "Contents", command), args]);
    }
    expect(await open("finder")).toEqual(ok);
    expect(execute.mock.calls.at(-1)?.slice(0, 2)).toEqual(["/usr/bin/open", ["-R", full]]);
    for (const id of ["idea", "zed", "vscode", "xcode"]) {
      expect(await open(id, null)).toEqual(ok);
      expect(started.mock.calls.at(-1)?.[1]).toEqual(id === "xcode" ? [full] : [root, full]);
    }
    expect(execute).toHaveBeenCalledTimes(1);
    ending.code = 1;
    expect(await open("vscode")).toEqual(ok);
    expect(execute.mock.calls.at(-1)?.slice(0, 2)).toEqual(["/usr/bin/open", ["-a", code, full]]);
    // 本体がそのまま動き続けても、止めず、二重にも開かない
    ending.code = null;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const kept = open("idea");
    await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(15));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await kept).toEqual(ok);
    vi.useRealTimers();
    expect(execute).toHaveBeenCalledTimes(2);
    for (const [, , options] of [...execute.mock.calls, ...started.mock.calls]) {
      expect(options).toMatchObject({ env: { PATH: process.env.PATH } });
      expect(
        Object.keys((options as { env: object }).env).filter((key) => /^(ELECTRON_|NODE_)/.test(key))
      ).toEqual([]);
    }
    rmSync(full);
    symlinkSync("/dev/null", full);
    expect(await open("vscode")).toMatchObject(missing);
    expect(started).toHaveBeenCalledTimes(15);
  } finally {
    backend.close();
    rmSync(root, { recursive: true, force: true });
  }
});
