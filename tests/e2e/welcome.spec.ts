import { call, copied, edit, expect, test } from "./app";

test("準備の画面で通知をオンにすると、設定にも残る", async ({ page }) => {
  await page.locator(".tr-skipall").click();
  const turnOn = page.locator("#welcome [data-wl-notify]");
  await turnOn.click();
  await expect(turnOn).toHaveCount(0);
  await expect
    .poll(
      async () => (await call<{ settings: { notify: string } }>(page, "get_overview", {})).settings.notify
    )
    .toBe("all");
});

test("エージェントがない人は、同じカードの中で入れられる。入ったら、そのまま使えるようになる", async ({
  app,
  page,
  dataDir,
  problems
}) => {
  edit(dataDir, "UPDATE agents SET state='not_installed',version=NULL,install_command='install-'||engine");
  await page.reload();
  await page.locator(".tr-skipall").click();
  const card = page.locator("#welcome .wl-card").first();
  await expect(card).toHaveText("エージェントを追加");
  await card.locator("[data-wl-add]").click();
  await expect(card.locator(".wl-row")).toHaveCount(5);
  await expect(card.locator(".st-code")).toHaveText("install-claude_code");
  await card.locator("[data-wl-copy]").click();
  expect(await copied(app)).toBe("install-claude_code");
  await page.screenshot({ path: test.info().outputPath("add.png") });
  await card.getByRole("button", { name: "インストール" }).nth(1).click();
  await expect(card.locator(".st-code")).toHaveText("install-codex");
  // 入れ終わって、ターミナルから戻ってきた
  edit(dataDir, "UPDATE agents SET state='available',version='1.0.0' WHERE engine='claude_code'");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(card.locator(".wl-row").first()).toContainText("使えます");
  await expect(page.locator("#settings")).toBeHidden();
  expect(problems).toEqual([]);
});

test("アプリに接続するときは、小窓だけを出す。閉じると、準備の画面に戻る", async ({ page }) => {
  await page.locator(".tr-skipall").click();
  await page.locator('[data-wl-app="gmail"]').click();
  await expect(page.locator(".st-dlg-h b")).toHaveText("Gmail に接続");
  await expect(page.locator("#settings .st-nav")).toBeHidden();
  await expect(page.locator("#settings .st-main")).toBeHidden();
  await page.waitForTimeout(300);
  await page.screenshot({ path: test.info().outputPath("connect.png") });
  await page.keyboard.press("Escape");
  await expect(page.locator("#settings")).toBeHidden();
  await expect(page.locator("#welcome")).toBeVisible();
  await page.locator('[data-wl-app="gmail"]').click();
  await page.locator('[data-st-key="0"]').fill("me@example.com");
  await page.locator('[data-st-key="1"]').fill("abcd efgh ijkl mnop");
  await page.locator("[data-st-keyok]").click();
  await expect(page.locator("#settings")).toBeHidden();
  await expect(page.locator('[data-wl-app="gmail"]')).toBeDisabled();
  // あとから設定を開いたら、いつもの形
  await page.locator("[data-wl-go]").click();
  await page.locator('[data-nav="settings"]').click();
  await expect(page.locator("#settings .st-nav")).toBeVisible();
});
