import { called, shape, call, edit, enterInbox, expect, row, test } from "./app";

test("プロジェクトなしで送ると、文に名前があってもプロジェクトに入らない", async ({ page, problems }) => {
  await enterInbox(page);
  await page.keyboard.press("n");
  const project = page.locator('[data-ntmenu="proj"]');
  await project.click();
  await page.locator('[data-ntset="proj|none"]').click();
  await expect(project).toContainText("プロジェクトなし");
  await page.locator("[data-ntin]").fill("喫茶ミナトの話");
  await page.locator("#newThreadView [data-ak-send]").click();
  await expect(page.locator(".nt-tags [data-ntmenu=proj]")).toContainText("プロジェクトなし");
  expect(problems).toEqual([]);
});

test("止まった案件の題と理由、選択肢は言語を変えると切り替わる", async ({ app, page, dataDir }) => {
  await enterInbox(page);
  edit(
    dataDir,
    `UPDATE messages SET headline='You’re signed out of Claude Code', body=NULL WHERE id='msg_D09_1';
 UPDATE artifacts SET data=json_set(data,'$.line','Sign in to continue this task.','$.note','') WHERE id='art_D09_1';
 UPDATE options SET label='Sign in and continue',recovery=json_object('kind','sign_in','engine','claude_code') WHERE id='opt_D09_1';
 UPDATE options SET label='Choose another folder',recovery=json_object('kind','folder','project','prj_01','path','missing') WHERE id='opt_D09_2';`
  );
  await row(page, "itm_D09").click();
  const title = page.locator(".itm-turn.is-fail .itm-q");
  await expect(title).toHaveText("Claude Code からサインアウトしています");
  await expect(page.locator(".itm-turn.is-fail .bad")).toHaveText("サインインすると作業を再開できます。");
  await expect(page.locator(".itm-op .nm").first()).toHaveText("サインインして続ける");
  await call(page, "set_setting", { changes: { language: "en" } });
  await expect(title).toHaveText("You’re signed out of Claude Code");
  await expect(page.locator(".itm-op .nm").first()).toHaveText("Sign in and continue");

  await shape(app, { sign_in_engine: { fail: 1 } });
  await page.locator(".itm-op").first().click();
  await expect.poll(() => called(app, "sign_in_engine")).toBe(1);
  await expect(title).toBeVisible();
  await page.locator(".itm-op").nth(1).click();
  await page.keyboard.press("Enter");
  await expect.poll(() => called(app, "choose_folder")).toBe(1);
  expect(await called(app, "decide")).toBe(0);
  await expect(title).toBeVisible();
});
