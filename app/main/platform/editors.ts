import { nativeImage } from "electron";
import { execFile, spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Dialogs } from "../files/storage";
import { limited, workingFile, workingFiles, workingRoot } from "../files/working";
import { fail, Failure } from "../ops/context";

const execute = promisify(execFile);
const roots = ["/Applications", "/Applications/Utilities", join(homedir(), "Applications")];
const apps = [
  { id: "cursor", name: "Cursor", cli: "Resources/app/bin/cursor" },
  { id: "vscode", name: "VS Code", bundle: "Visual Studio Code", cli: "Resources/app/bin/code" },
  { id: "windsurf", name: "Windsurf", cli: "Resources/app/bin/windsurf" },
  { id: "zed", name: "Zed", cli: "MacOS/cli" },
  { id: "antigravity", name: "Antigravity IDE", cli: "Resources/app/bin/antigravity-ide" },
  { id: "xcode", name: "Xcode", cli: "Developer/usr/bin/xed" },
  { id: "sublime", name: "Sublime Text", cli: "SharedSupport/bin/subl" },
  { id: "idea", name: "IntelliJ IDEA", cli: "MacOS/idea" },
  { id: "webstorm", name: "WebStorm", cli: "MacOS/webstorm" },
  { id: "finder", name: "Finder" }
];
async function appPath(app: (typeof apps)[number]) {
  if (app.id === "finder") return "/System/Library/CoreServices/Finder.app";
  for (const root of roots) {
    const path = join(root, (app.bundle ?? app.name) + ".app");
    try {
      await access(path);
      return path;
    } catch {
      continue;
    }
  }
}
async function loadIcon(path: string) {
  try {
    const image = await limited(nativeImage.createThumbnailFromPath(path, { width: 64, height: 64 }));
    return image.isEmpty() ? null : image.toDataURL();
  } catch {
    return null;
  }
}

function editorArgs(editor: string, root: string, path: string, line: number | null) {
  const target = line ? path + ":" + line : path;
  switch (editor) {
    case "zed":
    case "sublime":
      return [root, target];
    case "idea":
    case "webstorm":
    case "xcode":
      return [...(editor === "xcode" ? [] : [root]), ...(line ? ["--line", String(line)] : []), path];
    default:
      return [...(editor === "cursor" ? ["--classic"] : []), root, ...(line ? ["--goto"] : []), target];
  }
}

function editorEnvironment() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(ELECTRON_|NODE_|OCTREE_)/i.test(key)) delete env[key];
  return env;
}

const launch = (args: string[]) =>
  limited(execute("/usr/bin/open", args, { timeout: 5000, env: editorEnvironment() }));
// エディタ付属のコマンド。起動した本体がそのまま動き続けることもあるので、すぐの失敗だけを待ち、止めない
function start(program: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(program, args, { detached: true, stdio: "ignore", env: editorEnvironment() });
    const timer = setTimeout(resolve, 5000);
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(Error("editor"))));
    child.once("close", () => clearTimeout(timer));
    child.unref();
  });
}

export const editorDialogs: Pick<Dialogs, "listEditors" | "openFolder" | "findFiles" | "readFile"> = {
  ...workingFiles,
  async listEditors() {
    const editors = await Promise.all(
      apps.map(async (app) => {
        const path = await limited(appPath(app)).catch(() => null);
        return path ? { id: app.id, name: app.name, icon: await loadIcon(path) } : null;
      })
    );
    return editors.filter((editor) => editor !== null);
  },
  async openFolder(editor, folder, file) {
    // 一覧を開いた後で消えていることもある。画面からアプリのパスは受け取らない。
    const app = apps.find((a) => a.id === editor);
    const bundle = app && (await limited(appPath(app)).catch(() => null));
    if (!app || !bundle) fail("not_found", "Choose another app to open this folder.");
    try {
      if (file) {
        const target = await workingFile(folder, file.path);
        if (!app.cli) return void (await launch(["-R", target.full]));
        const args = editorArgs(editor, target.root, target.full, file.line);
        return await start(join(bundle, "Contents", app.cli), args).catch(async () => {
          const checked = await workingFile(folder, file.path);
          await launch(["-a", bundle, checked.full]);
        });
      }
      const root = await limited(workingRoot(folder)).catch(() =>
        fail("not_found", "Check that the working folder still exists.")
      );
      await launch(["-a", bundle, root]);
    } catch (error) {
      if (error instanceof Failure) throw error;
      fail("not_found", "Check that the app and the working folder are still available.");
    }
  }
};
