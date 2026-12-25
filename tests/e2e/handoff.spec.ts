import { edit, enterInbox, expect, get, itemsOf, row, test } from "./app";

// 届いた Issue をエージェントに頼むところ。作業するのは、案件のプロジェクトのフォルダ
const seed = (dir: string) =>
  edit(
    dir,
    `BEGIN;
 UPDATE connectors SET service='linear',feed='assigned',connect_method='api_key',account_label='memo-app' WHERE id='con_01';
 UPDATE items SET source='linear',title='MEM-12 起動を速くする',reason='decision_needed',prep='proposed',ai_line='Assigned to you',project_id=NULL WHERE id='itm_D04';
 UPDATE messages SET body='起動に4秒かかる。2秒以内にしたい。' WHERE id='msg_D04_1';
 DELETE FROM artifacts WHERE item_id='itm_D04';
 DELETE FROM messages WHERE id='msg_D04_2';
 INSERT OR REPLACE INTO conversations(item_id,connector_id,external_id,reply) VALUES ('itm_D04','con_01','i1','{"to":[{"name":"MEM-12","address":"MEM-12"}],"cc":[],"meta":{"issue":"i1","parent":""}}');
 DELETE FROM options WHERE proposal_id='prp_D04';
 INSERT INTO options(id,proposal_id,seq,label,next_kind,next_state,result_text,recommended,connector_id,move) VALUES
  ('opt_l0','prp_D04',1,'Ask an agent','continue_work','needs_decision','',0,'con_01',NULL),
  ('opt_l1','prp_D04',2,'Move to In Progress','comment','done','Moved to In Progress',0,'con_01','s2'),
  ('opt_l2','prp_D04',3,'Write it myself','other','needs_decision','',0,'con_01',NULL);
 COMMIT;`
  );

test("Issue をエージェントに頼む。プロジェクトは上から変えられて、何も書かずに始められる", async ({
  page,
  dataDir,
  problems
}) => {
  await enterInbox(page);
  seed(dataDir);
  await page.reload();
  await row(page, "itm_D04").click();
  await expect(page.locator(".itm-op .nm")).toHaveText([
    "Claude Code に頼む",
    "In Progress に移す",
    "自分で書く"
  ]);
  // 自分で書くほうは、いままでどおり相手への返信
  await page.locator(".itm-op").nth(2).click();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-replyin]")).toHaveAttribute("placeholder", /に返信…$/);
  await expect(page.locator("[data-ak-model]")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.locator(".itm-op").first().click();
  await page.keyboard.press("Enter");
  const field = page.locator("[data-replyin]"),
    send = page.locator(".itm-replywrap [data-ak-send]");
  await expect(field).toHaveAttribute("placeholder", "付け足すことがあれば書く…");
  await expect(page.locator(".itm-replywrap [data-ak-model]")).toContainText("Opus");
  await expect(send).toBeEnabled();
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("ask.png") });
  // 書いている途中で移しても、頼む欄と文は残る
  await field.fill("テストも");
  await page.locator("#itemMore").click();
  await page.locator('[data-mm="proj"]').click();
  await page.locator('[data-setproj="prj_01"]').click();
  await expect(page.locator(".itm-meta")).toContainText("メモアプリ");
  await expect(field).toHaveAttribute("placeholder", "付け足すことがあれば書く…");
  await expect(field).toHaveValue("テストも");
  await field.fill("");
  await expect(send).toBeEnabled();
  await field.press("Enter");
  await expect.poll(async () => (await get(page, "itm_D04")).item.state).toBe("done");
  const thread = (await itemsOf(page)).find(
    (x) => x.title === "MEM-12 起動を速くする" && x.id !== "itm_D04"
  )!;
  expect(thread.state).toBe("in_progress");
  expect(thread).toHaveProperty("project_id", "prj_01");
  await page.locator('[data-nav="inbox"]').first().click();
  await page.getByText("進行中").first().click();
  await page.locator(`[data-id="${thread.id}"]`).first().click();
  const trigger = page.locator(".itm-trigger");
  await expect(trigger).toContainText("MEM-12 起動を速くする");
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath("thread.png") });
  await trigger.click();
  await expect(page.getByRole("main")).toContainText("起動に4秒かかる");
  expect(problems).toEqual([]);
});

test("終わったら、エージェントの報告を直して、元の Issue にコメントする", async ({ page, dataDir }) => {
  await enterInbox(page);
  seed(dataDir);
  edit(
    dataDir,
    `BEGIN;
 UPDATE items SET source='github',title='検索が遅い' WHERE id='itm_D04';
 UPDATE items SET parent_item_id='itm_D04' WHERE id='itm_D01';
 UPDATE options SET seq=9 WHERE id='opt_D01_2';
 UPDATE options SET label='Comment on the issue',next_kind='comment',next_state='needs_decision',result_text='',recommended=0,connector_id='con_01' WHERE id='opt_D01_1';
 COMMIT;`
  );
  await page.reload();
  await row(page, "itm_D01").click();
  await page.locator(".itm-op").first().click();
  const field = page.locator("[data-replyin]");
  await expect(field).toHaveAttribute("placeholder", "検索が遅い にコメント…");
  await expect(field).toHaveValue(/同期のずれを直しました/);
  await expect(page.locator(".itm-replywrap [data-ak-model]")).toHaveCount(0);
  await field.fill("直しました。");
  await field.press("Enter");
  await expect.poll(async () => (await get(page, "itm_D01")).item.state).toBe("done");
});
