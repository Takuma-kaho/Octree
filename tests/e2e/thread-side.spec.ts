import type { Page } from "@playwright/test";
import { call, edit, enterInbox, expect, get, row, shape, stateOf, test } from "./app";

const ID = "itm_P01";
const SAID = "ダークモードで、文字が読みにくいところを直して";
const LONG =
  "対象は日本とアメリカを中心に、ヨーロッパも含めていい。理由は公的な記録で確かめられるものだけにして。".repeat(
    5
  );
const text = (s: string): string => `'${s.replaceAll("'", "''")}'`;
const shot = async (page: Page, name: string): Promise<void> => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
};
// 進行中のスレッドを開く。見本の「いまの一言」が割り込まないように、次の予定を遠くに置く
async function openWorking(page: Page, dataDir: string, said = SAID): Promise<void> {
  await enterInbox(page);
  edit(
    dataDir,
    `INSERT INTO demo_messages(run_id,due_at,message) SELECT id,9999999999999,'{}' FROM runs WHERE item_id='${ID}';
     DELETE FROM messages WHERE item_id='${ID}' AND kind='report';
     UPDATE messages SET body=${text(said)} WHERE item_id='${ID}' AND author_kind='user';`
  );
  await page.reload();
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, ID).click();
  await expect(page.locator("#newThreadView .nt-title")).toBeVisible();
}
// 見ているスレッドの作業が終わって、判断待ちになる
async function finish(page: Page, dataDir: string): Promise<void> {
  edit(
    dataDir,
    `BEGIN;
     INSERT INTO messages(id,item_id,seq,author_kind,engine,kind,headline,body,comments,attachments,trust,failed,at)
      VALUES ('fin','${ID}',90,'agent','claude_code','question','色を直しました。','3か所の文字を明るくしました。','[]','[]','local_workspace',0,${Date.now()});
     UPDATE runs SET state='succeeded',doing=NULL WHERE item_id='${ID}';
     UPDATE items SET state='needs_decision',work_state=NULL,current_from_seq=90 WHERE id='${ID}';
     INSERT INTO proposals(id,item_id,question,state,created_at) VALUES ('prp_fin','${ID}','色を直しました。','open',${Date.now()});
     INSERT INTO options(id,proposal_id,seq,label,next_kind,next_state,result_text,recommended) VALUES
      ('opt_fin1','prp_fin',1,'Looks good','other','done','Marked done',1),
      ('opt_fin2','prp_fin',2,'Write it myself','other','needs_decision','',0);
     COMMIT;`
  );
  // できごとが届く
  await call(page, "mark_unread", { item_id: ID });
}

test("頼んだ文は、作業が終わって画面が替わっても、答えの上に残る", async ({ page, dataDir, problems }) => {
  await openWorking(page, dataDir, LONG);
  const working = page.locator("#newThreadView .pst-bub");
  await expect(working).toHaveText(LONG);
  await finish(page, dataDir);
  const asked = page.locator("#item .itm-asked");
  await expect(asked.locator(".pst-bub")).toHaveText(LONG);
  // 1往復だけなので、前のやり取りはない。長い文はたたみ、押すと全部出る
  await expect(page.locator("#item [data-pst-open]")).toHaveCount(0);
  await expect(asked.locator(".is-clamp")).toHaveCount(1);
  await shot(page, "folded");
  await asked.locator(".itm-body").click();
  await expect(asked.locator(".is-clamp")).toHaveCount(0);
  await expect(page.locator("#item .itm-turn")).toHaveCount(1);
  expect(problems).toEqual([]);
});

test("返信を書いている途中で作業が終わっても、欄は開いたままで、続けて打てる", async ({
  page,
  dataDir,
  problems
}) => {
  await openWorking(page, dataDir);
  await page.keyboard.press("r");
  const typing = page.keyboard.type("reads 1 and e, then more", { delay: 25 });
  await page.waitForTimeout(150);
  await finish(page, dataDir);
  await typing;
  const field = page.locator("#item [data-replyin]");
  await expect(field).toHaveValue("reads 1 and e, then more");
  await expect(field).toBeFocused();
  await shot(page, "writing");
  // 打った文字は、どれも画面のキーにならない
  expect(await stateOf(page, ID)).toBe("needs_decision");
  // 途中にカーソルを置いていたら、そこから続く
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("!");
  await expect(field).toHaveValue("reads 1 and e, then mor!e");
  await expect(page.locator("#newThreadView")).toBeHidden();
  expect(problems).toEqual([]);
});

