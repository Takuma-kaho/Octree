import type { Page } from "@playwright/test";
import {
  arrive,
  call,
  called,
  enterInbox,
  expect,
  get,
  give,
  itemsOf,
  openSettings,
  reads,
  row,
  shape,
  stateOf,
  test
} from "./app";

// 押してから答えが届くまでに、ほかのことをしたとき（画面詳細設計 2-6）。
// 何を送り、何を消すかの細かい決まりは tests/unit/send.test.ts。ここは、窓でしか見えないもの
const MAIL = "itm_D04";
const FORM = "itm_D11";
const title = (page: Page) => page.locator(".itm-title");
const field = (page: Page) => page.locator("[data-ntin]");
const asking = (page: Page) => page.locator("[data-askin]");
const reply = (page: Page) => page.locator("[data-replyin]");
const failure = (page: Page) => page.locator(".itm-toast", { hasText: "うまくいきませんでした" });
const files = async (page: Page, id: string): Promise<string[]> =>
  (await get(page, id)).messages.flatMap((m) => m.attachments.map((a) => a.name));
async function openThread(page: Page, id: string): Promise<void> {
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, id).click();
  await expect(page.locator(".nt-title")).toBeVisible();
  await page.keyboard.press("r");
  await expect(field(page)).toBeFocused();
}

test("いちばん新しい下書きだと確かめられなければ、送らずに知らせて、案件を残す", async ({ app, page }) => {
  await enterInbox(page);
  await row(page, MAIL).click();
  await expect(page.locator("[data-draft]")).toBeVisible();
  // 送る前に取りに行った答えは古く、変わったあとの取り直しは失敗する
  await shape(app, { get_item: { waits: [400], fails: [2, 3] } });
  await page.keyboard.press("Meta+Enter");
  await page.waitForTimeout(200);
  await call(page, "save_draft", { item_id: MAIL, body: "よそで直した文" });
  await expect(failure(page)).toBeVisible();
  expect(await called(app, "decide")).toBe(0);
  expect(await stateOf(page, MAIL)).toBe("needs_decision");
  // 取り直せるようになれば、新しい文を見せる。もう一度押すと送る
  await page.keyboard.press("Meta+Enter");
  await expect(page.locator("[data-draft]")).toHaveText("よそで直した文");
  await page.waitForTimeout(200);
  await page.keyboard.press("Meta+Enter");
  await expect.poll(async () => (await get(page, MAIL)).decision?.reply_text).toBe("よそで直した文");
});

test("押したあとに貼った画像は、次のもの。待つあいだに読めなかったら、何も送らない", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await reads(page, { slow: { "one.png": 350 } });
  await row(page, FORM).click();
  await page.keyboard.press("r");
  await reply(page).fill("このとおりに");
  await give(page, "[data-replyin]", ["one.png"], "paste");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(70);
  await give(page, "[data-replyin]", ["two.png"], "paste");
  await expect.poll(() => files(page, FORM)).toEqual(["one.png"]);
  // 書き足していたので、次の案件へは移らない。取り消すと、2枚目が欄に残っている
  await expect(title(page)).toHaveText("予約フォームの試作品");
  await expect(page.locator(".itm-toast [data-undo]").first()).toBeVisible();
  await expect(page.locator(".itm-replywrap .ak-thumb")).toHaveCount(1);
  await expect(reply(page)).toHaveValue("");
  await page.locator("#navBack").click();
  // 新しいスレッド
  await page.keyboard.press("n");
  await field(page).fill("メモの検索を速くして");
  await give(page, "[data-ntin]", ["one.png"], "paste");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(70);
  await give(page, "[data-ntin]", ["two.png"], "paste");
  await expect(field(page)).toHaveValue("");
  await expect(page.locator("#newThreadView .ak-thumb")).toHaveCount(1);
  await expect(page.locator(".nt-hero")).toBeVisible();
  const { id = "" } = (await itemsOf(page)).find((x) => x.title === "メモの検索を速くする") ?? {};
  expect(await files(page, id)).toEqual(["one.png"]);
  await page.locator("#navBack").click();
  // 下書きを残すのを待つあいだに、読めなかった
  await page.locator('.ibx-tab[data-tab="decide"]').click();
  await row(page, MAIL).click();
  await shape(app, { save_draft: { wait: 500 } });
  await reads(page, { wait: 150, fail: "broken.png" });
  await page.locator("[data-draft]").click();
  await page.keyboard.type("あ");
  await page.locator(".itm-dock [data-reply]").click();
  await reply(page).fill("この画像を見て");
  await give(page, "[data-replyin]", ["broken.png"], "paste");
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-toast")).toContainText("broken.png");
  await page.waitForTimeout(700);
  expect(await called(app, "reply")).toBe(0);
  expect(await stateOf(page, MAIL)).toBe("needs_decision");
  await expect(reply(page)).toHaveValue("この画像を見て");
});

