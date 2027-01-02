import type { ElectronApplication, Page } from "@playwright/test";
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
// 見ているスレッドの作業が終わって、判断待ちになる。choose：選ぶものがある（なければ、ふつうの答え）
async function finish(
  page: Page,
  dataDir: string,
  {
    n = 1,
    choose = false,
    extra = "",
    app
  }: { n?: number; choose?: boolean; extra?: string; app?: ElectronApplication } = {}
): Promise<void> {
  const seq = 90 + n * 10;
  edit(
    dataDir,
    `BEGIN;
     DELETE FROM demo_messages;
     UPDATE proposals SET state='replaced' WHERE item_id='${ID}' AND state='open';
     UPDATE requests SET state='cancelled' WHERE item_id='${ID}';
     INSERT INTO messages(id,item_id,seq,author_kind,engine,kind,headline,body,comments,attachments,trust,failed,at)
      VALUES ('fin${n}','${ID}',${seq},'agent','claude_code','question','${n}回目の答え。',${text("- 文字を明るくしました。\n".repeat(30))},'[]','[]','local_workspace',0,${Date.now()});
     UPDATE runs SET state='succeeded',doing=NULL WHERE item_id='${ID}';
     UPDATE items SET state='needs_decision',work_state=NULL,current_from_seq=${seq} WHERE id='${ID}';
     INSERT INTO proposals(id,item_id,question,state,created_at) VALUES ('prp${n}','${ID}','${n}回目の答え。','open',${Date.now()});
     INSERT INTO options(id,proposal_id,seq,label,next_kind,next_state,result_text,recommended) VALUES
      ('opt${n}a','prp${n}',1,${choose ? "'Merge it','merge','done','Merged'" : "'Looks good','other','done','Marked done'"},1),
      ('opt${n}b','prp${n}',2,'Write it myself','other','needs_decision','',0);
     ${extra}
     COMMIT;`
  );
  // 本物のエンジンと同じく、最後の文が先に届き、そのあとで判断待ちになる
  if (app) {
    const message = (await get(page, ID)).messages.at(-1);
    await app.evaluate(
      ({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0]!.webContents.send("octree:event", event),
      { type: "thread.message", item_id: ID, message }
    );
    await expect(page.locator("#newThreadView .itm-q").last()).toHaveText(`${n}回目の答え。`);
  }
  await call(page, "mark_unread", { item_id: ID });
}

test("頼んだ文は、作業が終わって画面が替わっても、答えの上に残る", async ({ page, dataDir, problems }) => {
  await openWorking(page, dataDir, LONG);
  const working = page.locator("#newThreadView .pst-bub");
  await expect(working).toHaveText(LONG);
  await finish(page, dataDir, { choose: true });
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
  await finish(page, dataDir, { choose: true });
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
  await finish(page, dataDir, { choose: true });
  const there = page.locator("#item [data-askin]");
  await expect(there).toBeFocused();
  await page.keyboard.type("読める？");
  await expect(there).toHaveValue("この色は読める？");
  await expect(page.locator("#item .ak-bub")).toHaveText("いまどこまで進んだ？");
  await shot(page, "after");
  expect(problems).toEqual([]);
});

test("見ているあいだは、答えが来ても画面が替わらず、そのまま続けられる。離れたら判断待ちに残る", async ({
  app,
  page,
  dataDir,
  problems
}) => {
  await openWorking(page, dataDir);
  const view = page.locator("#newThreadView"),
    tag = view.locator(".nt-tag").first(),
    said = view.locator(".pst-bub");
  // 自分で動かしたあとに長い答えが来ても、読んでいるところから飛ばない
  await view.locator(".nt-title").hover();
  await page.mouse.wheel(0, 3);
  await finish(page, dataDir, { app });
  await expect(tag).toHaveText("判断待ち");
  await expect(view.locator(".itm-q")).toHaveText("1回目の答え。");
  await page.waitForTimeout(400);
  expect(await view.locator(".nt-scroll").evaluate((el) => el.scrollTop)).toBeLessThan(20);
  await expect(page.locator("#item")).toBeHidden();
  await expect.poll(async () => (await get(page, ID)).item.unread).toBe(false);
  await shot(page, "first");

  // 続きを頼むと、待たずにはじまる。前の答えはたたまず、欄も開いたまま
  await page.keyboard.press("r");
  await page.keyboard.type("ほかの画面も同じように");
  await page.keyboard.press("Enter");
  await expect(said).toHaveText([SAID, "ほかの画面も同じように"]);
  await expect(page.locator("[data-ntin]")).toBeFocused();
  expect(await stateOf(page, ID)).toBe("in_progress");
  await expect(view.locator(".itm-q")).toHaveText("1回目の答え。");
  // 頼んだ文は上に来て、答えはその下に伸びる
  const top = (): Promise<number> =>
    said.last().evaluate((el) => {
      const box = el.closest(".nt-scroll")!.getBoundingClientRect();
      return el.getBoundingClientRect().top - box.top;
    });
  await expect.poll(top).toBeLessThan(40);
  await page.keyboard.type("書きかけ");
  await finish(page, dataDir, { n: 2 });
  await expect(view.locator(".itm-q")).toHaveText(["1回目の答え。", "2回目の答え。"]);
  await expect.poll(top).toBeLessThan(40);
  await expect(page.locator("[data-ntin]")).toHaveValue("書きかけ");
  await expect(page.locator("[data-ntin]")).toBeFocused();
  await shot(page, "second");

  await page.locator("#navBack").click();
  await expect(page.locator('.ibx-tab[data-tab="decide"]')).toHaveAttribute("aria-selected", "true");
  await row(page, ID).click();
  await expect(page.locator("#item .itm-q")).toHaveText("2回目の答え。");
  await expect(page.locator("#item .itm-asked .pst-bub")).toHaveText("ほかの画面も同じように");
  expect(problems).toEqual([]);
});

test("成果物の付いた答えは、見ていても案件の画面に替わる", async ({ page, dataDir }) => {
  await openWorking(page, dataDir);
  const table = JSON.stringify({ kind: "table", note: "", rows: [["a", "b"]], total: null });
  await finish(page, dataDir, {
    extra: `INSERT INTO artifacts(id,item_id,message_id,kind,name,data,trust) VALUES ('art_fin','${ID}','fin1','table','表',${text(table)},'local_workspace');`
  });
  await expect(page.locator("#item .itm-q")).toHaveText("1回目の答え。");
  await expect(page.locator("#newThreadView")).toBeHidden();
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
  await finish(page, dataDir, { choose: true });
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
  await finish(page, dataDir, { choose: true });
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
  await finish(page, dataDir, { choose: true });
  const there = page.locator("#item [data-askin]");
  await expect(there).toBeFocused();
  await expect(there).not.toHaveValue("");
  await expect(page.locator("#item [data-ak-mic].is-rec")).toHaveCount(0);
});

test("相談の × は、進行中でも、判断待ちでも、完了でも閉じる", async ({ page, dataDir, problems }) => {
  await openWorking(page, dataDir);
  const side = page.locator(".nt-side"),
    shut = async (): Promise<void> => {
      await page.locator("#newThreadView [data-ntask]").click();
      await expect(side.locator("[data-askin]")).toBeFocused();
      await side.locator("[data-closeask]").click();
      await expect(side).toHaveCount(0);
      await expect(page.locator("#newThreadView [data-ntask]")).not.toHaveClass(/is-on/);
    };
  await shut();
  // × のあとのキーは、隠れた欄に入らず、画面の操作になる
  await page.keyboard.press("a");
  await expect(side.locator("[data-askin]")).toHaveValue("");
  await side.locator("[data-closeask]").click();
  await finish(page, dataDir);
  await expect(page.locator("#newThreadView .itm-q")).toHaveText("1回目の答え。");
  await shut();
  await call(page, "mark_done", { item_id: ID });
  await expect(page.locator("#newThreadView .nt-tag.is-done")).toBeVisible();
  await shut();
  // 案件の画面で、メニューを開いたまま閉じても、次に開いたときは残っていない
  await page.locator('[data-nav="inbox"]').first().click();
  await page.locator('.ibx-tab[data-tab="decide"]').click();
  await row(page, "itm_D06").click();
  await page.keyboard.press("a");
  const inItem = page.locator("#item .itm-ask");
  await inItem.locator("[data-ak-model]").click();
  await expect(inItem.locator(".ak-pop")).toBeVisible();
  await inItem.locator("[data-closeask]").click();
  await expect(inItem).toBeHidden();
  await page.keyboard.press("a");
  await expect(inItem).toBeVisible();
  await expect(inItem.locator(".ak-pop")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("会話の要約は、最中は「いま」に、あとは頼んだ文と答えのあいだに1行。自分の印は出さない", async ({
  app,
  page,
  dataDir,
  problems
}) => {
  await openWorking(page, dataDir);
  const view = page.locator("#newThreadView"),
    note = (n: number, failed = 0): string =>
      `INSERT INTO messages(id,item_id,seq,author_kind,engine,kind,body,work,comments,attachments,trust,failed,at)
        VALUES ('cmp${n}','${ID}',${80 + n},'agent','claude_code','work_log','Compacted','{"kind":"compacted","count":null}','[]','[]','local_workspace',${failed},${Date.now()});`;
  // 前に、答えのないまま頼み直している。前のやり取りは自分の文だけなので、印のない、文字だけのボタン
  edit(
    dataDir,
    `DELETE FROM messages WHERE item_id='${ID}' AND author_kind='agent';
     INSERT INTO messages(id,item_id,seq,author_kind,kind,body,comments,attachments,trust,failed,at)
      VALUES ('again','${ID}',70,'user','message','もう一度お願い','[]','[]','user',0,${Date.now()});
     UPDATE runs SET doing='{"kind":"compacting","text":null}' WHERE item_id='${ID}';`
  );
  // 開いているあいだは、見えていた入力をたたまない。開き直すと、最後の入力からになる
  await page.locator("#navBack").click();
  await row(page, ID).click();
  await app.evaluate(({ BrowserWindow }, id) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!;
    webContents.send("octree:event", { type: "item.detail_changed", item_id: id });
    webContents.send("octree:event", {
      type: "run.doing",
      item_id: id,
      doing: { kind: "compacting", text: null }
    });
  }, ID);
  await expect(view.locator(".nt-think .t-think-text:not(.is-exit)")).toHaveText("要約中");
  await expect(view.locator(".pst-btn")).toHaveText("前のやり取り");
  await expect(view.locator(".pst-who")).toHaveCount(0);
  await shot(page, "compacting");

  // 1回の作業で2度要約しても、1行だけ
  edit(dataDir, note(1) + note(2));
  await finish(page, dataDir);
  await expect(view.locator(".itm-q")).toHaveText("1回目の答え。");
  const line = view.locator(".pst-sep.is-compacted");
  await expect(line).toHaveText("要約済み");
  const order = await view
    .locator(".pst-ex")
    .last()
    .evaluate((el) => [...el.children].map((c) => c.classList[0]));
  expect(order.slice(0, 3)).toEqual(["pst-me", "pst-sep", "nt-who"]);
  await shot(page, "compacted");

  // 案件の画面でも同じところに出る。過去を開いても1行のまま
  edit(dataDir, `UPDATE messages SET failed=1 WHERE id='cmp2'`);
  await page.locator("#navBack").click();
  await row(page, ID).click();
  const inItem = page.locator("#item .pst-sep.is-compacted");
  await expect(inItem).toHaveText("要約できませんでした");
  await expect(page.locator("#item .itm-asked > :last-child")).toHaveClass(/is-compacted/);
  await shot(page, "compacted-item");
  await expect(page.locator("#item .pst-btn")).toHaveText("前のやり取り");
  await expect(page.locator("#item .pst-who")).toHaveCount(0);
  await page.locator("#item [data-pst-open]").click();
  await expect(page.locator("#item .pst-bub")).toHaveText([SAID, "もう一度お願い"]);
  await expect(inItem).toHaveCount(1);
  await shot(page, "compacted-past");
  expect(problems).toEqual([]);
});

// 作業が変えたもの。n で、あとから増やせる
const change = (n: number): string => {
  const hunk = (at: number, line: string): object => ({
    old_start: at,
    new_start: at,
    context: "",
    lines: [
      { sign: " ", text: "const a = 1;" },
      { sign: "+", text: line }
    ]
  });
  const file = { path: "src/色.ts", added: n, removed: 0, more: 0 };
  const files = [{ ...file, hunks: [hunk(3, 'const text = "#fff";'), hunk(40, "// 下の変更")] }];
  return JSON.stringify({ kind: "code_change", files, added: n, removed: 0, pull_request: null });
};
test("作業中でも、題の下の +n −n から差分を横に開ける。相談とは入れ替わり、終わっても開いたまま", async ({
  app,
  page,
  dataDir,
  problems
}) => {
  // 本物のエンジンと同じ知らせ。中身を読み直させる
  const changed = (): Promise<void> =>
    app.evaluate(
      ({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0]!.webContents.send("octree:event", event),
      { type: "item.detail_changed", item_id: ID }
    );
  await openWorking(page, dataDir);
  const view = page.locator("#newThreadView"),
    count = view.locator("[data-ntchg]"),
    pane = page.locator(".nt-side .itm-pane");
  await expect(count).toHaveCount(0);
  edit(
    dataDir,
    // あとに並ぶのは、前に送ったコメントのために残した古い版
    `INSERT INTO artifacts(id,item_id,message_id,kind,name,data,trust)
      SELECT id||'_code_change','${ID}',NULL,'code_change','',${text(change(2))},'local_workspace' FROM runs WHERE item_id='${ID}';
     INSERT INTO artifacts(id,item_id,message_id,kind,name,data,trust) VALUES ('art_old','${ID}',NULL,'code_change','',${text(change(1))},'local_workspace');`
  );
  await changed();
  await expect(count).toHaveText("+2−0");
  await count.click();
  // 1つのファイルの、離れた変更がどちらも出る
  await expect(pane.locator(".dif-ln.a")).toHaveCount(2);
  await expect(pane.locator(".dif-ln.a").last()).toContainText("下の変更");
  await expect(count).toHaveCount(0);
  await shot(page, "beside");
  // 作業が進むと、開いたまま新しくなる
  edit(dataDir, `UPDATE artifacts SET data=${text(change(5))} WHERE id LIKE '%_code_change'`);
  await changed();
  await expect(pane.locator(".dif-fh .add")).toHaveText("+5");

  // この Mac に入っているアプリから選ぶと、次からそれで開く
  const open = pane.locator("[data-openin]");
  await expect(open).toHaveText("Cursor で開く");
  await pane.locator("[data-openmenu]").click();
  await shot(page, "apps");
  await page.keyboard.press("Escape");
  await expect(pane.locator(".ak-menu")).toHaveCount(0);
  await pane.locator("[data-openmenu]").click();
  await pane.locator('[data-openwith="vscode"]').click();
  await expect(open).toHaveText("VS Code で開く");
  await expect(pane.locator(".ak-menu")).toHaveCount(0);

  // 相談を開くと入れ替わる
  await page.keyboard.press("a");
  await expect(page.locator(".nt-side [data-askin]")).toBeVisible();
  await expect(pane).toHaveCount(0);
  // どちらに替えても、スレッドの上には重ならない
  const beside = async (): Promise<void> => {
    const [left, right] = await Promise.all([view.boundingBox(), page.locator(".nt-side").boundingBox()]);
    expect(Math.round(left!.x + left!.width)).toBeLessThanOrEqual(Math.round(right!.x) + 1);
  };
  await beside();
  // 開いていたメニューは、差分の裏に残さない
  await view.locator('[data-ntmenu="pri"]').click();
  await expect(view.locator(".ak-menu")).toBeVisible();
  await count.click();
  await expect(view.locator(".ak-menu")).toHaveCount(0);
  await expect(page.locator(".nt-side [data-askin]")).toHaveCount(0);
  await beside();
  // Esc は、全画面 → 差分 の順に閉じ、スレッドは残る
  await pane.locator("[data-togglefull]").click();
  await expect(page.locator(".nt-side.is-full")).toBeVisible();
  // 覆われて見えないスレッドは、キーで動かない
  for (const key of ["e", "s", "r"]) await page.keyboard.press(key);
  expect((await get(page, ID)).item).toMatchObject({ state: "in_progress" });
  await expect(page.locator("[data-ntin]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".nt-side.is-full")).toHaveCount(0);
  await expect(pane).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pane).toHaveCount(0);
  await expect(count).toBeVisible();

  // 決めることが届いたら案件の画面に替わり、差分は開いたまま
  await count.click();
  await finish(page, dataDir, {
    choose: true,
    extra: "UPDATE artifacts SET message_id='fin1' WHERE id LIKE '%_code_change';"
  });
  await expect(page.locator("#item .itm-pane .dif-ln.a")).toHaveCount(2);
  await expect(page.locator("#item .itm-pane [data-openin]")).toHaveText("VS Code で開く");
  await expect(page.locator("#item [data-chg]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("#item [data-chg]")).toHaveText("+5−0");
  expect(problems).toEqual([]);
});

test("差分が付いていても、ふつうの答えなら画面は替えない", async ({ page, dataDir, problems }) => {
  await openWorking(page, dataDir);
  await finish(page, dataDir, {
    extra: `INSERT INTO artifacts(id,item_id,message_id,kind,name,data,trust) VALUES ('art_chg','${ID}','fin1','code_change','',${text(change(2))},'local_workspace');`
  });
  const view = page.locator("#newThreadView");
  await expect(view.locator(".itm-q")).toHaveText("1回目の答え。");
  await expect(page.locator("#item")).toBeHidden();
  await view.locator("[data-ntchg]").click();
  await expect(page.locator(".nt-side .dif-ln.a")).toHaveCount(2);
  expect(problems).toEqual([]);
});

test("答えに出てきたファイルを横で読み、判断待ちになっても続けて読める", async ({
  app,
  page,
  dataDir,
  problems
}) => {
  await openWorking(page, dataDir);
  const view = page.locator("#newThreadView"),
    pane = page.locator(".nt-side .itm-pane"),
    title = pane.locator(".pane-title");
  const said =
    "`src/sync/queue.ts:15` を直し、決まりは `docs/sync.md` に書きました。`src/none.ts` は消しました。";
  edit(
    dataDir,
    `INSERT INTO messages(id,item_id,seq,author_kind,engine,kind,body,comments,attachments,trust,failed,at)
      VALUES ('said','${ID}',80,'agent','claude_code','report',${text(said)},'[]','[]','local_workspace',0,${Date.now()});
     INSERT INTO artifacts(id,item_id,message_id,kind,name,data,trust)
      SELECT id||'_code_change','${ID}',NULL,'code_change','',${text(change(2).replace("src/色.ts", "src/sync/queue.ts"))},'local_workspace' FROM runs WHERE item_id='${ID}';`
  );
  await app.evaluate(
    ({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0]!.webContents.send("octree:event", event),
    { type: "item.detail_changed", item_id: ID }
  );
  // 押せるのは、本当にあるものだけ
  const names = view.locator(".nt-now .md-file");
  await expect(names).toHaveText(["src/sync/queue.ts:15", "docs/sync.md"]);
  await names.first().click();
  await expect(title).toHaveText("src/sync/queue.ts");
  await expect(pane.locator(".dif-ln.is-at .no")).toHaveText("15");
  await shot(page, "file");
  await names.last().press("Enter");
  await expect(pane.locator(".fil-doc h3")).toHaveText("メモの同期");

  // 右上の ⋯ からも、フォルダを開くアプリを選べる
  await page.locator("#threadMore").click();
  await page.locator("#chromeInbox .opn-pick").click();
  await shot(page, "more-apps");
  await page.locator('#chromeInbox [data-openwith="vscode"]').click();
  await expect(page.locator("#chromeInbox .ak-menu")).toHaveCount(0);
  await page.locator("#threadMore").click();
  await expect(page.locator("#chromeInbox [data-openin]")).toHaveText("VS Code で開く");
  await page.keyboard.press("Escape");
  await expect(title).toBeVisible();

  // 差分のファイル名からは全体を開き、差分に戻れる
  await view.locator("[data-ntchg]").click();
  await pane.locator(".dif-fh .nm button").click();
  await expect(title).toHaveText("src/sync/queue.ts");
  await page.keyboard.press("Escape");
  await expect(pane.locator(".dif-ln.a")).toHaveCount(2);
  await pane.locator(".dif-fh .nm button").click();

  // 決めることが届いても、読んでいたファイルは開いたまま。Esc は差分へ戻り、次で閉じる
  await finish(page, dataDir, {
    choose: true,
    extra: "UPDATE artifacts SET message_id='fin1' WHERE id LIKE '%_code_change';"
  });
  const kept = page.locator("#item .itm-pane");
  await expect(kept.locator(".pane-title")).toHaveText("src/sync/queue.ts");
  await page.keyboard.press("Escape");
  await expect(kept.locator(".dif-ln.a")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page.locator("#item [data-chg]")).toBeVisible();
  // ⋯ は、案件の画面でも同じ並び
  await page.locator("#itemMore").click();
  await expect(page.locator(".itm-mm [data-openin]")).toHaveText("VS Code で開く");
  expect(problems).toEqual([]);
});

test("手分けは動いているあいだ1行で出て、押すと内訳が開く。終わると記録に残り、結果を読める", async ({
  app,
  page,
  dataDir,
  problems
}) => {
  const id = "itm_P02";
  await enterInbox(page);
  // 見本の「いまの一言」が割り込まないように
  edit(
    dataDir,
    `UPDATE demo_messages SET due_at=9999999999999 WHERE run_id IN (SELECT id FROM runs WHERE item_id='${id}');`
  );
  const agents = async (sql: string): Promise<void> => {
    edit(dataDir, `UPDATE messages SET work=json_set(work,${sql}) WHERE id='msg_P02_agents'`);
    await app.evaluate(
      ({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0]!.webContents.send("octree:event", event),
      { type: "item.detail_changed", item_id: id }
    );
  };
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, id).click();
  const view = page.locator("#newThreadView"),
    line = view.locator(".nt-ag > summary"),
    rows = view.locator(".nt-agl > div");
  await expect(line.locator(".t-think-text")).toHaveText("エージェント 2つが作業中");
  // 「いま何をしているか」とは並べない。まだ記録にも入れない
  await expect(view.locator(".nt-think")).toHaveCount(0);
  await expect(view.locator(".nt-steps .ln")).not.toContainText("エージェント");
  await expect(rows.first()).toBeHidden();
  await line.click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("横向きの配置");
  await expect(rows.first().locator(".do")).toHaveText("ListView.swift を直しています");
  await shot(page, "agents");

  // 1つ終わっても、開いたまま
  const end = (i: number, state = "done"): string =>
    `'$.agents[${i}].state','${state}','$.agents[${i}].doing',NULL,'$.agents[${i}].result','**直しました。**','$.agents[${i}].ended_at',json_extract(work,'$.agents[${i}].started_at')+40000`;
  await agents(end(0));
  await expect(line.locator(".t-think-text")).toHaveText("エージェント 1つが作業中");
  await expect(rows.first().locator(".do")).toHaveText("完了");
  await expect(rows.first().locator(".t")).toHaveText("40秒");

  // 全部終わると、いつもの行に戻り、記録から結果を読める
  await agents(end(1, "failed"));
  await expect(line).toHaveCount(0);
  await expect(view.locator(".nt-think")).toBeVisible();
  const steps = view.locator(".nt-steps").filter({ hasText: "エージェント 2つ" });
  await steps.locator(":scope > summary").click();
  await steps.locator(".is-ag summary").first().click();
  await expect(steps.locator(".nt-agr b").first()).toHaveText("直しました。");
  await expect(steps.locator(".is-ag").last().locator(".res")).toHaveText("失敗");
  await shot(page, "record");
  expect(problems).toEqual([]);
});
