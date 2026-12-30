import type { Page } from "@playwright/test";
import { closeSettings, enterInbox, expect, openSettings, row, test } from "./app";

// 出ている箱の、地の濃さ（1 なら透けない）と、ぼかし
const glass = (page: Page, at: string): Promise<{ alpha: number; blurred: boolean }> =>
  page.locator(at).evaluate((el) => {
    const { backgroundColor, backdropFilter } = getComputedStyle(el);
    return {
      alpha: Number(/\/ ([\d.]+)\)$/.exec(backgroundColor)?.[1] ?? 1),
      blurred: backdropFilter.includes("blur")
    };
  });

test("知らせは、画面でも設定でも、ライトでもダークでも、同じ透ける箱", async ({ page, problems }) => {
  await enterInbox(page);
  for (const [theme, id] of [
    ["light", "itm_D05"],
    ["dark", "itm_D06"]
  ] as const) {
    await page.evaluate((x) => (document.documentElement.dataset["theme"] = x), theme);
    await row(page, id).hover();
    await row(page, id).locator('[data-act="done"]').click();
    const notice = page.locator("#toastLayer .itm-toast");
    await expect(notice.locator("[data-iundo]")).toBeVisible();
    // 出てくる動き（0.2秒）が終わってから
    await page.waitForTimeout(300);
    const { alpha, blurred } = await glass(page, "#toastLayer .itm-toast");
    expect(alpha).toBeLessThan(0.8);
    expect(blurred).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`${theme}.png`) });
    await page.keyboard.press("z");
    await expect(notice).toHaveCount(0);
  }
  await openSettings(page, "apps");
  await page.locator(".st-md-add").click();
  await page.locator('[data-st-connect="slack"]').click();
  await page.locator("[data-st-key]").fill("abcd");
  await page.locator("[data-st-keyok]").click();
  await expect(page.locator(".st-toast")).toBeVisible();
  await page.waitForTimeout(300);
  const { alpha, blurred } = await glass(page, ".st-toast");
  expect(alpha).toBeLessThan(0.8);
  expect(blurred).toBe(true);
  await page.screenshot({ path: test.info().outputPath("settings.png") });
  await closeSettings(page);
  expect(problems).toEqual([]);
});
