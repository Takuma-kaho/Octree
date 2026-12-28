import { edit, enterInbox, expect, row, shape, test } from "./app";

test.beforeEach(async ({ page, dataDir }) => {
  await enterInbox(page);
  edit(
    dataDir,
    `INSERT INTO conversations(item_id,connector_id,reply) VALUES ('itm_D04','con_01',
    '{"to":[{"name":"佐藤 美咲","address":"sato@example.com"}],"cc":[{"name":"田中 蓮","address":"ren@example.com"},{"name":"鈴木 結衣","address":"yui@example.com"}],"meta":{}}');
    INSERT INTO messages(id,item_id,seq,author_kind,author_name,failed,kind,body,trust,at)
    VALUES('previous','itm_D04',0,'person','佐藤 美咲',0,'message','前のメール','external_untrusted',1000);`
  );
});

test("人の前のメールはたたみ、CC を外した人数で送信の残り時間を知らせる", async ({ app, page }) => {
  // 裏から届く取り消し期限だけを10秒にする
  await app.evaluate(({ ipcMain }) => {
    type Handler = (
      event: unknown,
      name: string,
      input: unknown
    ) => Promise<{ value?: { undo?: { until: number } } }>;
    const real = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get(
      "octree:call"
    )!;
    ipcMain.removeHandler("octree:call");
    ipcMain.handle("octree:call", async (event, name: string, input: unknown) => {
      const out = await real(event, name, input);
      if (name === "decide" && out.value?.undo) out.value.undo.until = Date.now() + 10000;
      return out;
    });
  });
  await row(page, "itm_D04").click();
  await expect(page.locator(".pst-turn")).toHaveCount(0);
  await page.locator("[data-pst-open]").click();
  await expect(page.locator(".pst-turn .itm-p")).toHaveText("前のメール");
  const cc = page.getByRole("button", { name: /ren@example.com/ });
  await cc.click();
  await expect(cc).toHaveAttribute("aria-pressed", "false");
  await page.locator(".itm-sendb").click();
  const toast = page.locator(".itm-toast");
  await expect(toast.locator("b")).toHaveText("佐藤 美咲 ほか1人 に送ります");
  await expect(toast).toContainText("あと 10秒");
  await expect(toast.locator("[data-undo]")).toHaveCount(1);
  await expect(toast).toContainText("あと 9秒");
  await page.keyboard.press("z");
  await expect(cc).toHaveAttribute("aria-pressed", "false");
  await cc.click();
  await expect(cc).toHaveAttribute("aria-pressed", "true");
});

test("下書きのない返信欄にもCCがあり、断られたら元の選択に戻す", async ({ app, page, dataDir }) => {
  edit(dataDir, "DELETE FROM messages WHERE id='msg_D04_2'");
  await row(page, "itm_D04").click();
  await page.keyboard.press("r");
  const cc = page.locator(".itm-replywrap [data-cc]").first();
  await expect(cc).toHaveAttribute("aria-pressed", "true");
  await shape(app, { set_cc: { fail: 1 } });
  await cc.click();
  await expect(page.locator(".itm-toast")).toBeVisible();
  await expect(cc).toHaveAttribute("aria-pressed", "true");
  await cc.click();
  await expect(cc).toHaveAttribute("aria-pressed", "false");
});
