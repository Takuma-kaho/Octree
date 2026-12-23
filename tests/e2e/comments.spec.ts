import type { Locator, Page } from "@playwright/test";
import { call, edit, enterInbox, expect, get, launch, row, shape, stateOf, test } from "./app";

const ID = "itm_D01";
const line = (page: Page, side: "old" | "new", n: number): Locator =>
  page.locator(`.dif-ln[data-line="art_D01_1:${side}:${n}:src/sync/queue.ts"]`);
const field = (page: Page): Locator => page.locator("[data-difin]");
const mine = (page: Page): Locator => page.locator(".dif-cmt.is-mine");
const chips = (page: Page): Locator => page.locator(".itm-replywrap [data-ak-line]");
const reply = (page: Page): Locator => page.locator("[data-replyin]");
const openDiff = async (page: Page): Promise<void> => {
  await row(page, ID).click();
  await page.locator('#item .itm-doc [data-pane="0"]').click();
};
const write = async (page: Page, at: Locator, text: string): Promise<void> => {
  await at.hover();
  await at.locator("[data-difcm]").click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(text);
};
// 消した行と足した行に1つずつ書いて、追加する
const writeTwo = async (page: Page): Promise<void> => {
  await write(page, line(page, "old", 13), "これは残して");
  await page.keyboard.press("Enter");
  await write(page, line(page, "new", 15), "このコメントは消して");
  await page.locator("[data-difok]").click();
};
const comments = async (page: Page, id = ID): Promise<object[]> =>
  (await get(page, id)).messages.at(-1)?.comments ?? [];
const SENT = [
  { artifact_id: "art_D01_1", path: "src/sync/queue.ts", side: "old", line: 13, body: "これは残して" },
  { artifact_id: "art_D01_1", path: "src/sync/queue.ts", side: "new", line: 15, body: "このコメントは消して" }
];

test("コメントは入力欄にたまり、文がなくても、まとめて1回で送れる。取り消すと書きかけに戻る", async ({
  app,
  page,
  problems
}) => {
  await enterInbox(page);
  await shape(app, {});
  await openDiff(page);
  await writeTwo(page);
  await expect(chips(page)).toHaveText(["queue.ts:13", "queue.ts:15"]);
  // 消した行のコメントは消した行の下、足した行のコメントは足した行の下
  await expect(line(page, "old", 13).locator("+ .dif-cmt")).toContainText("これは残して");
  await expect(line(page, "new", 15).locator("+ .dif-cmt")).toContainText("このコメントは消して");
  expect(await comments(page)).toEqual([]);
  // 追加したあとは返信の欄にいる。そのまま送る
  await expect(reply(page)).toBeFocused();
  await page.waitForTimeout(200);
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-toast [data-undo]").first()).toBeVisible();
  expect(await stateOf(page, ID)).toBe("in_progress");
  expect(await comments(page)).toEqual(SENT);
  // 取り消すと、元の案件に、欄を開いて戻る
  await page.locator(".itm-toast [data-undo]").last().click();
  await expect(chips(page)).toHaveCount(2);
  expect(await stateOf(page, ID)).toBe("needs_decision");
  await page.locator('#item .itm-doc [data-pane="0"]').click();
  await expect(mine(page)).toHaveCount(2);
  // 文も付けて送り直すと、1通に入り、スレッドに場所と一緒に並ぶ
  await reply(page).fill("ほかは OK");
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-toast [data-undo]").first()).toBeVisible();
  const { messages } = await get(page, ID);
  expect(messages.at(-1)).toMatchObject({ body: "ほかは OK", comments: SENT });
  expect(messages.filter((m) => m.comments.length)).toHaveLength(1);
  await page.locator("#navBack").click();
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, ID).click();
  await expect(page.locator(".nt-you .ak-cmts li")).toHaveText([
    "queue.ts:13これは残して",
    "queue.ts:15このコメントは消して"
  ]);
  expect(problems).toEqual([]);
});

