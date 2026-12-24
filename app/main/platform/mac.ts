import { app, Notification, type BrowserWindow } from "electron";
import type { Desktop } from "./notifications";

export function mac(window: () => BrowserWindow | undefined, open: (id: string | null) => void): Desktop {
  return {
    focused() {
      const win = window();
      return !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused();
    },
    show(options, id) {
      if (!Notification.isSupported()) return () => {};
      const notice = new Notification(options);
      notice.once("click", () => open(id));
      notice.show();
      return () => notice.close();
    },
    badge: (count) => app.setBadgeCount(count),
    login(enabled) {
      try {
        app.setLoginItemSettings({ openAtLogin: enabled });
      } catch {
        console.error("ログイン時の起動を設定できませんでした");
      }
    }
  };
}
