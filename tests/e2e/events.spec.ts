import type { Page } from "@playwright/test";
import {
  call,
  closeSettings,
  edit,
  enterInbox,
  expect,
  get,
  itemsOf,
  openSettings,
  row,
  shape,
  test,
  waiting
} from "./app";

// あとから終わった仕事やできごとが、いま見ているもの・書いているものを変えない（画面詳細設計 1-2）
test("始まりの答えを待つあいだに相談を止めたら、止まったまま", async ({ app, page }) => {
  await enterInbox(page);
  await row(page, "itm_D11").click();
  await page.keyboard.press("a");
  await shape(app, { ask: { wait: 900 } });
  await page.locator("[data-askin]").fill("電話番号はなぜ要る？");
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-ask .ak-think")).toBeVisible();
  // 送った文が欄に残っているあいだは ↑ のまま。空にすると ■ になる
  await page.locator("[data-askin]").fill("");
  await page.locator("[data-ak-halt]").click();
  await expect(page.locator(".ak-cut")).toBeVisible();
  await page.waitForTimeout(1100);
  await expect(page.locator(".ak-cut")).toBeVisible();
  await expect(page.locator(".itm-ask .ak-think")).toHaveCount(0);
  expect((await get(page, "itm_D11")).ask.turns.map((t) => t.state)).toEqual(["stopped"]);
});

const keys = async (page: Page): Promise<void> => {
  await page.locator('[data-st-dlg="addApp"]').click();
  await page.locator('[data-st-connect="gmail"]').click();
  await page.locator('[data-st-key="0"]').fill("me@example.com");
  await page.locator('[data-st-key="1"]').fill("abcd efgh ijkl mnop");
  await page.locator("[data-st-keyok]").click();
};
const gmails = async (page: Page): Promise<number> =>
  (await call<{ connectors: { service: string }[] }>(page, "get_overview", {})).connectors.filter(
    (c) => c.service === "gmail"
  ).length;

test("つなぎ終わる前にほかのことを始めたら、画面も書いた文もそのまま。知らせだけを出す", async ({ page }) => {
  await enterInbox(page);
  await openSettings(page, "apps");
  await keys(page);
  await page.keyboard.press("Escape");
  await page.locator('.st-toc [data-st-page="rules"]').click();
  await page.locator("[data-st-newrule]").first().click();
  const rule = page.locator("[data-st-rulein]");
  await rule.fill("広告のメールは");
  await rule.evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(2, 2));
  await expect(page.locator(".st-toast")).toContainText("Gmail");
  expect(await gmails(page)).toBe(2);
  await expect(rule).toHaveValue("広告のメールは");
  await expect(rule).toBeFocused();
  expect(await rule.evaluate((t: HTMLTextAreaElement) => t.selectionStart)).toBe(2);
  // 知らせが消えるときも、書いている欄に触らない
  await expect(page.locator(".st-toast")).toHaveCount(0, { timeout: 6000 });
  await expect(rule).toBeFocused();
  await expect(rule).toHaveValue("広告のメールは");
  await page.keyboard.press("Escape");
  // 設定を閉じていたら、開かずに、窓の知らせで伝える
  await page.locator('.st-toc [data-st-page="apps"]').click();
  await page.locator('[data-st-dlg="addApp"]').click();
  await page.locator('[data-st-connect="notion"]').click();
  await page.locator('[data-st-key="0"]').fill("ntn_test");
  await page.locator("[data-st-keyok]").click();
  await page.keyboard.press("Escape");
  await closeSettings(page);
  await expect(page.locator(".toast-layer .itm-toast")).toBeVisible();
  await expect(page.locator("#settings")).toBeHidden();
});

test("日本語の変換中に設定が変わっても、欄は閉じず、文とカーソルが残る", async ({ page }) => {
  await enterInbox(page);
  await row(page, "itm_D08").click();
  await page.keyboard.press("r");
  const reply = page.locator("[data-replyin]");
  await reply.fill("前後");
  await reply.evaluate((t: HTMLTextAreaElement) => {
    t.setSelectionRange(1, 1);
    // 同じ欄のままかを、あとで見分ける
    t.dataset.same = "yes";
  });
  const ime = await page.context().newCDPSession(page);
  await ime.send("Input.imeSetComposition", { text: "にほんご", selectionStart: 4, selectionEnd: 4 });
  await expect(reply).toHaveValue("前にほんご後");
  await call(page, "set_setting", { changes: { time_format: "clock", send_key: "cmd_enter" } });
  await page.waitForTimeout(150);
  await expect(reply).toHaveValue("前にほんご後");
  await expect(reply).toHaveAttribute("data-same", "yes");
  await ime.send("Input.insertText", { text: "日本語" });
  await expect(reply).toHaveValue("前日本語後");
  // 確定したら、待っていた描き直しが入る
  // 朝早くに流すと、数時間前のものは前の日付になる
  await expect(page.locator(".itm-doc .itm-th .t").first()).toContainText(/\d:\d\d|\d月\d+日/);
  await expect(reply).toHaveValue("前日本語後");
  await expect(reply).toBeFocused();
  expect(await reply.evaluate((t: HTMLTextAreaElement) => t.selectionStart)).toBe(4);
  // 変換していないときも、欄は開いたまま
  await call(page, "set_setting", { changes: { time_format: "relative", language: "en" } });
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(reply).toHaveValue("前日本語後");
  await expect(reply).toBeFocused();
});