test("進行中でも横で聞ける。作業は止まらず、終わっても相談は開いたまま", async ({
  page,
  dataDir,
  problems
}) => {
  await openWorking(page, dataDir);
  await page.keyboard.press("a");
  const side = page.locator(".nt-side"),
    field = side.locator("[data-askin]");
  await expect(field).toBeFocused();
  await page.keyboard.type("いまどこまで進んだ？");
  await page.keyboard.press("Enter");
  await expect(side.locator(".ak-bub")).toHaveText("いまどこまで進んだ？");
  await expect(side.locator(".ak-acts")).toBeVisible({ timeout: 15_000 });
  await shot(page, "asked");
  const d = await get(page, ID);
  expect(d.item.state).toBe("in_progress");
  expect(d.messages.filter((m) => m.author_kind === "user")).toHaveLength(1);
  // 答えを返信に使うと、欄に入って、相談は閉じる
  await side.locator("[data-ak-use]").click();
  await expect(page.locator("[data-ntin]")).not.toHaveValue("");
  await expect(side).toBeHidden();
  await page.locator("[data-ntin]").fill("");
  await page.keyboard.press("Escape");
  // 書いている途中で作業が終わっても、相談の続きを打てる
  await page.locator("[data-ntask]").click();
  await field.pressSequentially("この色は");
  await finish(page, dataDir);
  const there = page.locator("#item [data-askin]");
  await expect(there).toBeFocused();
  await page.keyboard.type("読める？");
  await expect(there).toHaveValue("この色は読める？");
  await expect(page.locator("#item .ak-bub")).toHaveText("いまどこまで進んだ？");
  await shot(page, "after");
  expect(problems).toEqual([]);
});

test("相談を送っている途中で画面が替わっても、送った文は欄に残らない", async ({
  app,
  page,
  dataDir,
  problems
}) => {
  await openWorking(page, dataDir);
  await page.keyboard.press("a");
  await page.locator(".nt-side [data-askin]").fill("この色は読める？");
  await shape(app, { ask: { wait: 1200 } });
  await page.keyboard.press("Enter");
  await finish(page, dataDir);
  const field = page.locator("#item [data-askin]");
  await expect(field).toBeVisible();
  await expect(page.locator("#item .ak-bub")).toHaveText("この色は読める？");
  await expect(field).toHaveValue("");
  expect((await get(page, ID)).ask.turns).toHaveLength(1);
  expect(problems).toEqual([]);
});

test("相談のメニューは、Esc で1つずつ閉じる。記録は開いたまま", async ({ page, dataDir }) => {
  await openWorking(page, dataDir);
  const side = page.locator(".nt-side"),
    steps = page.locator("#newThreadView details.nt-steps").first();
  await steps.locator("> summary").click();
  await page.keyboard.press("a");
  await expect(side).toBeVisible();
  await expect(steps).toHaveAttribute("open");
  await side.locator("[data-ak-attach]").click();
  await expect(side.locator(".ak-tray")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(side.locator(".ak-tray")).toHaveCount(0);
  await expect(side).toBeVisible();
  await side.locator("[data-ak-model]").click();
  await side.locator(".ak-pop button").first().click();
  await page.keyboard.press("Escape");
  await expect(side.locator(".ak-pop")).toHaveCount(0);
  await expect(side).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(side).toBeHidden();
  await expect(steps).toHaveAttribute("open");
});

test("設定を重ねているあいだは替えず、閉じたら書いていた続きから打てる", async ({ app, page, dataDir }) => {
  await openWorking(page, dataDir);
  await page.keyboard.press("r");
  await page.keyboard.type("続けて");
  // 替えるために中身を取りに行っているあいだに、設定を開いた
  await shape(app, { get_item: { wait: 600 } });
  await finish(page, dataDir);
  await page.keyboard.press("Meta+,");
  await expect(page.locator("#settings")).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.locator("#item")).toBeHidden();
  await page.keyboard.press("Escape");
  const field = page.locator("#item [data-replyin]");
  await expect(field).toBeFocused();
  await page.keyboard.type("e1");
  await expect(field).toHaveValue("続けてe1");
  expect(await stateOf(page, ID)).toBe("needs_decision");
});

test("相談に話している途中で画面が替わっても、聞き取った文は残る", async ({ page, dataDir }) => {
  await openWorking(page, dataDir);
  await page.keyboard.press("a");
  const side = page.locator(".nt-side"),
    field = side.locator("[data-askin]"),
    mic = side.locator("[data-ak-mic]");
  await mic.click();
  await expect(field).not.toHaveValue("");
  // 話しているあいだは、画面のキーは効かない。Esc は聞き取りだけをやめる
  await page.keyboard.press("e");
  expect(await stateOf(page, ID)).toBe("in_progress");
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("");
  await expect(side).toBeVisible();
  await mic.click();
  await expect(field).not.toHaveValue("");
  await finish(page, dataDir);
  const there = page.locator("#item [data-askin]");
  await expect(there).toBeFocused();
  await expect(there).not.toHaveValue("");
  await expect(page.locator("#item [data-ak-mic].is-rec")).toHaveCount(0);
});