test("答えを待つあいだに開いたメニューとフォーカスは、答えが届いても残る", async ({ app, page }) => {
  await enterInbox(page);
  const pop = page.locator(".ak-pop"),
    tab = page.locator('.ak-pop [data-ak-tab="codex"]');
  await row(page, MAIL).click();
  await page.keyboard.press("a");
  await shape(app, { ask: { wait: 500 }, start_thread: { wait: 500 } });
  await asking(page).fill("何枚まで？");
  await page.keyboard.press("Enter");
  await page.locator(".itm-ask [data-ak-model]").click();
  await tab.focus();
  await expect(asking(page)).toHaveValue("");
  await expect(pop).toBeVisible();
  await expect(tab).toBeFocused();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  expect(await stateOf(page, MAIL)).toBe("needs_decision");
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
  // ほかの案件へ移っていたら、そこで開いたメニューに触らない
  await asking(page).fill("いつまで？");
  await page.keyboard.press("Enter");
  await page.locator("#itemNext").click();
  await expect(asking(page)).toHaveValue("");
  await page.locator(".itm-ask [data-ak-model]").click();
  await page.waitForTimeout(550);
  await expect(pop).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
  await page.locator("#navBack").click();
  // 新しいスレッド。始まったことは知らせで分かる
  await page.keyboard.press("n");
  await field(page).fill("一覧を速くして");
  await page.keyboard.press("Enter");
  await page.locator("#newThreadView [data-ak-model]").click();
  await tab.focus();
  await expect(page.locator(".itm-toast")).toContainText("で始めました");
  await expect(pop).toBeVisible();
  await expect(tab).toBeFocused();
  await expect(field(page)).toHaveValue("");
});

test("変換の途中で答えが届いても、確定した文だけが欄に残り、そのあとも画面は新しくなる", async ({
  app,
  page
}) => {
  const keys = await page.context().newCDPSession(page);
  // 変換中の文を欄に出し、答えが届いてから確定する
  const convert = async (): Promise<void> => {
    await keys.send("Input.imeSetComposition", { text: "かな", selectionStart: 2, selectionEnd: 2 });
    await page.waitForTimeout(400);
    await keys.send("Input.insertText", { text: "仮名" });
  };
  await enterInbox(page);
  await row(page, FORM).click();
  await page.keyboard.press("a");
  await shape(app, { ask: { wait: 200 }, reply_thread: { wait: 200 } });
  await asking(page).fill("ひとつめ");
  await page.keyboard.press("Enter");
  await convert();
  await expect(asking(page)).toHaveValue("仮名");
  await expect(asking(page)).toBeFocused();
  await expect(page.locator(".ak-bub")).toHaveText("ひとつめ");
  // 変換中の欄そのものがなくなっても、描き直しは止まらない
  await keys.send("Input.imeSetComposition", { text: "かな", selectionStart: 2, selectionEnd: 2 });
  await asking(page).evaluate((t) => t.replaceWith(t.cloneNode()));
  await call(page, "set_priority", { item_id: FORM, priority: "urgent" });
  await expect(page.locator(".itm-pri")).toContainText("緊急");
  await page.locator("#navBack").click();
  // スレッドの返信
  await openThread(page, "itm_P01");
  await field(page).fill("続けて");
  await page.keyboard.press("Enter");
  await convert();
  await expect(field(page)).toHaveValue("仮名");
  await expect(field(page)).toBeFocused();
  // 待つあいだに空にして書いた文は、同じ文字で始まっていても別の文
  await field(page).fill("続けて");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("続けて確認して");
  await expect(page.locator(".nt-you", { hasText: "続けて" })).toHaveCount(2);
  await page.waitForTimeout(250);
  await expect(field(page)).toHaveValue("続けて確認して");
});

