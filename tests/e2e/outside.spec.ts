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

test("自動の作業の先頭から、非表示と完了のメールをキーで開ける", async ({ page, dataDir, problems }) => {
  await enterInbox(page);
  edit(
    dataDir,
    `
    UPDATE items SET parent_item_id='itm_D04',automation_id='aut_01' WHERE id IN ('itm_P01','itm_D06');
    UPDATE items SET state='hidden',unread=0 WHERE id='itm_D04';
    UPDATE messages SET label='Automation' WHERE id='msg_P01_1';
    UPDATE messages SET seq=2 WHERE id='msg_D06_1';
    INSERT INTO messages (id,item_id,seq,author_kind,failed,kind,body,trust,at,label)
    SELECT 'msg_first','itm_D06',1,'user',0,'message',body,'user',at,'Automation' FROM messages WHERE id='msg_P01_1';
    UPDATE items SET current_from_seq=2 WHERE id='itm_D06';
  `
  );
  await page.reload();
  await page.locator('[data-tab="progress"]').click();
  await page.locator('.ibx-row[data-id="itm_P01"]').click();
  const link = page.getByRole("button", { name: /佐藤 美咲 · トップの写真/ });
  await expect(link).toBeVisible();
  await expect(page.locator("[data-ntautolink]")).toHaveCount(0);
  await link.press("Enter");
  await expect(page.locator(".nt-title")).toHaveText("トップの写真を差し替えたい");
  await page.locator("#navBack").click();
  edit(dataDir, "UPDATE items SET state='done' WHERE id='itm_D04'");
  await page.locator('[data-tab="decide"]').click();
  await page.locator('.ibx-row[data-id="itm_D06"]').click();
  await expect(link).toBeVisible();
  await link.press("Space");
  await expect(page.locator(".nt-title")).toHaveText("トップの写真を差し替えたい");
  expect(problems).toEqual([]);
});

test("メールや通知を選ぶと時刻を聞かず、狭い画面でもくり返しを外せる", async ({ page, app }) => {
  await enterInbox(page);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(700, 680));
  await page.locator("#newThreadTop").click();
  await page.locator('[data-ntmenu="mode"]').click();
  await page.locator("[data-ntrep]").click();
  await page.locator('[data-ntreppage="freq"]').click();
  const choice = page.locator('[data-ntrepf="similar"]');
  await expect(choice).toHaveText("メールや通知が届いたとき");
  await choice.click();
  await expect(page.locator('[data-ntreppage="time"]')).toHaveCount(0);
  await page.locator("[data-ntrepset]").click();
  await expect(page.locator("[data-ntrepx]")).toBeInViewport();
  await page.locator("[data-ntrepx]").click();
  await expect(page.locator(".nt-repchip")).toHaveCount(0);
});
