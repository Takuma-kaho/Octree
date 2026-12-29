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

test("裏で落とし終えたら、Settings と About に点が付き、押さなくても開き直せる", async ({
  app,
  page,
  problems
}) => {
  await enterInbox(page);
  const tell = (version: string | null) =>
    app.evaluate(({ BrowserWindow }, v) => {
      BrowserWindow.getAllWindows()[0]!.webContents.send("octree:event", {
        type: "update.ready",
        version: v
      });
    }, version);
  const side = page.locator("#sideSettingsWarn"),
    dot = page.locator('[data-st-page="about"] .dot');
  await openSettings(page, "about");
  await expect(dot).toHaveCount(0);
  // 開いている画面も、その場で変わる
  await tell("0.2.0");
  await expect(dot).toHaveAttribute("aria-label", "更新の準備ができました");
  await expect(page.locator(".st-state")).toHaveText("v0.2.0 があります");
  await expect(page.locator("[data-st-restart]")).toHaveText("再起動して更新");
  await expect(page.locator("[data-st-checkupd]")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("about.png") });
  await closeSettings(page);
  // 見本には切れた接続がある。点は1つで、読み上げは、直すことのあるほうを先に
  await expect(side).toHaveAttribute("aria-label", "確認が必要な接続があります");
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]!.webContents.send("octree:event", {
      type: "world.changed",
      lists: { connectors: [] }
    });
  });
  await expect(side).toHaveAttribute("aria-label", "更新の準備ができました");
  await expect(side).toBeVisible();
  await tell(null);
  await expect(side).toBeHidden();
  await openSettings(page, "about");
  await expect(dot).toHaveCount(0);
  await expect(page.locator("[data-st-checkupd]")).toBeVisible();
  expect(problems).toEqual([]);
});
