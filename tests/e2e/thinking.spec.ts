import type { Page } from "@playwright/test";
import { call, enterInbox, expect, row, test } from "./app";

type Seen = { shown: string; light: string; covered: boolean };

// 考え中の光は、出ている文字の上に、同じ文字を重ねて流している。出ている間、毎回の描画で両方を書きとめる
const watch = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen = new Map<string, Seen>();
    Object.assign(globalThis, { seen });
    const look = (): void => {
      document.querySelectorAll<HTMLElement>(".t-think-text").forEach((el) => {
        const x: Seen = {
          shown: el.textContent,
          light: JSON.parse(getComputedStyle(el, "::before").content) as string,
          covered: el.scrollWidth <= el.clientWidth
        };
        seen.set(JSON.stringify(x), x);
      });
      requestAnimationFrame(look);
    };
    look();
  });
const seenIn = (page: Page): Promise<Seen[]> =>
  page.evaluate(() => [...(globalThis as unknown as { seen: Map<string, Seen> }).seen.values()]);

const NOW = ".nt-think .t-think-text:not(.is-exit)";

test("チャットの球は24px。動きを減らしたときも、明暗に合わせて静止した球を出す", async ({
  page,
  problems
}) => {
  await enterInbox(page);
  await call(page, "set_setting", { changes: { theme: "light", reduce_motion: "on" } });
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, "itm_P01").click();
  const ball = page.locator(".nt-think canvas");
  await expect(ball).toHaveCSS("width", "24px");
  await expect(ball).toHaveCSS("height", "24px");
  // 透明な余白を除き、点の明るさを確かめる
  const ink = () =>
    ball.evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      const at = data.findIndex((value, i) => i % 4 === 3 && value > 160);
      return at < 0 ? null : data[at - 3];
    });
  const image = () => ball.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await expect.poll(ink).toBeLessThan(60);
  const still = await image();
  await page.screenshot({ path: test.info().outputPath("light.png") });
  expect(await image()).toBe(still);
  await call(page, "set_setting", { changes: { theme: "dark" } });
  await expect.poll(ink).toBeGreaterThan(200);
  const dark = await image();
  await call(page, "set_setting", { changes: { reduce_motion: "off" } });
  await expect.poll(image).not.toBe(dark);
  await page.keyboard.press("a");
  await page.locator(".nt-side [data-askin]").fill("いまどこまで進んだ？");
  await page.keyboard.press("Enter");
  await expect(page.locator(".nt-side .ak-think canvas")).toHaveCSS("width", "24px");
  await expect(page.locator(".nt-side .ak-ai")).toHaveCSS("opacity", "1");
  // 2つの球が同じ瞬間を表示している
  const frames = await page
    .locator(".ak-think canvas:visible")
    .evaluateAll((nodes) => nodes.map((n) => (n as HTMLCanvasElement).toDataURL()));
  expect(frames).toHaveLength(2);
  expect(frames[1]).toBe(frames[0]);
  await page.screenshot({ path: test.info().outputPath("both.png") });
  await page.locator(".nt-side [data-ak-halt]").click();
  await expect(page.locator(".nt-side .ak-think")).toHaveCount(0);
  await expect(ball).toBeVisible();
  expect(problems).toEqual([]);
});

test("分からないあいだは「考え中」だけを出し、光は同じ文字の上を、はしまで流れる", async ({ page }) => {
  await enterInbox(page);
  await watch(page);
  await page.locator('.ibx-row[data-id="itm_D01"]').click();
  await page.keyboard.press("a");
  await page.locator("[data-ak-chip]").first().click();
  await expect(page.locator(".ak-ai .t-think")).toBeVisible();
  await expect(page.locator("#item .ak-think canvas")).toHaveCSS("width", "24px");
  await expect(page.locator(".ak-ai .ak-acts").first()).toBeVisible({ timeout: 15_000 });
  // していないことを、しているように見せない
  expect(new Set((await seenIn(page)).map((x) => x.shown))).toEqual(new Set(["考え中"]));

  await page.locator("#navBack").click();
  await page.keyboard.press("n");
  await page.locator("[data-ntin]").fill("メモの検索を速くして");
  await page.locator("#newThreadView [data-ak-send]").click();
  await expect(page.locator(NOW)).toHaveText("考え中");
  await expect(page.locator(NOW)).not.toHaveText("考え中", { timeout: 15_000 });

  const seen = await seenIn(page);
  expect(seen.filter((x) => x.light !== x.shown || !x.covered)).toEqual([]);
});

