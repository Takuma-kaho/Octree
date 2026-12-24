import { call, expect, test } from "./app";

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
