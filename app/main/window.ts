import { app, BrowserWindow, nativeTheme, shell } from "electron";
import { join } from "node:path";
import type { OctreeEvent } from "@shared/events";
import { isOwnOrigin } from "./ipc-sender";
import { isPage } from "./pages";
import { APP_ORIGIN } from "./protocol";
import { keepBounds, loadBounds, MIN_SIZE } from "./window-state";

const devUrl = app.isPackaged ? undefined : process.env["ELECTRON_RENDERER_URL"];

// 押したリンクは、いつものブラウザで開く。http(s) のほかは開かない
function openOutside(url: string): void {
  if (/^https?:\/\//.test(url)) void shell.openExternal(url);
}

export function createWindow(emit: (event: OctreeEvent) => void): BrowserWindow {
  const mac = process.platform === "darwin";
  const win = new BrowserWindow({
    ...loadBounds(),
    ...MIN_SIZE,
    show: false,
    title: "Octree",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#141414" : "#f3f3f2",
    // 窓のボタンは OS のもの。場所は試作品の上の帯に合わせる
    ...(mac
      ? { titleBarStyle: "hidden" as const, trafficLightPosition: { x: 14, y: 13 } }
      : { titleBarStyle: "hidden" as const, titleBarOverlay: { height: 40, color: "#00000000" } }),
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false
    }
  });

  keepBounds(win);
  win.once("ready-to-show", () => win.show());
  const tell = (fullscreen: boolean): void => emit({ type: "window.changed", fullscreen });
  win.on("enter-full-screen", () => tell(true));
  win.on("leave-full-screen", () => tell(false));
  // 開き直した画面は、いまの形を知らない
  win.webContents.on("did-finish-load", () => tell(win.isFullScreen()));

  // 画面が外のページに移ること、新しい窓を開くことを止める（セキュリティ設計書 5-3）
  const wc = win.webContents;
  wc.on("will-frame-navigate", (event) => {
    if (event.initiator && event.initiator !== wc.mainFrame) return event.preventDefault();
    if (!event.isMainFrame && (!isPage(event.url) || event.initiator !== wc.mainFrame))
      event.preventDefault();
  });
  wc.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape" && wc.focusedFrame?.parent === wc.mainFrame) {
      event.preventDefault();
      void wc.executeJavaScript('document.querySelector("[data-closepane]")?.click()').catch(() => {});
    }
  });
  wc.setWindowOpenHandler(({ url, referrer }) => {
    // フォーカスは要求元の証明にならない。子枠がある間は親の出どころを確認する。
    if (!wc.mainFrame.frames.length || isOwnOrigin(referrer.url, devUrl)) openOutside(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    // すべて消したあとの開き直しだけは通す
    if (url === win.webContents.getURL()) return;
    event.preventDefault();
    if (event.initiator === wc.mainFrame || !wc.mainFrame.frames.length) openOutside(url);
  });
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());

  const query = `?os=${mac ? "mac" : "other"}`;
  void win.loadURL(devUrl ? `${devUrl}/${query}` : `${APP_ORIGIN}/${query}`);
  return win;
}
