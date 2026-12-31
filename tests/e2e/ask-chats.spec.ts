import type { Page } from "@playwright/test";
import { called, edit, enterInbox, expect, get, row, shape, test } from "./app";

// 相談のチャット：履歴、まるごと付ける、会話の要約
const FORM = "itm_D11"; // エージェントの提案
const MAIL = "itm_D04"; // 人からのメール
const WORK = "itm_P01"; // 進行中のスレッド
const Q1 = "電話番号はなぜ要る？",
  Q2 = "途中でやめる人は増える？";
const field = (page: Page) => page.locator("[data-askin]:visible");
const said = (page: Page) => page.locator(".itm-ask .ak-bub:visible");
const chats = async (page: Page, id: string) => (await get(page, id)).ask.chats.map((c) => c.title);
const shot = async (page: Page, name: string): Promise<void> => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
};
async function ask(page: Page, question: string): Promise<void> {
  await field(page).fill(question);
  await page.keyboard.press("Enter");
  await expect(said(page).last()).toHaveText(question);
  await expect(page.locator(".itm-ask .is-last .ak-acts:visible")).toBeVisible({ timeout: 10_000 });
}

test("新しい相談にしても前のチャットは残り、履歴から戻って続けられる。書きかけの文は消えない", async ({
  page,
  problems
}) => {
  await enterInbox(page);
  await row(page, FORM).click();
  await page.keyboard.press("a");
  const past = page.locator("[data-ak-past]"),
    fresh = page.locator("[data-ak-new]");
  await expect(page.locator(".itm-ask")).toHaveAttribute("aria-label", "相談");
  await expect(past).toHaveCount(0);
  await expect(page.locator("[data-ak-give]")).toHaveCount(0);
  await ask(page, Q1);
  await expect(past).toHaveCount(0);
  // 名前は、ボタンの下に1語で出る
  await fresh.hover();
  const tip = page.locator(".itm-tipf");
  await expect(tip).toHaveText("新しい");
  const [name, button] = await Promise.all([tip.boundingBox(), fresh.boundingBox()]);
  expect(name!.y).toBeGreaterThan(button!.y + button!.height);

  await field(page).fill("書きかけ");
  await fresh.click();
  await expect(said(page)).toHaveCount(0);
  await expect(field(page)).toHaveValue("書きかけ");
  await shot(page, "empty");
  await ask(page, Q2);
  expect(await chats(page, FORM)).toEqual([Q2, Q1]);

  await past.click();
  const rows = page.locator(".ak-past .ak-mi");
  await expect(rows.locator(".tx")).toHaveText([Q2, Q1]);
  await expect(rows.first()).toHaveAttribute("aria-checked", "true");
  await shot(page, "history");
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(0);
  await past.click();
  await rows.nth(1).click();
  await expect(said(page)).toHaveText([Q1]);
  await ask(page, "つづき");
  await expect(said(page)).toHaveText([Q1, "つづき"]);
  await shot(page, "back");
  // 続けたチャットが、いちばん新しくなる。ほかの案件には出ない
  expect(await chats(page, FORM)).toEqual([Q1, Q2]);
  await page.locator("[data-closeask]").click();
  expect(await chats(page, MAIL)).toEqual([]);
  expect(problems).toEqual([]);
});

test("チャットをまるごと返信に付けて、エージェントに送れる。人への返信には出さない", async ({
  app,
  page,
  problems
}) => {
  await enterInbox(page);
  await row(page, MAIL).click();
  await page.keyboard.press("a");
  await ask(page, "何枚まで？");
  await expect(page.locator("[data-ak-give]")).toHaveCount(0);
  await page.locator("[data-closeask]").click();
  await page.locator("#navBack").click();

  await row(page, FORM).click();
  await page.keyboard.press("a");
  await ask(page, Q1);
  await page.locator("[data-ak-give]:visible").click();
  await expect(page.locator(".itm-ask")).toBeHidden();
  const chip = page.locator(".itm-replywrap .is-chat");
  await expect(chip).toHaveText(Q1);
  await expect(page.locator("[data-replyin]")).toBeFocused();
  await shot(page, "chip");
  await shape(app, {});
  await page.keyboard.type("この理由を文面にも入れて");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await get(page, FORM)).item.state).toBe("in_progress");
  expect(await called(app, "reply")).toBe(1);
  expect(
    (await get(page, FORM)).messages.findLast((m) => m.author_kind === "user")?.attachments
  ).toMatchObject([{ kind: "chat", name: Q1 }]);

  // 進行中のスレッドでも同じ。外したチップは送らない
  await page.keyboard.press("Escape");
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, WORK).click();
  await page.keyboard.press("a");
  await ask(page, "どこまで進んだ？");
  await page.locator("[data-ak-give]:visible").click();
  const dock = page.locator("#newThreadView .nt-dock");
  await expect(dock.locator(".is-chat")).toHaveText("どこまで進んだ？");
  await dock.locator(".is-chat .x").click();
  await expect(dock.locator(".is-chat")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("a");
  await page.locator("[data-ak-give]:visible").click();
  await page.locator("[data-ntin]").press("Enter");
  const bubble = page.locator("#newThreadView .pst-bub").last();
  await expect(bubble.locator(".is-chat")).toHaveText("どこまで進んだ？");
  await shot(page, "sent");
  expect(problems).toEqual([]);
});