test("コメントは書き直す・消す・外すができ、チップを押すとその行を見せる。開き直しても残る", async ({
  page,
  app,
  dataDir
}) => {
  await enterInbox(page);
  await openDiff(page);
  await writeTwo(page);
  // コメントを押すか、もう一度 ＋ で書き直す。1行に1つ
  await mine(page).first().locator(".tx").click();
  await expect(field(page)).toHaveValue("これは残して");
  await field(page).fill("これは残して。理由も書いて");
  await page.keyboard.press("Enter");
  await expect(mine(page)).toHaveCount(2);
  await write(page, line(page, "old", 13), "ください");
  await page.keyboard.press("Escape");
  await expect(mine(page).first()).toContainText("これは残して。理由も書いて");
  // たたんだファイルでも、チップを押すと開いて光る
  await page.locator(".dif-fh").first().click();
  await expect(mine(page)).toHaveCount(0);
  await chips(page).last().click();
  await expect(line(page, "new", 15)).toHaveClass(/is-flash/);
  // 送れなければ残り、閉じて開き直しても残っている
  await shape(app, { reply: { fail: 1 } });
  await page.locator(".itm-replywrap [data-ak-send]").click();
  await expect(page.locator(".itm-toast, .toast-layer").first()).toBeVisible();
  await expect(chips(page)).toHaveCount(2);
  await page.waitForTimeout(400);
  await app.close();
  const again = await launch(dataDir);
  const next = await again.firstWindow();
  await row(next, ID).waitFor();
  await openDiff(next);
  await expect(mine(next)).toHaveText(["これは残して。理由も書いて", "このコメントは消して"]);
  // 消すボタンでも、チップの × でも外れる
  await next.keyboard.press("r");
  await mine(next).first().locator("[data-difrm]").click();
  await expect(chips(next)).toHaveText(["queue.ts:15"]);
  await chips(next).locator("[data-ak-unref]").click();
  await expect(mine(next)).toHaveCount(0);
  await expect(next.locator(".itm-replywrap [data-ak-send]")).toBeDisabled();
  await again.close();
});

test("書いている途中の欄は、できごとで消えず、画面のキーも効かない", async ({ page }) => {
  await enterInbox(page);
  await openDiff(page);
  // 画面のキーになっている文字を書く
  await write(page, line(page, "new", 15), "exjkran1");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("2");
  await call(page, "set_priority", { item_id: ID, priority: "low" });
  await expect(page.locator("#item .itm-pri")).toContainText("低");
  await expect(field(page)).toHaveValue("exjkran1\n2");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("3");
  // 押せないボタンや余白を押しても、カーソルは欄に残る
  await page.locator(".dif-cm .acts").click({ position: { x: 4, y: 4 } });
  await page.keyboard.type("4");
  await expect(field(page)).toHaveValue("exjkran1\n234");
  expect(await stateOf(page, ID)).toBe("needs_decision");
  // ほかの案件へ移って戻っても、書いた文は残る
  await page.locator("#itemNext").click();
  await page.locator("#itemPrev").click();
  await page.locator('#item .itm-doc [data-pane="0"]').click();
  await expect(field(page)).toHaveValue("exjkran1\n234");
  await page.locator("[data-difno]").click();
  await expect(field(page)).toHaveCount(0);
});

test("送っているあいだに書き直した文は残り、コメントがたまっているときの ↵ は選択肢を決めない", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await openDiff(page);
  await writeTwo(page);
  // 差分を押して、カーソルが欄から外れたとき
  await page.locator(".pane-title").click();
  await page.waitForTimeout(200);
  await page.keyboard.press("Enter");
  await expect(reply(page)).toBeFocused();
  expect(await stateOf(page, ID)).toBe("needs_decision");
  await shape(app, { reply: { wait: 1500 } });
  await page.locator(".itm-replywrap [data-ak-send]").click();
  await mine(page).last().locator(".tx").click();
  await field(page).fill("やっぱり残して");
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-toast [data-undo]").first()).toBeVisible();
  expect(await comments(page)).toEqual(SENT);
  // 裏はもう受けていたので、書き直した文は送らずに欄に残す
  await expect(field(page)).toHaveValue("やっぱり残して");
  // もう送れないので、＋ は出さない
  await expect(page.locator(".dif-add")).toHaveCount(0);
  await expect(page.locator(".dif-cmt:not(.is-mine)")).toHaveCount(2);
  // 取り消すと、送ったコメントが戻り、書き直していた文も続きから
  await page.locator(".itm-toast [data-undo]").last().click();
  await expect(chips(page)).toHaveCount(2);
  await page.locator('#item .itm-doc [data-pane="0"]').click();
  await expect(field(page)).toHaveValue("やっぱり残して");
});

test("人からの案件の差分には、＋ を出さない", async ({ page, dataDir }) => {
  await enterInbox(page);
  // 差分の付いた人からの案件は見本にないので、差分を移して作る
  edit(
    dataDir,
    "UPDATE artifacts SET item_id='itm_D04',message_id=(SELECT id FROM messages WHERE item_id='itm_D04' ORDER BY seq LIMIT 1) WHERE id='art_D01_1'"
  );
  await row(page, "itm_D04").click();
  // 行を押したのと同じ場所は、少しのあいだ受けない（shell/press）ので、カードの左上を押す
  await page.locator('#item .itm-doc [data-pane="0"]').click({ position: { x: 16, y: 12 } });
  await expect(page.locator(".dif-ln").first()).toBeVisible();
  await expect(page.locator(".dif-add")).toHaveCount(0);
});

