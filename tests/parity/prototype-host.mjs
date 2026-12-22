// 試作品（prototype/）をアプリと同じ Electron / Chromium で開くための最小ホスト
import { app, BrowserWindow, nativeTheme, session } from "electron";
import process from "node:process";
import { URL } from "node:url";

const targetUrl = process.env["OCTREE_PROTO_URL"];
const userData = process.env["OCTREE_PROTO_DATA_DIR"];

if (userData) {
  app.setPath("userData", userData);
}

app.setName("OctreePrototypeHost");

void app.whenReady().then(() => {
  if (!targetUrl) {
    app.quit();
    return;
  }

  nativeTheme.themeSource = "light";

  // 試作品の HTML は外へ通信させない（コーディング規約 4-1）
  const allowedOrigin = new URL(targetUrl).origin;
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const ok =
      details.url.startsWith(allowedOrigin) ||
      details.url.startsWith("data:") ||
      details.url.startsWith("blob:");
    callback({ cancel: !ok });
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false));

  const mac = process.platform === "darwin";
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 700,
    minHeight: 480,
    show: false,
    title: "Octree Prototype",
    backgroundColor: "#f3f3f2",
    ...(mac
      ? { titleBarStyle: "hidden", trafficLightPosition: { x: 14, y: 13 } }
      : { titleBarStyle: "hidden", titleBarOverlay: { height: 40, color: "#00000000" } }),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false
    }
  });

  win.once("ready-to-show", () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void win.loadURL(targetUrl);
});

app.on("window-all-closed", () => {
  app.quit();
});