test("ピンは立てたチャットのもの。ほかのチャットに替えても、返信とそのチャットの欄から外れない", async ({
  app,
  page,
  problems
}) => {
  await enterInbox(page);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1500, 900));
  await row(page, FORM).click();
  await page.locator("#item .itm-doc [data-pane='0']").click();
  await page.locator('.pane-foot [data-comment="1"]').click();
  await page.locator(".pane-canvas").click({ position: { x: 120, y: 160 } });
  const pins = page.locator(".pane-pin"),
    asked = page.locator(".itm-ask .ak-comp .ak-ref"),
    replied = page.locator(".itm-replywrap .ak-ref");
  await expect(pins).toHaveCount(1);
  await expect(asked).toHaveCount(1);
  // 返信にも同じピンを付けてから、相談を別のチャットにする
  await ask(page, Q1);
  await page.locator(".pane-canvas").click({ position: { x: 160, y: 260 } });
  await expect(pins).toHaveCount(2);
  await expect(asked).toHaveCount(1);
  await page.locator(".pane-foot [data-comment='0']").click();
  await page.locator("[data-reply]:visible").first().click();
  await page.locator(".itm-replywrap [data-ak-attach]").click();
  await page.locator(".itm-replywrap .ak-tray [data-ak-addref]").first().click();
  await expect(replied).toHaveCount(1);
  await page.locator("[data-ak-new]").click();
  await expect(pins).toHaveCount(0);
  await expect(asked).toHaveCount(0);
  await expect(replied).toHaveCount(1);
  await ask(page, Q2);
  await page.locator("[data-ak-past]").click();
  await shot(page, "pins");
  await page.locator(".ak-past .ak-mi").nth(1).click();
  await expect(pins).toHaveCount(2);
  await expect(asked).toHaveCount(1);
  expect(problems).toEqual([]);
});

test("狭い窓でタブになっても、履歴はパネルの中に出る。開いたまま付けても、次に開いたときは閉じている", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1000, 700));
  await row(page, FORM).click();
  await page.keyboard.press("a");
  await ask(page, Q1);
  await page.locator("[data-ak-new]").click();
  await ask(page, Q2);
  await page.locator("[data-closeask]").click();
  await page.locator("#item .itm-doc [data-pane='0']").dispatchEvent("click");
  await page.keyboard.press("a");
  const tab = page.locator("[data-tab='ask']:visible");
  if (await tab.count()) await tab.click();
  await page.locator("[data-ak-past]").click();
  await shot(page, "narrow");
  const [menu, panel] = await Promise.all([
    page.locator(".ak-past .ak-menu").boundingBox(),
    page.locator(".itm-ask").boundingBox()
  ]);
  expect(menu!.x).toBeGreaterThanOrEqual(panel!.x);
  expect(menu!.x + menu!.width).toBeLessThanOrEqual(panel!.x + panel!.width);
  await page.locator("[data-ak-give]").click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("a");
  await expect(field(page)).toBeVisible();
  await expect(page.locator(".ak-past .ak-menu")).toHaveCount(0);
});

test("会話の要約は、最中は考え中のところに、あとは問いと答えのあいだに1行", async ({ page, dataDir }) => {
  await enterInbox(page);
  await row(page, FORM).click();
  await page.keyboard.press("a");
  await ask(page, Q1);
  const open = async (set: string): Promise<void> => {
    edit(dataDir, `DELETE FROM demo_answers; UPDATE ask_turns SET ${set}`);
    await page.reload();
    await row(page, FORM).click();
    await page.keyboard.press("a");
    await expect(said(page)).toHaveText([Q1]);
  };
  await open("state='answering',answer='',compaction='running'");
  await expect(page.locator(".itm-ask .ak-think")).toHaveText(/要約中/);
  await shot(page, "running");
  await open("state='done',answer='<p>はい</p>',compaction='done'");
  await expect(page.locator(".itm-ask .is-compacted")).toHaveText("要約済み");
  await expect(page.locator(".itm-ask .ak-think")).toHaveCount(0);
  await shot(page, "done");
});
