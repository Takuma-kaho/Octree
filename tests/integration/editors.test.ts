import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { insert, one, update } from "../../app/main/db";
import { createBackend } from "../../app/main/ops/entry";
import { editorDialogs } from "../../app/main/platform/editors";

const { installed, execute, thumbnail } = vi.hoisted(() => ({
  installed: new Set<string>(),
  execute: vi.fn((_file: string, _args: string[], _options: object, done: () => void) => done()),
  thumbnail: vi.fn(() =>
    Promise.resolve({ isEmpty: () => false, toDataURL: () => "data:image/png;base64,WA==" })
  )
}));
vi.mock("electron", () => ({ nativeImage: { createThumbnailFromPath: thumbnail } }));
vi.mock("node:child_process", async (load) => ({
  ...(await load<typeof import("node:child_process")>()),
  execFile: execute
}));
vi.mock("node:fs", async (load) => {
  const fs = await load<typeof import("node:fs")>();
  return {
    ...fs,
    existsSync: (path: string) => (path.endsWith(".app") ? installed.has(path) : fs.existsSync(path))
  };
});
afterEach(() => {
  installed.clear();
  vi.clearAllMocks();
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
  for (const name of ["IntelliJ IDEA", "Sublime Text", "Xcode", "Windsurf", "Cursor"])
    installed.add("/Applications/" + name + ".app");
  installed.add("/Applications/Utilities/Cursor.app");
  thumbnail.mockRejectedValueOnce(Error());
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
        { timeout: 5000 },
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
