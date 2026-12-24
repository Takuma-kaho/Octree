import { call, enterInbox, expect, openSettings, test } from "./app";

test("通知をオフにした間は検索からスイッチに戻り、オンで詳細を復元する", async ({ page, app }) => {
  await enterInbox(page);
  await call(page, "set_setting", { changes: { language: "ja", sound: false, notify: "urgent" } });
  await openSettings(page, "general");
  const toggle = page.locator('[data-st-sw="notify"]');
  await toggle.click();
  await expect(page.locator('[data-st-sw="sound"]')).toHaveCount(0);
  await page.locator("[data-st-q]").fill("Sound");
  await page.locator('[data-st-with="sound"]').click();
  await expect(page.locator('[data-st-row="notifications"]')).toHaveClass(/is-flash/);
  await toggle.click();
  await expect(page.locator('[data-st-sw="sound"]')).toHaveAttribute("aria-checked", "false");
  await expect(page.locator('[data-st-menu="notify"]')).toContainText("すべて");
  const blocked = (value: boolean) =>
    app.evaluate(({ BrowserWindow }, blocked) => {
      BrowserWindow.getAllWindows()[0]!.webContents.send("octree:event", {
        type: "notification.blocked",
        blocked
      });
    }, value);
  await blocked(true);
  await expect(page.locator("[data-st-notification-settings]")).toBeVisible();
  await blocked(false);
  await expect(page.locator("[data-st-notification-settings]")).toHaveCount(0);
});
