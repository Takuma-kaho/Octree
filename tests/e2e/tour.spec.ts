import type { Page } from "@playwright/test";
import { expect, test } from "./app";

const card = (page: Page) => page.locator(".tr-card");

// 決めるページの次から、最後のまとめまで進む
async function finishPractice(page: Page): Promise<void> {
  await card(page).locator('[data-tr="halt"]').click();
  await card(page).locator('[data-tr="halt"]').click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("x");
  // 押した x が、次のページの例文を消さない
  await expect(card(page).locator("[data-tr-why]")).toHaveValue(
    "家で働いているので、会社のお知らせは要らない"
  );
  await page.keyboard.press("Enter");
  await page.keyboard.press("Meta+Enter");
  await card(page).locator('[data-tr="mic"]').click();
  await page.locator("[data-vsend], .tr-card [data-tr='mic']").first().click();
  await page.keyboard.press("Enter");
  await card(page).locator('[data-tr="pri"]').click();
  // Tab はメニューの中だけを回る。後ろの「Skip practice」へは行かない
  await page.keyboard.press("Tab");
  await expect(card(page).locator(".ak-menu :focus")).toHaveCount(1);
  await card(page).locator('[data-setpri="urgent"]').click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("a");
  await page.keyboard.press("Enter");
  await expect(card(page)).toHaveClass(/is-end/);
}

test("練習のまとめは、決めるページで選んだほうの言い方になる", async ({ page }) => {
  await page.keyboard.press("Enter");
  await page.keyboard.press("2");
  await page.keyboard.press("Enter");
  await expect(card(page)).toHaveClass(/is-stop/);
  await finishPractice(page);
  await expect(page.locator(".tr-did")).toContainText("先にテストを頼んだ");
  await expect(page.locator(".tr-did")).not.toContainText("マージを承認した");
});

test("練習で戻って選び直したら、あとから選んだほうになる", async ({ page }) => {
  await page.keyboard.press("Enter");
  await page.keyboard.press("2");
  await page.keyboard.press("Enter");
  await expect(card(page)).toHaveClass(/is-stop/);
  await page.locator(".tr-back").click();
  await page.keyboard.press("1");
  await page.keyboard.press("Enter");
  await expect(card(page)).toHaveClass(/is-stop/);
  await finishPractice(page);
  await expect(page.locator(".tr-did")).toContainText("マージを承認した");
  await expect(page.locator(".tr-did")).not.toContainText("先にテストを頼んだ");
});
