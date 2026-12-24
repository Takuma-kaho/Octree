import { called, enterInbox, expect, row, shape, test } from "./app";

// スレッドを別のプロジェクトへ移す（処理ロジック 3-5、画面詳細設計 2-7）
test("作業中は選べない。止めると、確かめてから移り、元に戻せる", async ({ app, page, problems }) => {
  await enterInbox(page);
  await shape(app, {});
  await page.locator('[data-tab="progress"]').click();
  await row(page, "itm_P01").click();
  const tag = page.locator('.nt-tags [data-ntmenu="proj"]'),
    to = page.locator('[data-ntset="proj|prj_02"]');
  await tag.click();
  await expect(to).toBeDisabled();
  await expect(page.locator("[data-new-project]")).toBeDisabled();
  await expect(page.locator(".pri-note")).toHaveText("作業を止めると、移せます");
  await page.keyboard.press("Escape");
  await page.keyboard.press("s");
  await expect(page.locator(".nt-tag.is-stopped")).toBeVisible();
  await tag.click();
  await to.click();
  const box = page.locator(".cf-box");
  await expect(box.locator("b")).toHaveText("「喫茶ミナト」に移しますか？");
  await expect(box.locator("p")).toHaveText(
    "次の指示から、作業フォルダが変わります。いまのファイルは移りません。"
  );
  await expect(box.locator("button")).toHaveText(["キャンセル", "移す"]);
  await expect(page.locator("[data-cf-no]")).toBeFocused();
  await page.locator("[data-cf-no]").click();
  expect(await called(app, "move_to_project")).toBe(0);
  await page.waitForTimeout(450);
  await tag.click();
  await to.click();
  await page.locator("[data-cf-ok]").click();
  await expect(tag).toContainText("喫茶ミナト");
  const moved = page.locator(".nt-end:has(code)");
  await expect(moved).toContainText("喫茶ミナト に移しました");
  await expect(moved).toContainText("次の指示から、ここで作業します");
  await page.keyboard.press("z");
  await expect(moved).toHaveCount(0);
  await expect(tag).toContainText("メモアプリ");
  await expect(page.locator("#toastLayer .itm-toast")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("作業のないメールは、聞かずに移す。確認を待っているものは選べない", async ({ app, page }) => {
  await enterInbox(page);
  await shape(app, {});
  await row(page, "itm_D04").click();
  const menu = async (): Promise<void> => {
    await page.locator("#itemMore").click();
    await page.locator('[data-mm="proj"]').click();
  };
  await menu();
  await page.locator('[data-setproj="prj_03"]').click();
  await expect(page.locator("#toastLayer .itm-toast")).toContainText("発信 に移しました");
  await expect(page.locator(".cf")).toHaveCount(0);
  await expect(page.locator(".itm-meta")).toContainText("発信");
  await page.keyboard.press("z");
  await expect(page.locator(".itm-meta")).toContainText("喫茶ミナト");
  await page.keyboard.press("Escape");
  await row(page, "itm_D02").click();
  await menu();
  await expect(page.locator('[data-setproj]:not([aria-checked="true"])').first()).toBeDisabled();
  await expect(page.locator(".pri-note")).toHaveText("確認に答えると、移せます");
});
