import { IPC_EVENT } from "../../app/shared/ipc";
import { NOTION_TOKEN_URL, X_CALLBACK_URL, X_CONSOLE_URL } from "../../app/shared/model/connect";
import { copied, edit, enterInbox, expect, openSettings, row, test } from "./app";

test("X は Client ID を貼ってブラウザで許可し、Notion はトークンを貼るとつながる", async ({
  app,
  page,
  dataDir
}) => {
  await enterInbox(page);
  edit(dataDir, "DELETE FROM connectors WHERE service='x'");
  await page.reload();
  await page.evaluate(() => {
    window.open = (url) => {
      document.body.dataset.opened = String(url);
      return null;
    };
  });
  // ブラウザで許可するまで待つところ。1回目はやめる
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, name: string, input: object) => unknown;
    const real = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get(
      "octree:call"
    )!;
    ipcMain.removeHandler("octree:call");
    let stop: (() => void) | undefined,
      count = 0;
    ipcMain.handle("octree:call", async (event, name: string, input: object) => {
      if (name === "stop_github_login") stop?.();
      if (name === "connect" && !count++) {
        await new Promise<void>((resolve) => (stop = resolve));
        return { ok: false, error: { code: "timeout", hint: "" } };
      }
      return real(event, name, input);
    });
  });
  await openSettings(page, "apps");
  await page.locator(".st-md-add").click();
  await page.locator('[data-st-connect="x"]').click();
  await expect(page.locator(".st-step b")).toHaveText(["X で ID を作る", "Client ID を貼る"]);
  await page.locator("[data-st-callback]").click();
  await expect.poll(() => copied(app)).toBe(X_CALLBACK_URL);
  await page.locator("[data-st-keylink]").click();
  await expect(page.locator("body")).toHaveAttribute("data-opened", X_CONSOLE_URL);
  await page.locator("[data-st-key]").fill("client_123");
  await page.screenshot({ path: test.info().outputPath("x.png") });
  await page.locator("[data-st-keyok]").click();
  await expect(page.locator(".st-dlg-f")).toContainText("ブラウザで待っています…");
  await page.locator("[data-st-login-stop]").click();
  await page.locator("[data-st-keyok]").click();
  await expect(page.locator(".st-toast")).toContainText("X をつなぎました");
  await expect(page.locator(".st-md-detail")).toContainText("メンション");

  await page.locator(".st-md-add").click();
  await page.locator('[data-st-connect="notion"]').click();
  await page.locator("[data-st-keylink]").click();
  await expect(page.locator("body")).toHaveAttribute("data-opened", NOTION_TOKEN_URL);
  const field = page.locator("[data-st-key]");
  await field.fill("bad");
  await page.locator("[data-st-keyok]").click();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill("ntn_test");
  await page.locator("[data-st-keyok]").click();
  await expect(page.locator(".st-toast")).toContainText("Notion をつなぎました");
});

test("何についての文かを見せる。X が受け取らなかった返信は、X の画面から返せる", async ({
  app,
  page,
  dataDir
}) => {
  await enterInbox(page);
  edit(
    dataDir,
    `BEGIN;
 UPDATE connectors SET service='notion',feed='mentions' WHERE id='con_01';
 UPDATE items SET source='notion',title='秋メニューの提案書',sender_name='鈴木 葵' WHERE id='itm_D04';
 UPDATE messages SET author_name='鈴木 葵',author_address='',body='@中村 この金額で合っていますか？',quote='合計：480,000円（税込）。内訳は、撮影 120,000円、印刷 360,000円。' WHERE id='msg_D04_1';
 UPDATE messages SET "to"='鈴木 葵',body='内訳の合計と同じなので、合っています。' WHERE id='msg_D04_2';
 UPDATE options SET label='Send reply' WHERE proposal_id='prp_D04' AND seq=1;
 DELETE FROM artifacts WHERE item_id='itm_D04';
 COMMIT;`
  );
  await page.reload();
  await row(page, "itm_D04").click();
  await expect(page.locator(".itm-quote")).toContainText("480,000円");
  await expect(page.locator(".itm-turn").filter({ has: page.locator(".itm-quote") })).toContainText("@中村");
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("quote.png") });

  edit(dataDir, "UPDATE items SET source='x' WHERE id='itm_D04'");
  await page.reload();
  await row(page, "itm_D04").waitFor();
  await app.evaluate(
    ({ BrowserWindow }, channel) =>
      BrowserWindow.getAllWindows()[0]!.webContents.send(channel, {
        type: "send.ended",
        outbound_id: "out_1",
        item_id: "itm_D04",
        result: "failed"
      }),
    IPC_EVENT
  );
  const button = page.locator("[data-sendsource]");
  await expect(button).toHaveText("X で返信");
  await button.click();
});