test("答えが届かなくても、相談・決まり・自動の作業・コメントは2つにならない", async ({ app, page }) => {
  await enterInbox(page);
  await row(page, FORM).click();
  await page.keyboard.press("a");
  await reads(page, { wait: 250 });
  await shape(app, {
    ask: { lose: 1 },
    save_rule: { lose: 1 },
    save_automation: { lose: 1 },
    comment_on_diff: { lose: 1 }
  });
  // 読んでいるあいだに1文字書いて、消してから送り直す
  await asking(page).fill("この画像は？");
  await give(page, "[data-askin]", ["one.png"], "paste");
  await page.keyboard.press("Enter");
  await page.keyboard.type("x");
  await expect(failure(page)).toBeVisible();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  await expect(asking(page)).toHaveValue("");
  expect((await get(page, FORM)).ask.turns).toHaveLength(1);
  await page.locator("#navBack").click();
  // 差分へのコメント。欄を空にしてから書いた同じ文は、2つ目のコメント
  await row(page, "itm_D01").click();
  await page.locator('#item .itm-doc [data-pane="0"]').click();
  await page.locator("[data-difcm]").first().dispatchEvent("click");
  const comment = page.locator("[data-difin]"),
    comments = async (): Promise<number> =>
      (await get(page, "itm_D01")).messages.filter((m) => m.body === "名前を変えて").length;
  await comment.fill("名前を変えて");
  await page.keyboard.press("Enter");
  await expect.poll(comments).toBe(1);
  await expect(failure(page)).toBeVisible();
  await comment.fill("");
  await comment.fill("名前を変えて");
  await page.keyboard.press("Enter");
  await expect.poll(comments).toBe(2);
  await expect(comment).toHaveCount(0);
  // 待つあいだに書き足した分は欄に残り、そのまま次のコメントとして送れる
  await shape(app, {
    save_rule: { lose: 1 },
    save_automation: { lose: 1 },
    comment_on_diff: { wait: 200 }
  });
  await page.locator("[data-difcm]").nth(1).dispatchEvent("click");
  await comment.fill("名前を変えて");
  await page.keyboard.press("Enter");
  await page.keyboard.type("短く");
  await expect(comment).toHaveValue("短く");
  await page.keyboard.press("Enter");
  await expect(comment).toHaveCount(0);
  expect((await get(page, "itm_D01")).messages.filter((m) => m.body === "短く")).toHaveLength(1);
  expect(await comments()).toBe(3);
  // 決まりと自動の作業
  const { rules, automations } = await call<{ rules: unknown[]; automations: unknown[] }>(
    page,
    "get_overview",
    {}
  );
  const count = async (): Promise<number[]> => {
    const now = await call<{ rules: unknown[]; automations: unknown[] }>(page, "get_overview", {});
    return [now.rules.length - rules.length, now.automations.length - automations.length];
  };
  const lost = page.locator(".st-toast", { hasText: "うまくいきませんでした" });
  await openSettings(page, "rules");
  await page.locator("[data-st-newrule]").first().click();
  await page.locator("[data-st-rulein]").fill("広告は出さない");
  await page.keyboard.press("Enter");
  await expect(lost).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  expect(await count()).toEqual([1, 0]);
  await page.locator('.st-toc [data-st-page="automations"]').click();
  await page.locator("[data-st-newauto]").click();
  await page.locator("[data-st-autoin]").fill("朝のまとめ");
  await page.locator("[data-st-autosave]").click();
  await expect.poll(count).toEqual([1, 1]);
  await expect(page.locator("[data-st-autoin]")).toHaveValue("朝のまとめ");
  await page.waitForTimeout(100);
  await page.locator("[data-st-autosave]").click();
  await expect(page.locator("[data-st-autoin]")).toHaveCount(0);
  expect(await count()).toEqual([1, 1]);
  // 残しているあいだに書き足した分は消えない。もう一度押すと、いま作ったものを直す
  await shape(app, { save_rule: { wait: 250 }, save_automation: { wait: 250 } });
  await page.locator("[data-st-newauto]").click();
  await page.locator("[data-st-autoin]").fill("夕方のまとめ");
  await page.locator("[data-st-autosave]").click();
  await page.locator("[data-st-autoin]").focus();
  await page.keyboard.press("End");
  await page.keyboard.type("を短く");
  await expect(page.locator(".st-crumb")).toContainText("自動の作業を編集");
  await expect(page.locator("[data-st-autoin]")).toHaveValue("夕方のまとめを短く");
  await page.locator("[data-st-autosave]").click();
  await expect(page.locator("[data-st-autoin]")).toHaveCount(0);
  expect(await count()).toEqual([1, 2]);
  await page.locator('.st-toc [data-st-page="rules"]').click();
  await page.locator("[data-st-newrule]").first().click();
  await page.locator("[data-st-rulein]").fill("通知は出さない");
  await page.keyboard.press("Enter");
  await page.keyboard.type("。夜だけ");
  await page.waitForTimeout(350);
  await expect(page.locator("[data-st-rulein]")).toHaveValue("通知は出さない。夜だけ");
  await page.keyboard.press("Enter");
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  expect(await count()).toEqual([2, 2]);
});