test("続けて押した ↵ で、返信も承認もしない。外した・消した・見えていないコメントは送らない", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await openDiff(page);
  // ボタンにフォーカスを移して、↵ を続けて押す
  for (const button of ["[data-difno]", "[data-difok]"]) {
    await write(page, line(page, "new", 15), "ここを直して");
    await page.locator(button).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    expect(await stateOf(page, ID)).toBe("needs_decision");
    await expect(field(page)).toHaveCount(0);
  }
  await write(page, line(page, "new", 16), "ここも直して");
  await page.keyboard.press("Enter");
  // 書き直している途中で外したら、書いていた分も送らない
  await mine(page).first().locator(".tx").click();
  await field(page).fill("書き直し");
  await chips(page).first().locator("[data-ak-unref]").click();
  await expect(field(page)).toHaveCount(0);
  // 全部消した欄が開いていれば、そのコメントは送らない
  await mine(page).first().locator(".tx").click();
  await field(page).fill("");
  await reply(page).fill("文だけ");
  await page.locator(".itm-replywrap [data-ak-send]").click();
  await expect(page.locator(".itm-toast [data-undo]").first()).toBeVisible();
  expect((await get(page, ID)).messages.at(-1)).toMatchObject({ body: "文だけ", comments: [] });
  await page.locator(".itm-toast [data-undo]").last().click();
  await expect(reply(page)).toHaveValue("文だけ");

  // 狭い窓では、相談と差分はタブで入れ替わる。隠れた欄に書いたものは送らず、欄に残す
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1100, 800));
  await page.locator("#item .itm-title").click();
  await page.keyboard.press("a");
  await page.locator('#item .itm-doc [data-pane="0"]').click();
  await write(page, line(page, "new", 15), "まだ途中");
  await page.locator('.pane-tabs:visible [data-tab="ask"]').click();
  await expect(field(page)).toBeHidden();
  await reply(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-toast [data-undo]").first()).toBeVisible();
  expect((await get(page, ID)).messages.at(-1)).toMatchObject({ body: "文だけ", comments: [] });
});

test("返信とコメントの書きかけは、非表示にして開き直しても残り、戻すと続きから書ける", async ({
  app,
  page,
  dataDir
}) => {
  await enterInbox(page);
  await openDiff(page);
  await writeTwo(page);
  await reply(page).fill("途中の返信");
  await call(page, "hide", { item_id: ID, reason: null });
  await page.waitForTimeout(400);
  await app.close();
  const again = await launch(dataDir);
  const next = await again.firstWindow();
  await next.locator(".ibx-row").first().waitFor();
  await next.waitForTimeout(500);
  await call(next, "unhide", { item_id: ID });
  await openDiff(next);
  await expect(mine(next)).toHaveCount(2);
  await next.keyboard.press("r");
  await expect(reply(next)).toHaveValue("途中の返信");
  await again.close();
});

test("開いている欄が2つとも空なら、2つとも送らない。開き直してすぐ隠しても、書きかけは残る", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await openDiff(page);
  await writeTwo(page);
  for (const i of [1, 0]) {
    await mine(page).nth(i).locator(".tx").click();
    await page.keyboard.type("。");
  }
  await expect(field(page)).toHaveCount(2);
  await field(page).first().fill("");
  await field(page).last().fill("");
  await reply(page).fill("文だけ");
  await page.locator(".itm-replywrap [data-ak-send]").click();
  await expect(page.locator(".itm-toast [data-undo]").first()).toBeVisible();
  expect((await get(page, ID)).messages.at(-1)).toMatchObject({ body: "文だけ", comments: [] });
  await page.locator(".itm-toast [data-undo]").last().click();

  // 開き直した直後の、非表示の一覧が届く前に書いて隠す
  await shape(app, { list_hidden: { waits: [1200] } });
  await page.reload();
  await row(page, "itm_D11").click();
  await page.keyboard.press("r");
  await reply(page).fill("すぐ書いた");
  await call(page, "hide", { item_id: "itm_D11", reason: null });
  await page.waitForTimeout(1500);
  await call(page, "unhide", { item_id: "itm_D11" });
  await page.reload();
  await row(page, "itm_D11").click();
  await page.keyboard.press("r");
  await expect(reply(page)).toHaveValue("すぐ書いた");
});
