import { enterInbox, expect, openSettings, closeSettings, test } from "./app";

test("新しい版を調べて、見つかったら開き直せる。最新だったら、設定を開き直すともう一度調べられる", async ({
  app,
  page,
  problems
}) => {
  await enterInbox(page);
  // 更新の答えだけを差し替える
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, name: string, ...rest: unknown[]) => unknown;
    const { _invokeHandlers: map } = ipcMain as unknown as { _invokeHandlers: Map<string, Handler> };
    const real = map.get("octree:call");
    if (!real) throw new Error("octree:call");
    const latest = ["0.1.0", "0.2.0"];
    ipcMain.removeHandler("octree:call");
    ipcMain.handle("octree:call", (event, name: string, ...rest: unknown[]) => {
      if (name === "check_app_update")
        return { ok: true, value: { version: "0.1.0", latest: latest.shift() ?? "0.2.0" } };
      if (name === "install_app_update") return { ok: false, error: { code: "busy", hint: "" } };
      return real(event, name, ...rest);
    });
  });
  const check = page.locator("[data-st-checkupd]"),
    restart = page.locator("[data-st-restart]");
  await openSettings(page, "about");
  await check.click();
  await expect(page.locator(".st-state")).toHaveText("最新です");
  await expect(restart).toHaveCount(0);
  await closeSettings(page);
  await openSettings(page, "about");
  await check.click();
  await expect(page.locator(".st-state")).toHaveText("v0.2.0 があります");
  await expect(restart).toHaveText("再起動して更新");
  await page.screenshot({ path: test.info().outputPath("found.png") });
  await page.locator('[data-st-dlg="licenses"]').click();
  await expect(page.locator(".st-dlg")).toContainText("electron-updater");
  await page.keyboard.press("Escape");
  // できなかったら知らせて、もう一度調べられる
  await restart.click();
  await expect(page.locator(".st-toast")).toContainText("うまくいきませんでした");
  await expect(check).toBeVisible();
  expect(problems).toEqual([]);
});