test("移っている途中の取り消しがだめでも、いまの案件は使える。取り消せたら、続けて押しても元の案件へ戻る", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await row(page, "itm_D08").click();
  await page.keyboard.press("e");
  await expect(title(page)).not.toHaveText("メモが1万件を超えると検索が遅い");
  await page.waitForTimeout(200);
  await shape(app, { get_item: { wait: 300 }, undo: { fail: 1 } });
  await page.keyboard.press("j");
  await page.keyboard.press("z");
  await expect(failure(page)).toBeVisible();
  await page.waitForTimeout(350);
  await page.keyboard.press("r");
  await expect(reply(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("e");
  await expect(page.locator(".itm-toast [data-undo]").first()).toBeVisible();
  // 取り消す案件は、いま片づけたもの
  await shape(app, { get_item: { wait: 200 }, undo: { wait: 150 } });
  const done = (await page.locator(".itm-toast b").textContent()) ?? "";
  await page.keyboard.press("j");
  await page.keyboard.press("z");
  await page.keyboard.press("z");
  await page.waitForTimeout(500);
  await expect(title(page)).toHaveText(done);
});

test("待っているあいだにユーザーが選んだものを、答えが届いても動かさない", async ({ app, page, dataDir }) => {
  await enterInbox(page);
  // 一覧。片づけるのを待つあいだに動かした
  await shape(app, { mark_done: { wait: 300 }, undo: { wait: 300 } });
  await page.keyboard.press("j");
  await page.keyboard.press("e");
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  const chosen = await page.locator(".ibx-row.is-sel").getAttribute("data-id");
  await expect(page.locator(".itm-toast")).toBeVisible();
  await expect(page.locator(".ibx-row.is-sel")).toHaveAttribute("data-id", chosen ?? "");
  // 待っている送信を O で止めてから、新しいスレッドを書きはじめた
  await arrive(page, dataDir);
  await page.keyboard.press("o");
  await page.keyboard.press("n");
  await page.keyboard.type("ab");
  await page.waitForTimeout(450);
  await expect(page.locator("#item")).toBeHidden();
  await expect(field(page)).toHaveValue("ab");
});

test("次の案件を待つあいだに書き足した返信も、読んでいる途中で閉じた箱も残る", async ({ app, page }) => {
  await enterInbox(page);
  await row(page, "itm_D08").click();
  await page.keyboard.press("r");
  await reply(page).fill("ここまで");
  await shape(app, { get_item: { wait: 300 } });
  await page.locator("#itemNext").click();
  await reply(page).focus();
  await page.keyboard.press("End");
  await page.keyboard.type("と続き");
  await expect(title(page)).not.toHaveText("メモが1万件を超えると検索が遅い");
  await shape(app, {});
  await page.locator("#itemPrev").click();
  await expect(title(page)).toHaveText("メモが1万件を超えると検索が遅い");
  await page.keyboard.press("r");
  await expect(reply(page)).toHaveValue("ここまでと続き");
  await page.locator("#navBack").click();
  // 新しいスレッド。まだ何も書いていない
  await reads(page, { wait: 300 });
  await page.keyboard.press("n");
  await page.locator('[data-ntmenu="proj"]').click();
  await page.locator('[data-ntset="proj|prj_02"]').click();
  await page.locator('[data-ntmenu="pri"]').click();
  await page.locator('[data-ntset="pri|urgent"]').click();
  await give(page, "[data-ntin]", ["one.png"], "paste");
  await page.locator("#navBack").click();
  // 自動の作業
  await openSettings(page, "automations");
  await page.locator("[data-st-newauto]").click();
  await give(page, "[data-st-autoin]", ["two.png"], "paste");
  await page.locator("[data-st-autoback]").click();
  await page.waitForTimeout(400);
  await page.locator("[data-st-newauto]").click();
  await expect(page.locator(".st-cmp .ak-thumb")).toHaveCount(1);
  await page.locator("[data-st-autocancel]").click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#settings")).toBeHidden();
  await page.keyboard.press("n");
  await expect(page.locator("#newThreadView .ak-thumb")).toHaveCount(1);
  await expect(page.locator('[data-ntmenu="proj"]')).toContainText("ミナト");
  await expect(page.locator('[data-ntmenu="pri"]')).toContainText("緊急");
});
