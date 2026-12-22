import type { Page } from "@playwright/test";
import {
  arrive,
  call,
  called,
  edit,
  enterInbox,
  expect,
  get,
  hurry,
  itemsOf,
  openSettings,
  row,
  shape,
  stateOf,
  test
} from "./app";

// 送るものは、画面に出ているとおりに、1回だけ送る（画面詳細設計 1-2）
const field = (page: Page) => page.locator("[data-ntin]");
const said = async (page: Page, id: string, text: string): Promise<number> =>
  (await get(page, id)).messages.filter((m) => m.author_kind === "user" && m.body === text).length;
async function openThread(page: Page, id: string): Promise<void> {
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, id).click();
  await expect(page.locator(".nt-title")).toBeVisible();
  await page.keyboard.press("r");
  await expect(field(page)).toBeFocused();
}
// ファイルを読むのに時間がかかる（または読めない）ことにする。names に当たるものだけ
const reads = (page: Page, how: { wait?: number; fail?: string }): Promise<void> =>
  page.evaluate(({ wait = 0, fail = "" }) => {
    type Read = (this: FileReader, blob: Blob) => void;
    const proto = FileReader.prototype,
      kept = window as unknown as { read?: Read };
    const real = (kept.read ??= Reflect.get<FileReader, "readAsDataURL">(proto, "readAsDataURL"));
    proto.readAsDataURL = function (blob) {
      setTimeout(() => {
        if (fail && blob instanceof File && blob.name === fail)
          this.onerror?.(new ProgressEvent("error") as ProgressEvent<FileReader>);
        else real.call(this, blob);
      }, wait);
    };
  }, how);
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
// how：paste は貼りつけ、drop は落とす
const give = (page: Page, selector: string, names: string[], how: "drop" | "paste" = "drop"): Promise<void> =>
  page.locator(selector).evaluate(
    (at, { names, png, how }) => {
      const data = new DataTransfer();
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      for (const name of names)
        data.items.add(new File([bytes], name, { type: `image/${name.split(".").pop() ?? ""}` }));
      at.dispatchEvent(
        how === "drop"
          ? new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data })
          : new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data })
      );
    },
    { names, png: PNG, how }
  );

test("送る選択肢のない案件の下書きも、「送る」と ⌘↵ で、画面に出ている文を送る", async ({ app, page }) => {
  await enterInbox(page);
  await shape(app, {});
  for (const [item_id, how] of [
    ["itm_D08", "click"],
    ["itm_W02", "key"]
  ] as const) {
    await call(page, "save_draft", { item_id, body: "はじめの下書き" });
    await row(page, item_id).click();
    await expect(page.locator("[data-draft]")).toHaveText("はじめの下書き");
    if (how === "click") await page.locator(".itm-sendb").click();
    else {
      // 画面で直した文が送られる
      await page.locator("[data-draft]").click();
      await page.keyboard.press("Meta+a");
      await page.keyboard.type("直した文");
      await page.keyboard.press("Meta+Enter");
    }
    await expect.poll(() => stateOf(page, item_id)).toBe("done");
    expect((await get(page, item_id)).decision?.reply_text).toBe(
      how === "click" ? "はじめの下書き" : "直した文"
    );
    await page.locator("#navBack").click();
  }
  expect([await called(app, "reply"), await called(app, "decide")]).toEqual([2, 0]);
});

test("送ったあとに画面を新しくできなくても、送れなかったことにはしない", async ({ app, page }) => {
  await enterInbox(page);
  await openThread(page, "itm_P01");
  await shape(app, { get_item: { fail: 99 } });
  await field(page).fill("文字も大きくして");
  await page.keyboard.press("Enter");
  await expect(page.locator(".nt-you", { hasText: "文字も大きくして" })).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  await expect(page.locator(".itm-toast", { hasText: "うまくいきませんでした" })).toHaveCount(0);
  await page.keyboard.press("r");
  await expect(field(page)).toHaveValue("");
  await page.locator("#navBack").click();
  // 新しいスレッド。開けなくても、始まったことが分かって、一覧にある
  await page.keyboard.press("n");
  await field(page).fill("メモの検索を速くして");
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-toast")).toContainText("Claude Code で始めました");
  await expect(page.locator(".ibx-row", { hasText: "メモの検索を速くする" })).toHaveCount(1);
  await page.keyboard.press("n");
  await expect(field(page)).toHaveValue("");
  expect(await called(app, "reply_thread")).toBe(1);
  expect(await called(app, "start_thread")).toBe(1);
  await shape(app, {});
  expect(await said(page, "itm_P01", "文字も大きくして")).toBe(1);
});

