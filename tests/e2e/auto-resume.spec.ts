import { call, closeSettings, edit, enterInbox, expect, openSettings, row, test } from "./app";

test("予約時刻を一覧とスレッドに出し、取り消したら停止中に戻す", async ({ page, dataDir }) => {
  await enterInbox(page);
  await call(page, "set_setting", { changes: { language: "ja" } });
  await openSettings(page, "threads");
  const toggle = page.locator('[data-st-sw="auto_resume"]');
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await closeSettings(page);
  const id = "itm_P01";
  await call(page, "stop_run", { item_id: id });
  const at = new Date();
  at.setDate(at.getDate() + 1);
  at.setHours(18, 0, 0, 0);
  edit(dataDir, `UPDATE runs SET resume_at=${at.getTime()} WHERE item_id='${id}'`);
  await call(page, "set_priority", { item_id: id, priority: "high" });
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await expect(row(page, id)).toContainText(/月.*日 18:00 に続けます/);
  await row(page, id).click();
  await expect(page.locator(".nt-end.is-wait")).toContainText("18:00 に自動で続けます");
  await page.locator("[data-nt-cancel-resume]").click();
  await expect(page.locator(".nt-end.is-wait")).toHaveCount(0);
  await expect(page.locator(".nt-tag.is-stopped")).toBeVisible();
  await page.locator("[data-nthalt]").click();
  await expect(page.locator(".nt-tag.is-status")).toBeVisible();
});
