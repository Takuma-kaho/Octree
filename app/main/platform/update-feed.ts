import { app } from "electron";
import updater from "electron-updater";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Feed } from "./updates";

// 配った版だけが持つ、更新のファイルの置き場所（electron-builder が入れる）。手元で組み立てた版と開発では調べない
export function updateFeed(): Feed | null {
  if (!app.isPackaged || !existsSync(join(process.resourcesPath, "app-update.yml"))) return null;
  const { autoUpdater } = updater;
  autoUpdater.logger = null;
  // 落とすのは、こちらで頼んだときだけ。入れるのは、アプリが終わったあと（署名は macOS が確かめる）
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  return {
    async find() {
      const found = await autoUpdater.checkForUpdates();
      return found?.isUpdateAvailable ? found.updateInfo.version : null;
    },
    fetch: () => autoUpdater.downloadUpdate()
  };
}