test("答えが届かなくて送り直しても、2回は送られない。続けて同じ文を送れば、別に送られる", async ({
  app,
  page,
  dataDir
}) => {
  await enterInbox(page);
  const toast = page.locator(".itm-toast", { hasText: "うまくいきませんでした" });
  // スレッドの返信
  await openThread(page, "itm_P01");
  await shape(app, { reply_thread: { lose: 1 }, start_thread: { lose: 1 }, ask: { lose: 1 } });
  await field(page).fill("続けて");
  await page.keyboard.press("Enter");
  await expect(toast).toBeVisible();
  await expect(field(page)).toHaveValue("続けて");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveCount(0);
  expect(await said(page, "itm_P01", "続けて")).toBe(1);
  await page.keyboard.press("r");
  await field(page).fill("続けて");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveCount(0);
  expect(await said(page, "itm_P01", "続けて")).toBe(2);
  await page.locator("#navBack").click();
  // 新しいスレッド。窓を開き直してから送り直しても同じ
  await page.keyboard.press("n");
  await field(page).fill("一覧を速くして");
  await page.keyboard.press("Enter");
  await expect(toast).toBeVisible();
  await page.reload();
  await page.locator(".ibx-row").first().waitFor();
  await page.keyboard.press("n");
  await expect(field(page)).toHaveValue("一覧を速くして");
  await page.keyboard.press("Enter");
  await expect(page.locator(".nt-title")).toHaveText("一覧を速くする");
  expect((await itemsOf(page)).filter((x) => x.title === "一覧を速くする")).toHaveLength(1);
  await page.locator("#navBack").click();
  await page.locator('.ibx-tab[data-tab="decide"]').click();
  // 相談。送り直すあいだに答えが出ていても、考え中に戻らない
  await row(page, "itm_D11").click();
  await page.keyboard.press("a");
  await page.locator("[data-askin]").fill("電話番号はなぜ要る？");
  await page.keyboard.press("Enter");
  await expect(toast).toBeVisible();
  hurry(dataDir);
  await expect(page.locator("[data-ak-use]")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("[data-askin]")).toHaveValue("電話番号はなぜ要る？");
  await page.locator("[data-askin]").press("Enter");
  await expect(page.locator("[data-askin]")).toHaveValue("");
  await expect(page.locator(".itm-ask .ak-think")).toHaveCount(0);
  expect((await get(page, "itm_D11")).ask.turns.map((t) => t.state)).toEqual(["done"]);
});

test("読んでいる途中のファイルを待ってから送る。GIF はファイルとして付く", async ({ app, page }) => {
  await enterInbox(page);
  await reads(page, { wait: 550 });
  const files = async (id: string): Promise<string[]> =>
    (await get(page, id)).messages.flatMap((m) => m.attachments.map((a) => a.name));
  // スレッドの返信、新しいスレッド
  await openThread(page, "itm_P01");
  await field(page).fill("この画像のとおりに");
  await give(page, "#newThreadView [data-ak-comp]", ["one.png"]);
  await page.keyboard.press("Enter");
  await expect.poll(() => files("itm_P01")).toEqual(["one.png"]);
  await expect(field(page)).toHaveCount(0);
  await page.locator("#navBack").click();
  await page.keyboard.press("n");
  await give(page, "#newThreadView [data-ak-comp]", ["move.gif"]);
  await expect(page.locator(".ak-ref.is-art", { hasText: "move.gif" })).toBeVisible();
  await expect(page.locator(".ak-thumb")).toHaveCount(0);
  await field(page).fill("この動きにして");
  await give(page, "#newThreadView [data-ak-comp]", ["two.png"]);
  await page.keyboard.press("Enter");
  await expect(page.locator(".nt-title")).toBeVisible();
  const { id = "" } = (await itemsOf(page)).find((x) => x.title.startsWith("この動き")) ?? {};
  expect(await files(id)).toEqual(["move.gif", "two.png"]);
  // 相談（ファイルだけ）、案件の返信
  await page.locator("#navBack").click();
  await page.locator('.ibx-tab[data-tab="decide"]').click();
  await row(page, "itm_D11").click();
  await page.keyboard.press("a");
  await expect(page.locator("[data-askin]")).toBeFocused();
  await give(page, ".itm-ask [data-ak-comp]", ["three.png"]);
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await get(page, "itm_D11")).ask.turns.flatMap((t) => t.attachments.map((a) => a.name)))
    .toEqual(["three.png"]);
  await page.locator("[data-closeask]").click();
  await page.keyboard.press("r");
  await page.locator("[data-replyin]").fill("この画像のとおりに");
  await give(page, ".itm-replywrap [data-ak-comp]", ["four.png"]);
  await page.keyboard.press("Enter");
  await expect.poll(() => files("itm_D11")).toEqual(["four.png"]);
  // 自動の作業
  await openSettings(page, "automations");
  await page.locator("[data-st-newauto]").click();
  await page.locator("[data-st-autoin]").fill("毎朝まとめて");
  await shape(app, {});
  await give(page, "[data-st-autoin]", ["five.png"], "paste");
  await page.locator("[data-st-autosave]").click();
  await expect.poll(() => called(app, "save_automation")).toBe(1);
  const { automations } = await call<{ automations: { text: string; attachments: { name: string }[] }[] }>(
    page,
    "get_overview",
    {}
  );
  expect(automations.find((a) => a.text === "毎朝まとめて")?.attachments.map((a) => a.name)).toEqual([
    "five.png"
  ]);
});

