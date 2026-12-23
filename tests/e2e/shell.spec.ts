import { enterInbox, expect, test } from "./app";

test("はじめての練習から Inbox まで進み、案件を開ける", async ({ page, problems }) => {
  await expect(page.locator("#tour")).toBeVisible();
  await enterInbox(page);
  await page.locator('.ibx-row[data-id="itm_D01"]').click();
  await expect(page.locator("#item")).toBeVisible();
  await expect(page.locator("#item")).toContainText("マージする？");
  expect(problems).toEqual([]);
});

test("窓に覚えたものは、開き直しても残る", async ({ page }) => {
  await enterInbox(page);
  await page.reload();
  await expect(page.locator(".ibx-row").first()).toBeVisible();
  await expect(page.locator("#tour")).toBeHidden();
});

test("画面からは Node の機能も外への通信も使えない", async ({ page }) => {
  const found = await page.evaluate(async () => {
    const names = ["require", "process", "module", "Buffer"].filter((name) => name in globalThis);
    const reached = await fetch("https://example.com").then(
      () => true,
      () => false
    );
    return { names, reached, bridge: Object.keys((globalThis as unknown as { octree: object }).octree) };
  });
  expect(found).toEqual({ names: [], reached: false, bridge: ["call", "on"] });
});

test("外のページへの移動と、新しい窓を止める", async ({ app, page }) => {
  // 本物のブラウザを開かないように、開くところだけ差し替えて数える
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openExternal = (url) => Promise.resolve(void opened.push(url));
  });
  const before = page.url();
  await page.evaluate(() => {
    window.open("https://example.com/new");
    window.open("file:///etc/passwd");
    location.href = "https://example.com/move";
  });
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened))
    .toEqual(["https://example.com/new", "https://example.com/move"]);
  expect(page.url()).toBe(before);
  expect(app.windows()).toHaveLength(1);
});

test("フルスクリーンのあいだだけ、左上のボタンを左端へ詰める", async ({ app, page }) => {
  // 本当には切り替えず、窓が知らせたことにする
  const say = (name: "enter-full-screen" | "leave-full-screen", full: boolean): Promise<void> =>
    app.evaluate(
      ({ BrowserWindow }, [event, now]) => {
        const [win] = BrowserWindow.getAllWindows();
        if (!win) throw new Error("window");
        win.isFullScreen = () => now;
        win.emit(event);
      },
      [name, full] as const
    );
  const mac = (await page.locator("html").getAttribute("data-os")) === "mac";
  const left = (selector: string): Promise<number> =>
    page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().left));
  const names = await left(".tr-name");
  await say("enter-full-screen", true);
  await expect.poll(() => left(".tr-name")).toBe(mac ? 18 : names);
  await say("leave-full-screen", false);
  await expect.poll(() => left(".tr-name")).toBe(names);

  await enterInbox(page);
  const [toggle, back] = [await left("#sidebarToggle"), await left("#navBack")];
  await say("enter-full-screen", true);
  await expect.poll(() => left("#sidebarToggle")).toBe(mac ? 14 : toggle);
  // サイドバーと同じ幅の右は、動かない
  expect(await left("#navBack")).toBe(back);
  // 開き直しても、いまの形に合わせる
  await page.reload();
  await expect(page.locator(".ibx-row").first()).toBeVisible();
  await expect.poll(() => left("#sidebarToggle")).toBe(mac ? 14 : toggle);
  await say("leave-full-screen", false);
  await expect.poll(() => left("#sidebarToggle")).toBe(toggle);
});
