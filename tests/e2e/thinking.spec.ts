import type { Page } from "@playwright/test";
import { enterInbox, expect, test } from "./app";

type Seen = { shown: string; light: string; covered: boolean };

// 考え中の光は、出ている文字の上に、同じ文字を重ねて流している。出ている間、毎回の描画で両方を書きとめる
const watch = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen = new Map<string, Seen>();
    Object.assign(globalThis, { seen });
    const look = (): void => {
      document.querySelectorAll<HTMLElement>(".t-think-text").forEach((el) => {
        const x: Seen = {
          shown: el.textContent,
          light: JSON.parse(getComputedStyle(el, "::before").content) as string,
          covered: el.scrollWidth <= el.clientWidth
        };
        seen.set(JSON.stringify(x), x);
      });
      requestAnimationFrame(look);
    };
    look();
  });
const seenIn = (page: Page): Promise<Seen[]> =>
  page.evaluate(() => [...(globalThis as unknown as { seen: Map<string, Seen> }).seen.values()]);

test("考え中の光は、出ている文字と同じ文字の上を、はしまで流れる", async ({ page }) => {
  await enterInbox(page);
  await watch(page);
  await page.locator('.ibx-row[data-id="itm_D01"]').click();
  await page.keyboard.press("a");
  await page.locator("[data-ak-chip]").first().click();
  await expect(page.locator(".ak-ai .t-think")).toBeVisible();
  await expect(page.locator(".ak-ai .ak-acts").first()).toBeVisible({ timeout: 15_000 });

  await page.locator("#navBack").click();
  await page.keyboard.press("n");
  await page.locator("[data-ntin]").fill("メモの検索を速くして");
  await page.locator("#newThreadView [data-ak-send]").click();
  await expect
    .poll(async () => (await seenIn(page)).map((x) => x.shown))
    .toEqual(expect.arrayContaining(["細かいところを確認中", "頼まれたことを読んでいます"]));

  const seen = await seenIn(page);
  expect(seen.filter((x) => x.light !== x.shown || !x.covered)).toEqual([]);
});
