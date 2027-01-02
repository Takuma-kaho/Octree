import type { Page } from "@playwright/test";
import { call, edit, enterInbox, expect, get, row, test } from "./app";

const ID = "itm_P01";
const shot = async (page: Page, name: string): Promise<void> => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
};
const json = (value: object): string => `'${JSON.stringify(value).replaceAll("'", "''")}'`;
const QUEUED = `UPDATE runs SET state='succeeded',doing=NULL WHERE item_id='${ID}';
  UPDATE items SET state='in_progress',work_state='queued' WHERE id='${ID}';`;
// PR を作って、チェックを待っているところ
const wait = (dataDir: string, passed: number, total: number, auto: boolean): void =>
  edit(
    dataDir,
    `DELETE FROM demo_messages; DELETE FROM pulls; ${QUEUED}
     INSERT INTO pulls(id,connector_id,repo,number,url,branch,base,head,state,auto_merge,passed,total,pushed_at,details)
      SELECT '${ID}',id,'memo-app/memo-app',128,'https://github.com/memo-app/memo-app/pull/128','fix','main','abc','checking',${Number(auto)},${passed},${total},1,'{}'
      FROM connectors WHERE service='github' LIMIT 1;`
  );

test("チェックを待つあいだは進行中に数が出て、自動マージはその場でやめられる", async ({
  page,
  dataDir,
  problems
}) => {
  await enterInbox(page);
  wait(dataDir, 0, 0, false);
  await call(page, "mark_unread", { item_id: ID });
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  const status = row(page, ID).locator(".ibx-work");
  await expect(status).toHaveText("チェック待ち");
  wait(dataDir, 3, 5, true);
  await call(page, "mark_unread", { item_id: ID });
  await expect(status).toHaveText("チェック 3 / 5");
  // エンジンは動いていないので、止めるボタンは出さない
  await row(page, ID).hover();
  await expect(row(page, ID).locator('[data-act="done"]')).toBeVisible();
  await expect(row(page, ID).locator('[data-act="halt"]')).toHaveCount(0);
  await shot(page, "list");

  await row(page, ID).click();
  const view = page.locator("#newThreadView"),
    line = view.locator(".nt-end.is-wait");
  await expect(view.locator(".nt-tag.is-queued")).toHaveText("待ち");
  await expect(line).toContainText("チェックが通ったらマージします · 3 / 5");
  await expect(view.locator("[data-nthalt]")).toHaveCount(0);
  await shot(page, "auto");
  await line.locator("[data-nt-cancel-merge]").click();
  await expect(line).toHaveText("チェック 3 / 5");
  expect((await get(page, ID)).item).toMatchObject({ pull: { auto_merge: false } });
  await expect(view.locator(".nt-tag.is-queued")).toBeVisible();
  expect(problems).toEqual([]);
});

test("落ちたチェックは差分より上に出て、問いも選択肢も画面の言葉になる", async ({
  page,
  dataDir,
  problems
}) => {
  await enterInbox(page);
  const question = "2 checks failed. Fix them?";
  const rows = ["screens (4)", "check"].map((name) => ({ name, result: "6m 40s", failed: true }));
  const change = {
    kind: "code_change",
    added: 3,
    removed: 1,
    files: [{ path: "a.ts", added: 3, removed: 1, hunks: [], more: 0 }],
    pull_request: { repo: "memo-app/memo-app", number: 128, head: "fix", base: "main" }
  };
  wait(dataDir, 3, 5, false);
  edit(
    dataDir,
    `UPDATE pulls SET state='failed',proposal_id='prp_pull';
     INSERT INTO messages(id,item_id,seq,author_kind,engine,kind,headline,body,comments,attachments,trust,failed,at)
      VALUES ('msg_pull','${ID}',90,'agent','claude_code','question','${question}',NULL,'[]','[]','local_workspace',0,${Date.now()});
     UPDATE items SET state='needs_decision',work_state=NULL,current_from_seq=90,prep='proposed',ai_line='${question}' WHERE id='${ID}';
     INSERT INTO proposals(id,item_id,question,state,created_at) VALUES ('prp_pull','${ID}','${question}','open',1);
     INSERT INTO options(id,proposal_id,seq,label,next_kind,next_state,result_text,recommended,pull_action)
      VALUES ('opt_pull','prp_pull',1,'Fix it','continue_work','in_progress','Working',1,'fix');
     INSERT INTO artifacts(id,item_id,message_id,kind,name,data,trust)
      SELECT id||'_code_change','${ID}','msg_pull','code_change','',${json(change)},'local_workspace' FROM runs WHERE item_id='${ID}';
     INSERT INTO artifacts(id,item_id,message_id,kind,name,data,trust) VALUES
      ('art_checks','${ID}','msg_pull','test_result','Checks',${json({ kind: "test_result", summary: "3 / 5 passed", rows })},'external_untrusted'),
      ('art_why','${ID}','msg_pull','error','',${json({ kind: "error", line: "sync.test.ts > order", note: "" })},'external_untrusted');`
  );
  await call(page, "mark_unread", { item_id: ID });
  await expect(row(page, ID).locator(".ibx-ai")).toHaveText("チェックが2つ落ちました。直す？");
  await row(page, ID).click();
  const item = page.locator("#item");
  await expect(item.locator(".itm-q")).toHaveText("チェックが2つ落ちました。直す？");
  await expect(item.locator(".itm-art-h b")).toHaveText(["チェック", "PR #128"]);
  await expect(item.locator(".itm-ok.is-bad")).toHaveCount(2);
  await expect(item.locator(".itm-art-h .r").first()).not.toHaveClass(/add/);
  await expect(item.locator(".itm-dock")).toContainText("直して");
  await shot(page, "failed");
  // 片づいたあとにスレッドで読み返しても、画面の言葉のまま
  edit(dataDir, `UPDATE items SET state='done',ai_line='Merged' WHERE id='${ID}'`);
  await page.reload();
  await page.locator('.ibx-tab[data-tab="done"]').click();
  await row(page, ID).click();
  await expect(page.locator("#newThreadView .nt-log")).toContainText("チェックが2つ落ちました。直す？");
  expect(problems).toEqual([]);
});