test("案件の画面に出したものは、どうやって来ても既読になる。「未読にする」は効く", async ({ page }) => {
  await enterInbox(page);
  const ids = (
    await page.locator(".ibx-row").evaluateAll((L) => L.map((r) => (r as HTMLElement).dataset.id ?? ""))
  ).slice(0, 5);
  const unread = async (): Promise<boolean[]> => {
    const items = await itemsOf(page);
    return ids.map((id) => items.find((x) => x.id === id)?.unread ?? false);
  };
  for (const item_id of ids) await call(page, "mark_unread", { item_id });
  expect(await unread()).toEqual([true, true, true, true, true]);
  // 行を開く、上の矢印、J、決めたあと
  await row(page, ids[0] ?? "").click();
  await expect.poll(unread).toEqual([false, true, true, true, true]);
  await page.locator("#itemNext").click();
  await expect.poll(unread).toEqual([false, false, true, true, true]);
  await page.keyboard.press("j");
  await expect.poll(unread).toEqual([false, false, false, true, true]);
  await page.keyboard.press("e");
  await expect.poll(unread).toEqual([false, false, false, false, true]);
  await page.locator("#itemMore").click();
  await page.locator('[data-mm="unread"]').click();
  await expect(row(page, ids[3] ?? "")).toHaveClass(/is-unread/);
  await page.waitForTimeout(200);
  expect(await unread()).toEqual([false, false, false, true, true]);
});

test("検索の答えを待つあいだは、前の言葉の行を押しても、いまの言葉の1件目を開く", async ({ app, page }) => {
  await enterInbox(page);
  await page.keyboard.press("Meta+k");
  const input = page.locator("#searchInput");
  await input.fill("写真");
  await expect(page.locator(".sr-row", { hasText: "写真" }).first()).toBeVisible();
  await shape(app, { search: { wait: 500 } });
  await input.fill("請求書");
  await page.locator(".sr-row").first().click();
  await expect(page.locator(".itm-title")).toHaveText("先月分の請求書がまだ");
});

test("絞っていたところの最後の1件が片づいたら、絞り込みもやめる", async ({ page }) => {
  await enterInbox(page);
  const all = await waiting(page);
  await page.locator('.ibx-chip[data-src="gmail"]').click();
  const n = await page.locator(".ibx-row").count();
  expect(n).toBeGreaterThan(0);
  for (let i = 1; i <= n; i++) {
    const at = page.locator(".ibx-row").first();
    await at.hover();
    await at.locator('[data-act="done"]').click();
    await expect.poll(() => waiting(page)).toBe(all - i);
    await page.waitForTimeout(450);
  }
  await expect(page.locator(".ibx-row")).toHaveCount(all - n);
  await expect(page.locator('.ibx-chip[data-src="all"]')).toHaveClass(/is-on/);
  // FYI を隠しているとき。残りが隠した FYI だけなら、一覧と同じく「もうない」と見る
  await call(page, "set_view", { changes: { show_fyi: false } });
  await page.locator('.ibx-chip[data-src="claude_code"]').click();
  await expect(page.locator('.ibx-chip[data-src="claude_code"]')).toHaveClass(/is-on/);
  const ids = await page
    .locator(".ibx-row")
    .evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.id ?? ""));
  for (const item_id of ids) await call(page, "mark_done", { item_id });
  await expect(page.locator('.ibx-chip[data-src="claude_code"]')).toHaveCount(1);
  await expect(page.locator('.ibx-chip[data-src="all"]')).toHaveClass(/is-on/);
  await expect(page.locator(".ibx-row").first()).toBeVisible();
});

test("エンジンが1つもなくても、Providers の見出しと「足す」が出て、ほかの設定も開ける", async ({
  page,
  dataDir,
  problems
}) => {
  await enterInbox(page);
  edit(dataDir, "DELETE FROM agents");
  await page.reload();
  await page.locator(".ibx-row").first().waitFor();
  await openSettings(page, "providers");
  await expect(page.locator(".st-doc h2, .st-doc h3, .st-doc .st-sec-h").first()).toBeVisible();
  await expect(page.locator(".st-doc")).toContainText("プロバイダー");
  await page.locator("[data-st-addprov]").click();
  await expect(page.locator(".st-doc .ak-think")).toBeVisible();
  await expect(page.locator("[data-st-checkall]")).toBeVisible();
  for (const at of ["threads", "automations", "general"]) {
    await page.locator(`.st-toc [data-st-page="${at}"]`).click();
    await expect(page.locator(".st-doc")).not.toBeEmpty();
  }
  expect(problems).toEqual([]);
});
