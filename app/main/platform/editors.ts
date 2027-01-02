import { nativeImage } from "electron";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { checkScratch } from "../files/scratch";
import type { Dialogs } from "../files/storage";
import { directory } from "../git";
import { fail } from "../ops/context";

const execute = promisify(execFile);
const roots = ["/Applications", "/Applications/Utilities", join(homedir(), "Applications")];
const apps = [
  { id: "cursor", name: "Cursor" },
  { id: "vscode", name: "VS Code", bundle: "Visual Studio Code" },
  { id: "windsurf", name: "Windsurf" },
  { id: "zed", name: "Zed" },
  { id: "xcode", name: "Xcode" },
  { id: "sublime", name: "Sublime Text" },
  { id: "idea", name: "IntelliJ IDEA" },
  { id: "webstorm", name: "WebStorm" },
  { id: "finder", name: "Finder" }
];
function appPath(app: (typeof apps)[number]) {
  if (app.id === "finder") return "/System/Library/CoreServices/Finder.app";
  return roots.map((root) => join(root, (app.bundle ?? app.name) + ".app")).find(existsSync);
}
async function loadIcon(path: string) {
  try {
    const image = await nativeImage.createThumbnailFromPath(path, { width: 64, height: 64 });
    return image.isEmpty() ? null : image.toDataURL();
  } catch {
    return null;
  }
}
export const editorDialogs: Pick<Dialogs, "listEditors" | "openFolder"> = {
  listEditors() {
    return Promise.all(
      apps.flatMap((app) => {
        const path = appPath(app);
        return path ? [loadIcon(path).then((icon) => ({ id: app.id, name: app.name, icon }))] : [];
      })
    );
  },
  async openFolder(editor, path, scratch) {
    // 一覧を開いた後で消えていることもある。画面からアプリのパスは受け取らない。
    const app = apps.find((a) => a.id === editor);
    const bundle = app && appPath(app);
    if (!bundle) fail("not_found", "Choose another app to open this folder.");
    let folder: string;
    try {
      if (scratch) checkScratch(path);
      folder = await directory(path);
    } catch {
      fail("not_found", "Check that the working folder still exists.");
    }
    try {
      await execute("/usr/bin/open", ["-a", bundle, folder], { timeout: 5000 });
    } catch {
      fail("not_found", "Check that the app and the working folder are still available.");
    }
  }
};
