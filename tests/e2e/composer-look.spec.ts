import type { Locator } from "@playwright/test";
import { enterInbox, expect, openSettings, test } from "./app";

test("モデルの小窓は窓に収まり、後ろの画面はスクロールしない", async ({ app, page, problems }) => {
  await enterInbox(page);
  await page.locator("#newThreadTop").click();
  const pop = page.locator(".nt-cmp.is-hero .ak-pop");
  for (const [width, height] of [
    [1400, 800],
    [1060, 720],
    [700, 480]
  ] as const) {
    await app.evaluate(
      ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(size[0], size[1]),
      [width, height] as const
    );
    await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(height);
    // 開いたまま大きさを変えても、開き直しても、収まる
    if (!(await pop.count())) await page.locator(".nt-cmp.is-hero [data-ak-model]").click();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const hero = document.querySelector(".nt-hero")!,
            pane = hero.getBoundingClientRect(),
            r = document.querySelector(".nt-cmp.is-hero .ak-pop")!.getBoundingClientRect();
          return {
            scrolls: hero.scrollHeight > hero.clientHeight,
            inside: r.top >= pane.top && r.bottom <= pane.bottom,
            usable: r.height > 100
          };
        })
      )
      .toEqual({ scrolls: false, inside: true, usable: true });
  }
  expect(problems).toEqual([]);
});

const look = (box: Locator) =>
  box.evaluate((el) => {
    const { borderColor, boxShadow, outlineStyle, backgroundColor } = getComputedStyle(el);
    return { borderColor, boxShadow, outlineStyle, backgroundColor };
  });
test("入力欄は、書いているあいだも見た目を変えない", async ({ page }) => {
  await enterInbox(page);
  async function same(box: Locator, input: Locator) {
    await input.blur();
    await page.waitForTimeout(250);
    const before = await look(box);
    await input.focus();
    await page.waitForTimeout(250);
    expect(await look(box)).toEqual(before);
  }
  await page.locator("#newThreadTop").click();
  await same(page.locator(".nt-cmp .ak-comp"), page.locator("[data-ntin]"));
  await page.locator("#navBack").click();
  await page.locator('.ibx-row[data-id="itm_D06"]').click();
  await page.locator("[data-reply]").click();
  await same(page.locator(".itm-replywrap .ak-comp"), page.locator("[data-replyin]"));
  await page.keyboard.press("Escape");
  await openSettings(page, "apps");
  await page.locator(".st-md-add").click();
  await page.locator('[data-st-connect="slack"]').click();
  await same(page.locator("[data-st-key]"), page.locator("[data-st-key]"));
});
