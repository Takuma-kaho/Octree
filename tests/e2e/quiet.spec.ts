import type { Page } from "@playwright/test";
import { edit, enterInbox, expect, get, row, stateOf, test, waiting } from "./app";

const shot = async (page: Page, name: string): Promise<void> => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
};
// 見本の案件を、失敗した CI に見せかける
const ci = (id: string, branch: string, line: string, rest = ""): string =>
  `UPDATE items SET source='github',origin='connector',connector_id='con_04',sender_name='memo-app',prep='none',reason='decision_needed',
    title='CI failed on ${branch}',ai_line='${line}',external_id='me/memo-app@CI workflow run failed for ${branch} branch'${rest} WHERE id='${id}';
   UPDATE requests SET state='cancelled' WHERE item_id='${id}';
   DELETE FROM options WHERE proposal_id IN (SELECT id FROM proposals WHERE item_id='${id}');
   DELETE FROM proposals WHERE item_id='${id}';`;

test("失敗した CI は1行に束ね、原因を出して、まとめて完了にできる", async ({ page, dataDir, problems }) => {
  await enterInbox(page);
  edit(
    dataDir,
    ci("itm_D01", "main", "Tests failed in voice.spec.ts", ",priority='high'") +
      ci("itm_D02", "feat/a", "Failed at pnpm lint", ",priority='medium'") +
      ci("itm_D03", "feat/b", "Didn’t start: GitHub billing problem", ",priority='medium'") +
      "DELETE FROM settings WHERE key='group_by'"
  );
  await page.reload();
  const all = await waiting(page);
  const group = page.locator('.is-group[data-kind="ci"]'),
    kids = page.locator('[data-key="k-ci"] .is-kid');
  await expect(group.locator(".ibx-name")).toHaveText("失敗したチェック");
  await expect(group.locator(".ibx-ai")).toContainText("main·feat/");
  await group.locator("[data-fold]").click();
  await expect(kids.first().locator(".ibx-title")).toHaveText("main");
  await expect(kids.first().locator(".ibx-ai")).toHaveText("voice.spec.ts のテストが失敗");
  await expect(kids.filter({ hasText: "feat/b" }).locator(".ibx-ai")).toHaveText(
    "始まりませんでした：GitHub の支払いの問題"
  );
  await shot(page, "failed-checks");
  await group.locator(".ibx-line").click();
  await expect(page.locator(".ibx-card")).toHaveCount(3);
  await shot(page, "failed-checks-page");
  await page.keyboard.press("Escape");
  await page.locator('[data-key="k-ci"] [data-group="go"]').click();
  await expect(group).toHaveCount(0);
  await expect.poll(() => waiting(page)).toBe(all - 3);
  await expect(page.locator(".itm-toast b")).toHaveText("チェック3件");
  await page.keyboard.press("z");
  await expect.poll(() => waiting(page)).toBe(all);
  expect(problems).toEqual([]);
});

test("完了は片づけた日で分け、自動で閉じた CI だけを1行に束ねる", async ({ page, dataDir, problems }) => {
  await enterInbox(page);
  const today = Date.now(),
    done = (at: number): string =>
      `,state='done',outcome='marked_done',work_state=NULL,arrived_at=${today - 9 * 86_400_000},state_changed_at=${at}`;
  const old = new Date();
  old.setDate(old.getDate() - 3);
  edit(
    dataDir,
    ci("itm_D01", "feat/a", "Closed: the PR was merged", done(today)) +
      ci("itm_D02", "feat/b", "Closed: a later check passed", done(today - 1)) +
      ci("itm_D03", "feat/c", "Closed: the PR was merged", done(old.getTime())) +
      ci("itm_D11", "feat/d", "Closed: the PR was merged", done(old.getTime())) +
      `UPDATE items SET state_changed_at=${old.getTime() - 1} WHERE id='itm_C01';
       DELETE FROM settings WHERE key='group_by'`
  );
  await page.reload();
  await page.locator('[data-tab="done"]').click();
  const heads = page.locator(".ibx-list > .ibx-group"),
    groups = page.locator('.is-group[data-kind="closed"]');
  await expect(heads.first()).toHaveText("今日");
  // 同じ日のものだけを束ねる
  await expect(groups).toHaveCount(2);
  await expect(groups.locator(".ibx-name")).toHaveText(["自動で完了", "自動で完了"]);
  await expect(groups.locator("em")).toHaveText(["2", "2"]);
  await expect(row(page, "itm_C01")).toBeVisible();
  await shot(page, "done");
  // 決めるものがないので、行を押すとその場で開く
  await groups.first().locator(".ibx-line").click();
  await expect(row(page, "itm_D01")).toBeInViewport();
  await expect(row(page, "itm_D01").locator(".ibx-ai")).toHaveText("完了：PR がマージされました");
  await expect(row(page, "itm_D03")).not.toBeInViewport();
  await shot(page, "done-open");
  await page.keyboard.press("ArrowLeft");
  await expect(row(page, "itm_D01")).not.toBeInViewport();
  expect(problems).toEqual([]);
});

test("進行中も、一覧とスレッドから完了にして、取り消せる", async ({ page, problems }) => {
  await enterInbox(page);
  // 完了の印は、判断待ちと進行中で同じ縦の列に並ぶ
  // 行の右はしから測る（Linux では、行が多いタブだけスクロールバーの分だけ狭くなる）
  const inset = async (id: string): Promise<number> => {
    await row(page, id).hover();
    return row(page, id)
      .locator('[data-act="done"]')
      .evaluate(
        (el) =>
          (el.closest(".ibx-row")?.getBoundingClientRect().right ?? 0) - el.getBoundingClientRect().right
      );
  };
  const decide = await inset("itm_D01");
  await page.locator('[data-tab="progress"]').click();
  await expect(page.locator(".ibx-list.is-entering")).toHaveCount(0);
  expect(Math.abs((await inset("itm_P01")) - decide)).toBeLessThan(2);
  // 順番待ちにも出る。止めるボタンはない
  expect(Math.abs((await inset("itm_P03")) - decide)).toBeLessThan(2);
  await expect(row(page, "itm_P03").locator('[data-act="halt"]')).toHaveCount(0);
  await row(page, "itm_P01").hover();
  await shot(page, "progress");
  await row(page, "itm_P01").locator('[data-act="done"]').click();
  await expect(row(page, "itm_P01")).toHaveCount(0);
  expect(await stateOf(page, "itm_P01")).toBe("done");
  await page.keyboard.press("z");
  await expect(row(page, "itm_P01").locator(".ibx-work")).toHaveClass(/is-stopped/);

  await row(page, "itm_P02").click();
  const bar = page.locator("#newThreadView .nt-dock .itm-pill");
  await expect(bar.locator("button")).toHaveCount(3);
  await expect(bar.locator("[data-ntdock]")).toHaveText("返信 R");
  await shot(page, "thread");
  await page.keyboard.press("e");
  await expect(page.locator("#newThreadView .nt-tag.is-done")).toBeVisible();
  await expect(bar.locator("button")).toHaveCount(1);
  await shot(page, "thread-done");
  await page.keyboard.press("z");
  await expect(bar.locator("[data-nthalt]")).toHaveAttribute("aria-label", "続ける");
  // 書いているあいだの e では、終わりにしない
  await bar.locator("[data-ntdock]").click();
  await page.keyboard.type("e");
  expect((await get(page, "itm_P02")).item.state).toBe("in_progress");
  expect(problems).toEqual([]);
});