test("作業中は、いま何をしているかを最後の行に流し、描き直しても光が始まり直さない", async ({ page }) => {
  await enterInbox(page);
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, "itm_P01").click();
  const now = page.locator(NOW);
  await expect(page.locator(".nt-pulse")).toHaveCount(0);
  await expect(page.locator(".nt-log > :last-child")).toHaveClass("nt-think");
  // 光がどこを流れているか（一周のうちの割合）
  const phase = (): Promise<number> =>
    page.evaluate((at) => {
      const el = document.querySelector(at),
        light = el?.getAnimations({ subtree: true }).find((a) => a instanceof CSSAnimation);
      return Math.abs(((Number(light?.currentTime) - Number(document.timeline.currentTime)) % 2000) / 2000);
    }, NOW);
  const before = await now.textContent();
  expect(await phase()).toBeLessThan(0.02);
  await page.locator("[data-ntdock]").click();
  expect(await phase()).toBeLessThan(0.02);
  // 変わったら、部品はそのまま、文だけが入れ替わる
  await page.locator(".nt-think").evaluate((el) => el.setAttribute("data-same", ""));
  await expect(now).not.toHaveText(before ?? "");
  await expect(page.locator(".nt-think")).toHaveAttribute("data-same");
  // 止めると出さず、続けると、また出る
  await page.locator("[data-nthalt]").click();
  await expect(page.locator(".nt-think")).toHaveCount(0);
  await page.locator("[data-nthalt]").click();
  await expect(now).toBeVisible();
});

test("作業中の画像は、描いているところから、その場で広がって出る。あとから開いたら動かない", async ({
  page,
  problems
}) => {
  await enterInbox(page);
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(globalThis, { seenNow: seen, reveals: 0 });
    document.addEventListener("transitionrun", (e) => {
      if (e.propertyName === "clip-path") (globalThis as unknown as { reveals: number }).reveals++;
    });
    const look = (): void => {
      const text = document.querySelector(".nt-think .t-think-text:not(.is-exit)")?.textContent ?? "";
      if (text && seen.at(-1) !== text) seen.push(text);
      requestAnimationFrame(look);
    };
    look();
  });
  const reveals = (): Promise<number> =>
    page.evaluate(() => (globalThis as unknown as { reveals: number }).reveals);
  await page.keyboard.press("n");
  await page.locator("[data-ntin]").fill("ロゴの画像を作って");
  await page.locator("#newThreadView [data-ak-send]").click();
  const image = page.locator(".nt-img");
  await expect(image.locator(".lab")).toHaveText("描いています…");
  await expect(image.locator(".lab .t-matrix")).toBeVisible();
  // 止めているあいだは、描いているところで止まる
  await page.locator("[data-nthalt]").click();
  await expect(image).toHaveClass(/is-stopped/);
  await expect(image.locator(".lab")).toHaveText("停止中");
  await page.locator("[data-nthalt]").click();
  await expect(image).toHaveClass(/is-revealed/);
  await expect(image.locator("svg.gen")).toBeVisible();
  expect(await reveals()).toBe(1);
  // 記録にたたまず、文と文のあいだに出す
  await expect(page.locator(".nt-now")).toHaveCount(2);
  await expect(page.locator(".nt-steps .nt-img")).toHaveCount(0);
  expect(await page.evaluate(() => (globalThis as unknown as { seenNow: string[] }).seenNow)).toContain(
    "画像 を描いています"
  );
  await page.locator("#navBack").click();
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await page.locator(".ibx-row", { hasText: "ロゴの画像" }).click();
  await expect(image).toHaveClass(/is-revealed/);
  await page.waitForTimeout(300);
  expect(await reveals()).toBe(1);
  expect(problems).toEqual([]);
});

test("作業の種類ごとの一言が、対象と一緒に訳される", async ({ page }) => {
  await enterInbox(page);
  await page.evaluate(() => {
    const seen = new Set<string>();
    Object.assign(globalThis, { seenNow: seen });
    const look = (): void => {
      document.querySelectorAll(".nt-think .t-think-text").forEach((el) => seen.add(el.textContent));
      requestAnimationFrame(look);
    };
    look();
  });
  await page.keyboard.press("n");
  await page.locator("[data-ntin]").fill("メモの検索を速くして");
  await page.locator("#newThreadView [data-ak-send]").click();
  await expect
    .poll(() => page.evaluate(() => [...(globalThis as unknown as { seenNow: Set<string> }).seenNow]), {
      timeout: 15_000
    })
    .toEqual(
      expect.arrayContaining([
        "考え中",
        "src/search.ts を読んでいます",
        "変更が必要な箇所 を探しています",
        "src/search.ts を直しています",
        "npm test を実行しています",
        "テストの結果を確認しています"
      ])
    );
});
