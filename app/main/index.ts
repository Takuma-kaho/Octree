import { secretFiles } from "./engines/mcp-config";
import { safeStorage, app, BrowserWindow, dialog, ipcMain, session } from "electron";
import { join } from "node:path";
import type { OctreeEvent } from "@shared/events";
import { IPC_CALL, IPC_EVENT } from "@shared/ipc";
import { Language } from "@shared/model/settings";
import { startClock } from "./clock";
import { openLive } from "./live";
import { createBackend } from "./ops/entry";
import { isOwnOrigin } from "./ipc-sender";
import { dataPath, useDataDir } from "./paths";
import { registerScheme, serveRenderer } from "./protocol";
import { createWindow } from "./window";

app.setName("Octree");
useDataDir();
registerScheme();

// 同時に2つ動くと、同じデータベースを取り合うので、2つ目は前の窓を出して終わる
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });

  void app.whenReady().then(async () => {
    serveRenderer(join(import.meta.dirname, "../renderer"));
    // マイクや通知などは、使う段階になったら1つずつ許す
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    let win: BrowserWindow | undefined;
    const devUrl = app.isPackaged ? undefined : process.env["ELECTRON_RENDERER_URL"];
    // 自分の画面だけに流す
    const emit = (event: OctreeEvent): void => {
      if (win && !win.isDestroyed() && isOwnOrigin(win.webContents.getURL(), devUrl))
        win.webContents.send(IPC_EVENT, event);
    };
    let backend: ReturnType<typeof createBackend>;
    // 段階2が終わるまで、はじめは見本（段階2の実装計画 2章）
    const live = process.env["OCTREE_MODE"] === "live";
    try {
      const options: NonNullable<Parameters<typeof createBackend>[0]> = {
        path: dataPath("app.db"),
        clock: startClock(process.env["OCTREE_START_TIME"], app.isPackaged),
        version: app.getVersion(),
        dialogs: {
          chooseFolder: async () => {
            const result = await dialog.showOpenDialog({ properties: ["openDirectory"] });
            return result.canceled ? null : (result.filePaths[0] ?? null);
          },
          saveExport: async (defaultPath) => {
            const result = await dialog.showSaveDialog({
              defaultPath,
              filters: [{ name: "ZIP", extensions: ["zip"] }]
            });
            return result.canceled ? null : (result.filePath ?? null);
          }
        },
        language: Language.catch("en").parse(
          app
            .getLocale()
            .replace(/^zh-(CN|SG)$/, "zh-Hans")
            .replace(/^zh-(TW|HK)$/, "zh-Hant")
            .replace(/^([a-z]{2})-[A-Z]{2}$/, "$1")
        ),
        emit
      };
      backend = live
        ? await openLive(options, dataPath(), undefined, undefined, secretFiles(dataPath(), safeStorage))
        : createBackend({ ...options, mode: "demo" });
    } catch {
      // 例外には個人のパスが含まれ得る。窓がなくても終了して次回の起動を妨げない。
      dialog.showErrorBox(
        "Octree couldn't start",
        "Octree couldn't open its database. Check that the data folder is writable and has free space, then reopen Octree."
      );
      app.quit();
      return;
    }
    ipcMain.handle(IPC_CALL, (event, name: unknown, input: unknown, opId?: unknown) => {
      if (
        !win ||
        win.isDestroyed() ||
        event.sender !== win.webContents ||
        !event.senderFrame ||
        event.senderFrame !== win.webContents.mainFrame ||
        !isOwnOrigin(event.senderFrame.url, devUrl)
      ) {
        return { ok: false, error: { code: "not_allowed", hint: "Open the main Octree window." } };
      }
      if (typeof name !== "string" || (opId !== undefined && typeof opId !== "string"))
        return { ok: false, error: { code: "invalid_request", hint: "Check the operation name and ID." } };
      return backend.call(name, input, { actor: "user" }, opId);
    });
    const timer = setInterval(() => {
      try {
        backend.tick();
      } catch {
        console.error("effect_outbox: tick failed");
      }
    }, 250);
    // 動いている作業を止めて、残さず書いてから終わる
    let closing = false;
    app.on("will-quit", (event) => {
      if (closing) return;
      closing = true;
      clearInterval(timer);
      ipcMain.removeHandler(IPC_CALL);
      if (!live) return backend.close();

      event.preventDefault();
      void Promise.resolve(backend.close()).finally(() => setImmediate(() => app.quit()));
    });
    win = createWindow(emit);
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) win = createWindow(emit);
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
