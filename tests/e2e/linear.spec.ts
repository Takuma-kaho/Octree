import { LINEAR_KEY_URL } from "../../app/shared/model/connect";
import { edit, enterInbox, expect, openSettings, row, test } from "./app";

test("Linear は、作った鍵を1つ貼るとつながる", async ({ page }) => {
  await enterInbox(page);
  await page.evaluate(() => {
    window.open = (url) => {
      document.body.dataset.opened = String(url);
      return null;
    };
  });
  await openSettings(page, "apps");
  await page.locator(".st-md-add").click();
  await page.locator('[data-st-connect="linear"]').click();
  await expect(page.locator(".st-form label")).toContainText("API キー");
  await expect(page.locator("[data-st-keylink]")).toContainText("API キーを作る");
  await page.locator("[data-st-keylink]").click();
  await expect(page.locator("body")).toHaveAttribute("data-opened", LINEAR_KEY_URL);
  const field = page.locator("[data-st-key]");
  await field.fill("bad");
  await page.locator("[data-st-keyok]").click();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill("lin_api_test");
  await page.locator("[data-st-keyok]").click();
  await expect(page.locator(".st-toast")).toContainText("Linear");
  await expect(page.locator(".st-dh")).toContainText("memo-app");
  await expect(page.locator(".st-md-detail")).toContainText("担当の Issue とメンション");
});

test("担当の Issue は、次の状態に進めるかを選べる", async ({ page, dataDir }) => {
  await enterInbox(page);
  edit(
    dataDir,
    `BEGIN;
 UPDATE connectors SET service='linear',feed='assigned',connect_method='api_key',account_label='memo-app' WHERE id='con_01';
 UPDATE items SET source='linear',title='MEM-12 起動を速くする',reason='decision_needed',prep='proposed',ai_line='Assigned to you' WHERE id='itm_D04';
 UPDATE messages SET body='起動に4秒かかる。2秒以内にしたい。' WHERE id='msg_D04_1';
 DELETE FROM artifacts WHERE item_id='itm_D04';
 DELETE FROM messages WHERE id='msg_D04_2';
 INSERT OR REPLACE INTO conversations(item_id,connector_id,external_id,reply) VALUES ('itm_D04','con_01','i1','{"to":[{"name":"MEM-12","address":"MEM-12"}],"cc":[],"meta":{"issue":"i1","parent":""}}');
 UPDATE proposals SET question='MEM-12 起動を速くする' WHERE id='prp_D04';
 DELETE FROM options WHERE proposal_id='prp_D04';
 INSERT INTO options(id,proposal_id,seq,label,next_kind,next_state,result_text,recommended,connector_id,move) VALUES
  ('opt_l1','prp_D04',1,'Move to In Progress','comment','done','Moved to In Progress',0,'con_01','s2'),
  ('opt_l2','prp_D04',2,'Write it myself','other','needs_decision','',0,'con_01',NULL);
 COMMIT;`
  );
  await page.reload();
  await expect(row(page, "itm_D04")).toContainText("あなたの担当になりました");
  await row(page, "itm_D04").click();
  await expect(page.locator(".itm-op .nm")).toHaveText(["In Progress に移す", "自分で書く"]);
  await page.screenshot({ path: test.info().outputPath("linear.png") });
  await page.locator(".itm-op").first().click();
  await expect(page.locator(".snd-toast, .snd-host").first()).toBeVisible();
});
