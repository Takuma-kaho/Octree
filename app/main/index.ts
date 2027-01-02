import { secretFiles } from "./engines/mcp-config";
import { searchPath } from "./engines/process";
import { editorDialogs } from "./platform/editors";
import { notifications } from "./platform/notifications";
import { mac, openNotificationSettings } from "./platform/mac";
import { ModeMismatch } from "./platform/sample";
import { quitAfterClose } from "./platform/quit";
import { updateFeed } from "./platform/update-feed";
import { createUpdates } from "./platform/updates";
import {
  safeStorage,
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  session,
  shell,
  systemPreferences,
  type IpcMainEvent,
  type IpcMainInvokeEvent
} from "electron";
import { homedir } from "node:os";
import { join } from "node:path";
import { langOf } from "@shared/language";
import type { OctreeEvent } from "@shared/events";
import { IPC_CALL, IPC_COPY, IPC_EVENT } from "@shared/ipc";
import { VOICE_TEXT } from "@shared/voice";
import { startClock } from "./clock";
import { openLive } from "./live";
import { createBackend } from "./ops/entry";
import { isOwnOrigin } from "./ipc-sender";
import { lastFolders } from "./files/last-folders";
import { dataPath, useDataDir } from "./paths";
import { servePages } from "./pages";
import { registerScheme, serveRenderer } from "./protocol";
import { openVoiceChannel } from "./voice/channel";
import { createVoice } from "./voice";
import { appleVoice } from "./voice/apple";
import { sampleVoice } from "./voice/sample";
import { createWindow } from "./window";

app.setName("Octree");
const live = app.isPackaged || process.env["OCTREE_MODE"] !== "demo";
function failed(error: unknown) {
  dialog.showErrorBox(
    "Octree couldn't start",
    error instanceof ModeMismatch
      ? "Octree cannot mix sample and live data. Use separate data folders for each mode."
      : "Octree couldn't open its database. Check that the data folder is writable and has free space, then reopen Octree."
  );
}
function prepare() {
  try {
    useDataDir(live ? "live" : "demo");
    return true;
  } catch (error) {
    failed(error);
    return false;
  }
}
registerScheme();

