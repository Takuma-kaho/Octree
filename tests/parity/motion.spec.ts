import { expect, test } from "@playwright/test";
import { disposeSharedPrototype, launchAppSide, launchParityPair } from "./harness";
import { knownDifferencesForScene } from "./known-differences";
import { compareMotion, motionsOf, watchMotion } from "./motion";
import { ALL_PARITY_GROUPS, enterCleanInbox, row, type ParityGroup } from "./scenes";

// 画像の見比べにはない、続けて操作したときの動き（決めると裏からできごとが届き、画面が描き直される）
const ACTING_GROUP: ParityGroup = {
  name: "続けて操作する（決める・取り消す・前後へ移る・返信・相談のやり直し・一覧に戻る）",
  setup: enterCleanInbox,
  scenes: [
    { id: "act-open", run: (page) => page.locator(row("D11")).click() },
    { id: "act-decide", run: (page) => page.keyboard.press("1") },
    { id: "act-undo", run: (page) => page.keyboard.press("z") },
    { id: "act-next", run: (page) => page.keyboard.press("j") },
    { id: "act-previous", run: (page) => page.keyboard.press("k") },
    { id: "act-finish", run: (page) => page.keyboard.press("e") },
    { id: "act-back", run: (page) => page.keyboard.press("Escape") },
    {
      id: "act-reply",
      run: async (page) => {
        await page.locator(row("D01")).click();
        await page.keyboard.press("r");
        await page.locator("[data-replyin]").fill("テストも足して");
        await page.locator(".itm-replywrap [data-ak-send]").click();
        await page.locator(".itm-toast").waitFor({ state: "visible" });
      }
    },
    {
      id: "act-ask",
      run: async (page) => {
        await page.keyboard.press("a");
        await page.locator("[data-ak-chip]").first().click();
        await page.locator(".ak-ai .ak-acts").first().waitFor({ state: "visible", timeout: 15_000 });
      }
    },
    {
      id: "act-ask-again",
      run: async (page) => {
        await page.locator("[data-ak-retry]").click();
        await page.locator(".ak-ai .t-think").waitFor({ state: "visible" });
        await page.locator(".ak-ai .ak-acts").first().waitFor({ state: "visible", timeout: 15_000 });
      }
    },
    {
      id: "act-thread-reply",
      run: async (page) => {
        await page.locator("#navBack").click();
        await page.locator('.ibx-tab[data-tab="progress"]').click();
        await page.locator(row("P01")).click();
        await page.locator("[data-ntdock]").click();
        await page.locator("[data-ntin]").fill("ボタンの色も見て");
        await page.locator("#newThreadView [data-ak-send]").click();
        await page.locator(".nt-you", { hasText: "ボタンの色も見て" }).waitFor({ state: "visible" });
      }
    }
  ]
};

test.describe("試作品とアプリの動きの一致", () => {
  test.afterAll(async () => {
    await disposeSharedPrototype();
  });

  test("ふつうに開いた窓は、画面の倍率のまま映り、動きも止まっていない", async () => {
    const side = await launchAppSide({ moving: true });
    try {
      const scale = await side.electron.evaluate(({ BrowserWindow, screen }) => {
        const [win] = BrowserWindow.getAllWindows();
        return win && screen.getDisplayMatching(win.getBounds()).scaleFactor;
      });
      const shown = await side.page.evaluate(() => ({
        scale: devicePixelRatio,
        still: matchMedia("(prefers-reduced-motion: reduce)").matches
      }));
      expect(shown).toEqual({ scale, still: false });
    } finally {
      await side.close();
    }
  });

  for (const group of [...ALL_PARITY_GROUPS, ACTING_GROUP]) {
    test(group.name, async () => {
      const pair = await launchParityPair({ moving: true });
      try {
        await pair.runBoth(async (page) => {
          await watchMotion(page);
          await page.reload({ waitUntil: "load" });
          await motionsOf(page, group.setup ?? (() => Promise.resolve()));
        });
        for (const scene of group.scenes) {
          await test.step(scene.id, async () => {
            const proto = await motionsOf(pair.proto.page, scene.run);
            const app = await motionsOf(pair.app.page, scene.run);
            const known = knownDifferencesForScene(scene.id),
              dropped = known.flatMap((k) => k.droppedMotions ?? []),
              added = known.flatMap((k) => k.addedMotions ?? []);
            expect.soft(compareMotion(proto, app, dropped, added), scene.id).toEqual([]);
          });
        }
      } finally {
        await pair.close();
      }
    });
  }
});
