import { enterInbox, expect, test } from "./app";

// テスト計画書 6章「操作」と「キーだけ」をアプリ単体で素早く確かめる
test.describe("画面の基本操作とキーだけの片づけ", () => {
  test("開く・決める・Z で取り消す・返信・相談・ピンができる", async ({ page, problems }) => {
    await enterInbox(page);
    const tipDismiss = page.locator("[data-tip-x]");
    if ((await tipDismiss.count()) > 0) await tipDismiss.click();

    // 開く → 決める → Z で取り消す
    await page.locator('.ibx-row[data-id="itm_D01"]').click();
    await expect(page.locator("#item .itm-title")).toContainText("同期のずれを直した");
    await page.keyboard.press("Enter");
    await expect(page.locator(".itm-toast")).toBeVisible();
    await expect(page.locator("#item .itm-title")).not.toContainText("同期のずれを直した");

    await page.keyboard.press("z");
    await expect(page.locator("#item .itm-title")).toContainText("同期のずれを直した");

    // 相談して答えを受け取り、「返信に使う」で返信欄へ入れる
    await page.keyboard.press("a");
    await expect(page.locator(".itm-ask")).toBeVisible();
    await page.locator("[data-ak-chip]").first().click();
    await page.locator(".ak-ai .ak-acts").first().waitFor({ state: "visible", timeout: 15_000 });
    await page.locator("[data-ak-use]").first().click();
    await expect(page.locator("[data-replyin]")).toBeVisible();
    await expect(page.locator("[data-replyin]")).toHaveValue(/マージして/);

    // 返信を送ると進行中へ移る
    await page.locator(".itm-replywrap [data-ak-send]").click();
    await expect(page.locator(".itm-toast")).toBeVisible();

    // ピン（D11 の予約フォームを横に開き、Comment モードでピンを立てる）
    await page.locator("#navBack").click();
    await page.locator('.ibx-row[data-id="itm_D11"]').click();
    // 行を押したのと同じ場所は、続けて押したものとして受けない。見出しを押す
    await page.locator('#item [data-pane="0"] .itm-art-h').click();
    await page.locator('.pane-foot [data-comment="1"]').click();
    await page
      .locator(".pane-canvas .pv-form .fld")
      .first()
      .click({ position: { x: 40, y: 16 } });
    await expect(page.locator(".pane-pin")).toHaveCount(1);
    await expect(page.locator(".itm-ask [data-ak-flash]")).toHaveCount(1);

    expect(problems).toEqual([]);
  });

  test("新しいスレッドを始め、進行中・完了の案件を開き、設定の変更が画面へ効く", async ({
    page,
    problems
  }) => {
    await enterInbox(page);
    const tipDismiss = page.locator("[data-tip-x]");
    if ((await tipDismiss.count()) > 0) await tipDismiss.click();

    // 新しいスレッドを N で開いて送る
    await page.keyboard.press("n");
    await expect(page.locator(".nt-hero")).toBeVisible();
    await page.locator("[data-ntin]").fill("メモの検索を速くして");
    await page.locator("#newThreadView [data-ak-send]").click();
    await expect(page.locator("#newThreadView .nt-title")).toContainText("メモの検索を速くする");

    // 進行中の案件 P01 を開く
    await page.locator("#navBack").click();
    await expect(page.locator('.ibx-tab[data-tab="progress"]')).toHaveAttribute("aria-selected", "true");
    await page.locator('.ibx-row[data-id="itm_P01"]').click();
    await expect(page.locator("#newThreadView .nt-title")).toContainText("ダークモードの色を直す");

    // 完了の案件 C01 を開く
    await page.locator("#navBack").click();
    await page.locator('.ibx-tab[data-tab="done"]').click();
    await page.locator('.ibx-row[data-id="itm_C01"]').click();
    await expect(page.locator("#newThreadView .nt-title")).toContainText("見積もり、確認しました");

    // 設定を変えて反映を確かめる（ダークテーマ・2行表示・英語表示）
    await page.locator("#navBack").click();
    await page.locator('.ibx-tab[data-tab="decide"]').click();
    await page.locator('[data-nav="settings"]').click();
    await page.locator('.st-toc [data-st-page="appearance"]').click();
    await page.locator('[data-st-set="theme|dark"]').click();
    await page.locator('[data-st-menu="inbox_rows"]').click();
    await page.locator('[data-st-pick="inbox_rows|two_lines"]').click();
    await page.locator('.st-toc [data-st-page="general"]').click();
    await page.locator('[data-st-menu="language"]').click();
    await page.locator('[data-st-pick="language|en"]').click();
    await page.locator("[data-st-close]").click();
    await expect(page.locator("#settings")).toBeHidden();

    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator(".ibx-list")).toHaveClass(/is-two/);
    await expect(page.locator('.ibx-tab[data-tab="decide"]')).toContainText("To decide");

    expect(problems).toEqual([]);
  });

  test("一覧の Enter は案件を開くだけで、まだ何も決めない", async ({ page }) => {
    await enterInbox(page);
    const first = (await page.locator(".ibx-row").first().getAttribute("data-id")) ?? "";
    await page.keyboard.press("j");
    await page.keyboard.press("Enter");
    await expect(page.locator("#item")).toBeVisible();
    // 決めるときは、押したのが見えるように少し待ってから進む。その時間を過ぎても、何も起きないこと
    await page.waitForTimeout(400);
    await expect(page.locator("[data-undo]")).toHaveCount(0);
    await expect(page.locator("#pager")).toHaveText("1 / 15");
    await page.locator("#navBack").click();
    await expect(page.locator(`.ibx-row[data-id="${first}"]`)).toBeVisible();
  });

  test("キーだけで判断待ちをすべて片づけられる", async ({ page, problems }) => {
    await enterInbox(page);

    // 初回のキー案内が出ていてもキー操作だけで閉じる（? → Esc）
    await page.keyboard.press("?");
    await expect(page.locator("#keys .box")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#keys")).toBeHidden();

    const initialCount = await page.locator(".ibx-row").count();
    expect(initialCount).toBe(15);

    // J で先頭を選び、Enter で最初の案件を開く
    await page.keyboard.press("j");
    await expect(page.locator(".ibx-row.is-sel")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(page.locator("#item")).toBeVisible();
    await expect(page.locator("#pager")).toHaveText(`1 / ${initialCount}`);

    // 残っている判断待ちをすべてキーボードだけで片づける
    let cleared = 0;
    while (await page.locator("#item").isVisible()) {
      expect(cleared).toBeLessThan(initialCount + 2);
      const beforePager = (await page.locator("#pager").textContent()) ?? "";
      // 出てすぐの案件は、続けて押したキーを受けない（見ないまま決めてしまわないように）
      await page.waitForTimeout(200);

      if (cleared === 0) {
        // 選択肢キー（2 / ArrowUp）もキーボードだけで動くことを確かめる
        await page.keyboard.press("2");
        await page.keyboard.press("ArrowUp");
        await page.keyboard.press("Enter");
      } else if (cleared === 1) {
        // E キー（完了にする）でも片づけられる
        await page.keyboard.press("e");
      } else {
        await page.keyboard.press("Enter");
      }
      cleared++;

      // 次の案件へ移るか、最後の1件で Inbox に戻るまで待つ
      await expect
        .poll(async () => {
          const itemVisible = await page.locator("#item").isVisible();
          if (!itemVisible) return "done";
          const nowPager = (await page.locator("#pager").textContent()) ?? "";
          return nowPager !== beforePager ? "next" : "same";
        })
        .not.toBe("same");
    }

    expect(cleared).toBe(initialCount);
    await expect(page.locator("#inbox")).toBeVisible();
    await expect(page.locator(".ibx-empty")).toBeVisible();
    await expect(page.locator("#sideInboxCount")).toHaveText("");
    expect(problems).toEqual([]);
  });
});