// 同時に2つ動くと、同じデータベースを取り合うので、2つ目は前の窓を出して終わる
if (!prepare() || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });

  void app.whenReady().then(async () => {
    serveRenderer(join(import.meta.dirname, "../renderer"));
    let win: BrowserWindow | undefined;
    const devUrl = app.isPackaged ? undefined : process.env["ELECTRON_RENDERER_URL"];
    let platform: ReturnType<typeof notifications> | undefined;
    let blocked = false;
    let update: string | null = null;
    // 自分の画面だけに流す
    const emit = (event: OctreeEvent): void => {
      if (win && !win.isDestroyed() && isOwnOrigin(win.webContents.getURL(), devUrl))
        win.webContents.send(IPC_EVENT, event);
      platform?.emit(event);
      if (event.type !== "window.changed") return;
      if (blocked) emit({ type: "notification.blocked", blocked });
      if (update !== null) emit({ type: "update.ready", version: update });
    };
    let backend: ReturnType<typeof createBackend>;
    function open(id: string | null) {
      const created = !win || win.isDestroyed();
      if (created) win = mainWindow();
      if (!win) return;
      const jump = () => emit({ type: "notification.open", item_id: id });
      if (created || win.webContents.isLoadingMainFrame()) win.webContents.once("did-finish-load", jump);
      else jump();
      front();
    }
    // いま見ている画面のまま、窓だけを前に出す
    function front() {
      if (!win || win.isDestroyed()) win = mainWindow();
      if (win.isMinimized()) win.restore();
      win.show();
      app.focus({ steal: true });
      win.focus();
    }
    // Dock から開くと、gh などの置き場所が PATH に入っていない
    if (app.isPackaged) process.env.PATH = await searchPath(process.env);
    const feed = updateFeed();
    try {
      const folders = lastFolders(dataPath("folders.json"));
      const options: NonNullable<Parameters<typeof createBackend>[0]> = {
        // 開発で別のデータを使うときは、本人の ~/Octree に混ぜない
        ...(live && (app.isPackaged || process.env["OCTREE_DATA_DIR"] === undefined)
          ? { threadsDir: join(homedir(), "Octree", "Threads") }
          : {}),
        path: dataPath("app.db"),
        clock: startClock(process.env["OCTREE_START_TIME"], app.isPackaged),
        version: app.getVersion(),
        updates:
          feed &&
          createUpdates(feed, undefined, (version) => {
            update = version;
            emit({ type: "update.ready", version });
          }),
        dialogs: {
          ...(live ? editorDialogs : {}),
          focus: front,
          openNotificationSettings,
          openExternal: (url) => {
            void shell.openExternal(url).catch(() => {});
          },
          chooseFolder: async (near) => {
            const defaultPath = near === undefined ? folders.last("chosen") : folders.near(near);
            const { canceled, filePaths } = await dialog.showOpenDialog({
              properties: ["openDirectory", "createDirectory"],
              ...(defaultPath ? { defaultPath } : {})
            });
            const path = canceled ? null : (filePaths[0] ?? null);
            if (path !== null && near === undefined) folders.remember("chosen", path);
            return path;
          },
          saveExport: async (name) => {
            const { canceled, filePath } = await dialog.showSaveDialog({
              defaultPath: join(folders.last("exported") ?? app.getPath("downloads"), name),
              filters: [{ name: "ZIP", extensions: ["zip"] }]
            });
            if (canceled || !filePath) return null;
            folders.remember("exported", filePath);
            return filePath;
          }
        },
        language: langOf(app.getLocale()) ?? "en",
        emit
      };
      backend = live
        ? await openLive(options, dataPath(), undefined, undefined, secretFiles(dataPath(), safeStorage))
        : createBackend({ ...options, mode: "demo" });
      servePages(backend.db, devUrl);
      if (
        live &&
        process.platform === "darwin" &&
        (app.isPackaged || process.env["OCTREE_DATA_DIR"] === undefined)
      )
        platform = notifications(
          backend.db,
          mac(
            () => win,
            open,
            (next) => {
              if (next === blocked) return;
              blocked = next;
              emit({ type: "notification.blocked", blocked });
            }
          ),
          options.clock
        );
    } catch (error) {
      failed(error);
      app.quit();
      return;
    }
    // 自分の窓の、いちばん外側の画面から来たものか
    const own = (event: IpcMainEvent | IpcMainInvokeEvent) =>
      !!win &&
      !win.isDestroyed() &&
      event.sender === win.webContents &&
      !!event.senderFrame &&
      event.senderFrame === win.webContents.mainFrame &&
      isOwnOrigin(event.senderFrame.url, devUrl);
    ipcMain.handle(IPC_CALL, (event, name: unknown, input: unknown, opId?: unknown) => {
      if (!own(event)) {
        return { ok: false, error: { code: "not_allowed", hint: "Open the main Octree window." } };
      }
      if (typeof name !== "string" || (opId !== undefined && typeof opId !== "string"))
        return { ok: false, error: { code: "invalid_request", hint: "Check the operation name and ID." } };
      return backend.call(name, input, { actor: "user" }, opId);
    });
    // 画面からの許可はマイクのほか全部断るので、写すのは裏で受け持つ
    ipcMain.handle(IPC_COPY, (event, text: unknown) => {
      if (!own(event) || typeof text !== "string") throw Error("not_allowed");
      return clipboard.writeText(text);
    });
    const voice = createVoice(
      live ? appleVoice(backend.db, systemPreferences) : sampleVoice(backend.db),
      (text) => {
        if (win && !win.isDestroyed() && isOwnOrigin(win.webContents.getURL(), devUrl))
          win.webContents.send(VOICE_TEXT, text);
      }
    );
    session.defaultSession.setPermissionRequestHandler((contents, permission, done, details) => {
      done(
        permission === "media" &&
          voice.capturing() &&
          !!win &&
          !win.isDestroyed() &&
          contents === win.webContents &&
          details.isMainFrame &&
          isOwnOrigin(details.requestingUrl, devUrl) &&
          "mediaTypes" in details &&
          details.mediaTypes?.length === 1 &&
          details.mediaTypes[0] === "audio"
      );
    });
    const closeVoice = openVoiceChannel(voice, own, () => {
      if (live && process.platform === "darwin")
        void shell
          .openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
          .catch(() => {});
    });
    const mainWindow = () => {
      const window = createWindow(emit);
      window.webContents.on("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument) voice.close();
      });
      window.webContents.on("render-process-gone", () => voice.close());
      window.once("closed", () => voice.close());
      return window;
    };
    const timer = setInterval(() => {
      try {
        backend.tick();
        platform?.tick();
      } catch {
        console.error("effect_outbox: tick failed");
      }
    }, 250);
    // 動いている作業を止めて、残さず書いてから終わる
    app.on(
      "will-quit",
      quitAfterClose(
        () => {
          clearInterval(timer);
          ipcMain.removeHandler(IPC_CALL);
          closeVoice();
          platform = undefined;
          return backend.close();
        },
        // will-quit の処理を抜けてから終了する
        () => setImmediate(() => app.exit(0))
      )
    );
    win = mainWindow();
    app.on("browser-window-focus", () => backend.wake());
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) win = mainWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
