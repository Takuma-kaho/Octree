import { app, BrowserWindow, session } from "electron";
import { join } from "node:path";
import { useDataDir } from "./paths";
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

  void app.whenReady().then(() => {
    serveRenderer(join(import.meta.dirname, "../renderer"));
    // マイクや通知などは、使う段階になったら1つずつ許す
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
