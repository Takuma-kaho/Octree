import { execFile } from "node:child_process";
import { join } from "node:path";
import { denied } from "./notifications";
import { app, shell, Notification, type BrowserWindow } from "electron";
import type { Desktop } from "./notifications";

export function openNotificationSettings() {
  if (!app.isPackaged || process.platform !== "darwin") return;
  const plist = join(process.resourcesPath, "..", "Info.plist");
  execFile("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", plist], (error, id) => {
    if (error || !id.trim()) return;
    void shell
      .openExternal(
        "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=" +
          encodeURIComponent(id.trim())
      )
      .catch(() => console.error("通知設定を開けませんでした"));
  });
}

export function mac(
  window: () => BrowserWindow | undefined,
  open: (id: string | null) => void,
  report: (blocked: boolean) => void
): Desktop {
  return {
    ask() {
      Notification.isSupported();
    },
    focused() {
      const win = window();
      return !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused();
    },
    show(options, id) {
      if (!Notification.isSupported()) return () => {};
      const notice = new Notification(options);
      notice.once("click", () => open(id));
      if (app.isPackaged) {
        notice.once("failed", (_, error) => {
          if (denied(error)) report(true);
        });
        notice.once("show", () => report(false));
      }
      notice.show();
      return () => notice.close();
    },
    badge: (count) => app.setBadgeCount(count),
    login(enabled) {
      // 配る前の確認（scripts/first-open.mjs）では、本人の Mac の登録を変えない
      if (app.commandLine.hasSwitch("first-open-check")) return;
      try {
        app.setLoginItemSettings({ openAtLogin: enabled });
      } catch {
        console.error("ログイン時の起動を設定できませんでした");
      }
    }
  };
}
