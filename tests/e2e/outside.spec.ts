import { edit, enterInbox, expect, test } from "./app";

// 最初の見本は変えず、このテストだけ同じ計画を外から頼む
test("Cursor の依頼を絞り込み、モデルなしで返信を開き、選んだ答えを返す", async ({
  page,
  dataDir,
  problems
}) => {
  await enterInbox(page);
  edit(
    dataDir,
    `
    UPDATE items SET origin='other_app', client_app_id='cli_01', source='claude_code', agent_id=NULL WHERE id='itm_D06';
    UPDATE messages SET engine=NULL, trust='external_untrusted' WHERE item_id='itm_D06';
    UPDATE options SET next_kind='other', next_state='done', result_text='Answered Cursor' WHERE proposal_id='prp_D06';
  `
  );
  await page.reload();
  const chip = page.locator('.ibx-chip[aria-label="Cursor"]');
  await chip.click();
  await expect(page.locator(".ibx-row")).toHaveCount(1);
  await expect(page.locator(".ibx-name")).toHaveText("Cursor");
  await page.locator(".ibx-row").click();
  await expect(page.locator(".itm-th b")).toHaveText("Cursor");
  await expect(page.locator(".itm-av .src-cursor")).toBeVisible();
  await page.locator("#itemMore").click();
  await expect(page.locator('[data-mm="open"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.locator("[data-reply]").click();
  await expect(page.locator("[data-replyin]")).toHaveAttribute("placeholder", "Cursor に返信…");
  await expect(page.locator(".itm-replywrap [data-ak-model]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.locator(".itm-op.is-on").click();
  await expect(page.locator(".itm-toast")).toContainText("Cursor に答えました");
  await page.locator('#sideRecent [data-id="itm_D06"] .src-cursor').click();
  await expect(page.locator(".nt-who .src-cursor")).toBeVisible();
  await expect(page.locator("[data-ntdock], [data-nthalt]")).toHaveCount(0);
  await page.locator("#searchOpen").click();
  await page.locator("#searchInput").fill("メニューページ");
  await expect(page.locator(".sr-mark .src-cursor")).toBeVisible();
  expect(problems).toEqual([]);
});
