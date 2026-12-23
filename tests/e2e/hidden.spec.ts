import { call, enterInbox, expect, row, shape, test } from "./app";

test("完了の右上から、非表示の一覧を見て戻せる。件数と絞り込みが合い、片づけるキーは効かない", async ({
  page
}) => {
  await enterInbox(page);
  const toast = page.locator("#toastLayer .itm-toast");
  const chip = page.locator("[data-hidden]"),
    tab = (name: string) => page.locator(`.ibx-tab[data-tab="${name}"]`);
  await tab("done").click();
  await expect(chip).toHaveCount(0);
  await call(page, "hide", { item_id: "itm_D08", reason: "あとでまとめて見る" });
  await call(page, "hide", { item_id: "itm_D04", reason: null });
  await expect(chip).toContainText("2");
  // 開き直しても残る
  await page.reload();
  await tab("done").click();
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  const rows = page.locator(".ibx-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute("data-id", "itm_D04");
  await expect(row(page, "itm_D08")).toContainText("理由：あとでまとめて見る");
  await page.keyboard.press("j");
  await page.keyboard.press("e");
  await page.keyboard.press("x");
  await expect(page.locator(".itm-why")).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  // 来たところと、プロジェクトで絞る
  await page.locator('.ibx-chips [data-src="github"]').click();
  await expect(rows).toHaveCount(1);
  await page.locator('[data-nav="project"][data-id="prj_02"]').click();
  await expect(chip).toContainText("1");
  await expect(rows).toHaveCount(1);
  await page.locator('[data-nav="inbox"]').click();
  await expect(rows).toHaveCount(2);
  // もう一度押すと、完了に戻る
  await chip.click();
  await expect(row(page, "itm_D04")).toHaveCount(0);
  await chip.click();
  // ダブルクリックでも、戻るのは1件
  await row(page, "itm_D04").locator('[data-act="restore"]').dblclick();
  await expect(rows).toHaveCount(1);
  await expect(toast).toContainText("判断待ちに戻しました");
  await page.waitForTimeout(450);
  await row(page, "itm_D08").locator('[data-act="restore"]').click();
  await expect(page.locator(".ibx-empty")).toHaveText("非表示のものはありません");
  await toast.locator("[data-sendopen]").click();
  await expect(page.locator("#item")).toBeVisible();
  await page.keyboard.press("Escape");
  // 隠して取り消すと、件数も戻る
  await tab("decide").click();
  await row(page, "itm_D08").hover();
  await row(page, "itm_D08").locator('[data-act="hide"]').click();
  await expect(page.locator("[data-iwhyin]")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row(page, "itm_D08")).toHaveCount(0);
  await tab("done").click();
  await expect(chip).toContainText("1");
  await page.keyboard.press("z");
  await expect(chip).toHaveCount(0);
});

test("開きかけのスレッドは、非表示の一覧に替えたら開かない。隠し直したら、新しい理由が出る", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await call(page, "hide", { item_id: "itm_D04", reason: null });
  await page.locator('.ibx-tab[data-tab="done"]').click();
  await shape(app, { get_item: { wait: 400 } });
  await page.locator(".ibx-row").first().click();
  await page.locator("[data-hidden]").click();
  await page.waitForTimeout(600);
  await expect(page.locator("#newThreadView")).toBeHidden();
  await expect(row(page, "itm_D04")).toBeVisible();

  await shape(app, { list_hidden: { waits: [600, 0, 0] } });
  const item_id = "itm_D08";
  await call(page, "hide", { item_id, reason: "前の理由" });
  await page.waitForTimeout(100);
  await call(page, "unhide", { item_id });
  await page.waitForTimeout(100);
  await call(page, "hide", { item_id, reason: "新しい理由" });
  await expect(row(page, item_id)).toContainText("新しい理由");
  await page.waitForTimeout(700);
  await expect(row(page, item_id)).toContainText("新しい理由");
  // 隠し直したあとの一覧が取れなくても、前の理由は出さない
  await call(page, "unhide", { item_id });
  await page.waitForTimeout(100);
  await shape(app, { list_hidden: { fail: 1 } });
  await call(page, "hide", { item_id, reason: "3つ目の理由" });
  await page.waitForTimeout(200);
  await expect(page.locator(".ibx-list")).not.toContainText("新しい理由");
});
