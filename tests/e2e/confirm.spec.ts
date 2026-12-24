import type { Page } from "@playwright/test";
import { called, call, enterInbox, expect, openSettings, shape, test } from "./app";

// 消す・外す前の確認（画面詳細設計 2-7）
const box = (page: Page) => page.locator(".cf-box");
const UNDONE = "この操作は元に戻せません。";

test("消す・外すものは、どれも確認を1枚はさむ。赤い1行は、元に戻せないものだけ", async ({
  app,
  page,
  problems
}) => {
  await enterInbox(page);
  await shape(app, {});
  await openSettings(page, "general");
  // back：開いたボタン（閉じたら、ここにフォーカスが戻る）。item：back が ⋯ なら、その中で選ぶもの
  const cases: [
    at: string,
    back: string,
    item: string,
    title: string,
    act: string,
    op: string,
    red: boolean
  ][] = [
    [
      "providers",
      "[data-st-engout]",
      "",
      "Claude Codeからサインアウトしますか？",
      "サインアウト",
      "sign_out_engine",
      false
    ],
    [
      "automations",
      '[data-st-menu^="ax"]',
      "del",
      "この自動の作業を削除しますか？",
      "削除",
      "delete_automation",
      true
    ],
    ["rules", '[data-st-menu^="rm-"]', "delete", "このルールを削除しますか？", "削除", "delete_rule", true],
    ["apps", '[data-st-rmmcp="mcp_01"]', "", "figmaを外しますか？", "外す", "delete_mcp", true],
    ["providers", '[data-st-menu^="ox-"]', "remove", "Cursorを外しますか？", "外す", "remove_app", false],
    ["apps", '[data-st-off="con_01"]', "", "Gmailの接続を解除しますか？", "接続を解除", "disconnect", false]
  ];
  for (const [at, back, item, title, act, op, red] of cases) {
    await page.locator(`.st-toc [data-st-page="${at}"]`).click();
    if (op === "delete_mcp") await page.locator('[data-st-app="mcp_01"]').click();
    if (op === "disconnect") await page.locator('[data-st-app="con_01"]').click();
    if (op === "remove_app") await page.locator('[data-st-prov="outside"]').click();
    const open = async (): Promise<void> => {
      await page.locator(back).first().click();
      if (item) await page.locator(`[data-st-act="${item}"]`).click();
      await expect(box(page).locator("b")).toHaveText(title);
    };
    await open();
    await expect(box(page).locator("p")).toHaveCount(red ? 1 : 0);
    if (red) await expect(box(page).locator("p")).toHaveText(UNDONE);
    await expect(box(page).locator("button")).toHaveText(["キャンセル", act]);
    await expect(page.locator("[data-cf-no]")).toBeFocused();
    await page.locator("[data-cf-no]").click();
    await expect(box(page)).toHaveCount(0);
    await expect(page.locator(back).first()).toBeFocused();
    expect(await called(app, op), op).toBe(0);
    // 閉じた同じ場所には、少しのあいだ効かない
    await page.waitForTimeout(450);
    await open();
    await page.locator("[data-cf-ok]").click();
    await expect(box(page)).toHaveCount(0);
    expect(await called(app, op), op).toBe(1);
  }
  expect(problems).toEqual([]);
});

test("確認のあいだ、キーは中だけに効く。Esc・外を押す・Enter では消えない", async ({ app, page }) => {
  await enterInbox(page);
  await openSettings(page, "data");
  await shape(app, {});
  const del = page.locator("[data-st-del]");
  await del.focus();
  // 続けて押した Enter は、キャンセルにとどまる
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-cf-no]")).toBeFocused();
  // Tab は中で回る
  await page.keyboard.press("Tab");
  await expect(page.locator("[data-cf-ok]")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("[data-cf-no]")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("[data-cf-ok]")).toBeFocused();
  // できごとが届いて後ろが描き直されても、フォーカスは残る
  await call(page, "set_setting", { changes: { notify: "all" } });
  await expect(page.locator("[data-cf-ok]")).toBeFocused();
  for (const key of ["n", "j", "e", "?", "Meta+k", "Meta+,"]) await page.keyboard.press(key);
  await expect(page.locator("#search")).toBeHidden();
  await expect(page.locator("#keys")).toBeHidden();
  await expect(box(page)).toBeVisible();
  // Esc は、確認だけを閉じる
  await page.keyboard.press("Escape");
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator("#settings")).toBeVisible();
  await expect(del).toBeFocused();
  await page.waitForTimeout(200);
  await page.keyboard.press("Enter");
  await expect(box(page)).toBeVisible();
  await page.waitForTimeout(200);
  await page.keyboard.press("Enter");
  await expect(box(page)).toHaveCount(0);
  // 外を押す
  await del.click();
  await expect(box(page)).toBeVisible();
  await page.mouse.click(5, 300);
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator("#settings")).toBeVisible();
  // 続けて2回押しても、2回目は確認に届かない
  await page.waitForTimeout(450);
  await del.dblclick();
  await expect(box(page)).toBeVisible();
  expect(await called(app, "delete_all")).toBe(0);
});

test("答えを待つあいだは2回目もやめるも受けない。断られたら、閉じずに理由を出す", async ({ app, page }) => {
  await enterInbox(page);
  await openSettings(page, "apps");
  await shape(app, { disconnect: { fail: 1, wait: 500 } });
  await page.locator('[data-st-app="con_01"]').click();
  await page.locator('[data-st-off="con_01"]').click();
  const ok = page.locator("[data-cf-ok]");
  await ok.click();
  await expect(page.locator(".cf .itm-toast")).toContainText("Gmail");
  await expect(page.locator(".cf .itm-toast .tr")).toHaveText(
    "うまくいきませんでした。もう一度試してください。"
  );
  await expect(page.locator("[data-cf-no]")).toBeFocused();
  await expect(page.locator('[data-st-app="con_01"]')).toHaveCount(1);
  await page.waitForTimeout(450);
  await ok.click();
  await expect(ok).toBeDisabled();
  await expect(page.locator(".cf .itm-toast")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 300);
  await expect(box(page)).toBeVisible();
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator('[data-st-app="con_01"]')).toHaveCount(0);
  await expect(page.locator(".st-toast")).toContainText("接続を解除しました");
  expect(await called(app, "disconnect")).toBe(2);
});