test("ファイルを読めなければ、送らずに、文とほかのファイルを残して知らせる", async ({ app, page }) => {
  await enterInbox(page);
  await openThread(page, "itm_P01");
  await field(page).fill("この画像のとおりに");
  await shape(app, {});
  await reads(page, { wait: 200, fail: "broken.png" });
  await give(page, "#newThreadView [data-ak-comp]", ["good.png", "broken.png"]);
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-toast")).toContainText("broken.png");
  await expect(page.locator(".ak-thumb")).toHaveCount(1);
  await expect(field(page)).toHaveValue("この画像のとおりに");
  await page.waitForTimeout(150);
  expect(await called(app, "reply_thread")).toBe(0);
  // もう一度押せば、残ったものを送る
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveCount(0);
  expect(await called(app, "reply_thread")).toBe(1);
});

test("貼りつけた画像の住所は、外す・送る・捨てると手放す。見えているあいだは残す", async ({ page }) => {
  await enterInbox(page);
  await page.evaluate(() => {
    const live = new Set<string>();
    Object.assign(window, { live });
    const make = URL.createObjectURL.bind(URL),
      drop = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (x) => {
      const url = make(x);
      live.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      // まだ画面に出ているのに手放した
      if (document.querySelector(`[style*="${url}"]`)) throw new Error("still shown");
      live.delete(url);
      drop(url);
    };
  });
  const live = (): Promise<number> =>
    page.evaluate(() => (window as unknown as { live: Set<string> }).live.size);
  const thumbs = page.locator(".ak-thumb:visible");
  // 案件の返信。ほかへ移っても、書きかけにあるあいだは残る
  await row(page, "itm_D11").click();
  await page.keyboard.press("r");
  await give(page, "[data-replyin]", ["one.png", "two.png"], "paste");
  await expect(thumbs).toHaveCount(2);
  await expect(page.locator("[data-replyin]")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.locator("#itemNext").click();
  await page.waitForTimeout(500);
  expect(await live()).toBe(2);
  await page.locator("#itemPrev").click();
  await expect(page.locator(".itm-title")).toHaveText("予約フォームの試作品");
  await page.keyboard.press("r");
  await expect(thumbs).toHaveCount(2);
  await page.locator(".itm-replywrap [data-ak-unref]").first().click();
  await expect.poll(live).toBe(1);
  await page.locator("[data-replyin]").press("Enter");
  await expect.poll(live).toBe(0);
  // 自動の作業を、書きかけのまま閉じたら残り、やめたら手放す
  await openSettings(page, "automations");
  await page.locator("[data-st-newauto]").click();
  await give(page, "[data-st-autoin]", ["three.png"], "paste");
  await expect(thumbs).toHaveCount(1);
  await page.locator("[data-st-autoback]").click();
  await page.waitForTimeout(400);
  expect(await live()).toBe(1);
  await page.locator("[data-st-newauto]").click();
  await expect(thumbs).toHaveCount(1);
  await page.locator("[data-st-autocancel]").click();
  await expect.poll(live).toBe(0);
});

test("待っている送信は3件でも全部見え、30秒たつと1件目だけが送られて、次の件が前に出る", async ({
  page,
  dataDir
}) => {
  await enterInbox(page);
  await arrive(page, dataDir, 3);
  const front = page.locator(".snd-toast"),
    rest = page.locator(".snd-rest .row");
  await expect(front.locator(".snd-n")).toHaveText("1 / 3");
  await expect(rest).toHaveCount(2);
  const ids = async (): Promise<string[]> =>
    (
      await call<{ waiting_sends: { item_id: string; send_at: number }[] }>(page, "get_overview", {})
    ).waiting_sends
      .toSorted((a, b) => a.send_at - b.send_at)
      .map((s) => s.item_id);
  // 1件目の残りを2秒、2件目を20秒にして、画面を開き直す。ここからは本当に時間が過ぎるのを待つ
  const [first = "", second = ""] = await ids();
  const at = Date.now();
  edit(
    dataDir,
    [
      [first, at + 2000],
      [second, at + 20_000]
    ]
      .map(
        ([
          id,
          time
        ]) => `UPDATE effect_outbox SET available_at=${time} WHERE kind='send_outbound' AND status='pending'
          AND json_extract(payload,'$.outbound_id')=(SELECT id FROM outbound WHERE item_id='${id}');
        UPDATE outbound SET send_after=${time} WHERE item_id='${id}';`
      )
      .join("\n")
  );
  await page.reload();
  await expect(front.locator(".snd-n")).toHaveText("1 / 3");
  const key = await front.getAttribute("data-send");
  await expect(front.locator("[data-sendin]")).toHaveText("0:01");
  expect(await stateOf(page, first)).toBe("in_progress");
  await expect(front.locator(".snd-n")).toHaveText("1 / 2");
  await expect(front).not.toHaveAttribute("data-send", key ?? "");
  await expect(front.locator("[data-sendin]")).toHaveText(/^0:1[678]$/);
  await expect(rest).toHaveCount(1);
  await expect.poll(() => stateOf(page, first)).toBe("done");
  expect(await ids()).toHaveLength(2);
  expect(await stateOf(page, second)).toBe("in_progress");
});
