import { call, edit, enterInbox, expect, openSettings, test } from "./app";

test("Gmail のアーカイブを切り替え、対象が9件以上なら入力を保って絞り込む", async ({ page, dataDir }) => {
  await enterInbox(page);
  await openSettings(page, "apps");
  await page.locator('[data-st-app="con_01"]').click();
  const archive = page.locator('[data-st-sw="archive-con_01"]');
  await archive.click();
  await expect(archive).toHaveAttribute("aria-checked", "false");
  await page.locator('[data-st-app="con_02"]').click();
  await expect(page.locator('[data-st-sw^="archive-"]')).toHaveCount(0);
  const menu = page.locator('[data-st-menu="scope-con_02"]');
  const field = page.locator("[data-st-find]");
  await menu.click();
  await expect(field).toHaveCount(0);
  await page.keyboard.press("Escape");
  edit(
    dataDir,
    `INSERT INTO connector_scopes(connector_id,scope,selected) VALUES ${Array.from({ length: 100 }, (_, i) => `('con_02','#Devデザイン${i}',0)`).join(",")}`
  );
  await call(page, "save_connector", { connector_id: "con_02", enabled: true });
  await menu.click();
  await expect(field).toBeFocused();
  await field.fill("ｄＥＶでざいん99");
  const row = page.locator("[data-st-multi]:visible");
  await expect(row).toHaveCount(1);
  await field.evaluate((e: HTMLInputElement) => e.setSelectionRange(2, 2));
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(row).toHaveAttribute("aria-checked", "true");
  await expect(field).toBeFocused();
  expect(await field.evaluate((e: HTMLInputElement) => e.selectionStart)).toBe(2);
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("");
  await page.keyboard.press("ArrowUp");
  await expect(page.locator(".st-scopes .is-active")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await page.locator('[data-st-app="con_01"]').click();
  await expect(archive).toHaveAttribute("aria-checked", "false");
});
