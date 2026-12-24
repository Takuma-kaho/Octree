import type { Page } from "@playwright/test";
import { enterInbox, expect, openSettings, row, sentTo, shape, called, stateOf, test, waiting } from "./app";

// キーは、いちばん手前にあるものだけが受ける（画面詳細設計 2-3）
const MOVES = [
  "j",
  "k",
  "ArrowDown",
  "Enter",
  "Meta+Enter",
  "e",
  "x",
  "a",
  "r",
  "n",
  "1",
  "?",
  "Meta+k",
  "Meta+,"
];
const MAIL = "itm_D04";

// 後ろの画面に効くはずのキーを全部押しても、何も変わらない
async function nothing(page: Page, keys = MOVES): Promise<void> {
  const look = () =>
    page.evaluate(() => [
      ...["#item", "#inbox", "#newThreadView", "#settings", "#search", "#keys", "#tour", "#welcome"].map(
        (id) => (document.querySelector(id) as HTMLElement).hidden
      ),
      document.querySelector("#pageTitle")?.textContent,
      document.querySelectorAll(".itm-why, [data-replyin], .voice-bar, .itm-toast [data-undo]").length,
      document.querySelector(".ibx-row.is-sel")?.getAttribute("data-id") ?? null
    ]);
  const before = [await look(), await waiting(page)];
  for (const key of keys) await page.keyboard.press(key);
  // 決めるときの間（0.16秒）を過ぎてから見る
  await page.waitForTimeout(250);
  expect([await look(), await waiting(page)]).toEqual(before);
}

test("任せる範囲のメニューで Enter を押すと、選ぶだけ。メールは送らない", async ({ page }) => {
  await enterInbox(page);
  await row(page, MAIL).click();
  await page.locator(".snd-chip").click();
  await page.locator('[data-sendset="grace"]').click();
  await expect(page.locator(".snd-chip")).toContainText("30秒後に送る");
  await page.locator(".snd-chip").click();
  // 選ばずに押したキーは、後ろに届かない
  await nothing(page);
  const first = page.locator('[data-sendset="human_first"]');
  for (let i = 0; i < 4 && !(await first.evaluate((b) => b === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".snd-chip")).toContainText("先に聞く");
  await page.waitForTimeout(250);
  expect(await stateOf(page, MAIL)).toBe("needs_decision");
  // メニューが閉じたら、またこの画面に効く
  await page.keyboard.press("Meta+Enter");
  await expect.poll(() => stateOf(page, MAIL)).not.toBe("needs_decision");
});

test("案件の画面で何かを重ねているあいだ、どのキーも後ろに届かない", async ({ page }) => {
  await enterInbox(page);
  await row(page, MAIL).click();
  const menu = page.locator(".ak-menu:visible, .ak-pop:visible");
  // ⋯、題の下の優先度
  for (const button of ["#itemMore", "[data-primenu]"]) {
    await page.locator(button).click();
    await expect(menu).toHaveCount(1);
    await nothing(page);
    await expect(menu).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }
  // キーの一覧（? は一覧を閉じるので除く）。フォーカスが下書きに残っていても同じ
  await page.locator("[data-draft]").click();
  await page.locator("#keysOpen").click();
  await expect(page.locator("#keys .box")).toBeVisible();
  await page.locator("[data-draft]").evaluate((t: HTMLElement) => t.focus());
  await nothing(
    page,
    MOVES.filter((k) => k !== "?")
  );
  await expect(page.locator("[data-draft]")).toContainText("写真ありがとうございます");
  await page.keyboard.press("Escape");
  // 検索（文字は検索の欄に入る）、設定、理由の小窓
  await page.keyboard.press("Meta+k");
  await expect(page.locator("#searchInput")).toBeFocused();
  await nothing(page, ["e", "x", "Meta+,", "?"]);
  await page.keyboard.press("Escape");
  await openSettings(page, "general");
  await nothing(page);
  await page.keyboard.press("Escape");
  await expect(page.locator("#settings")).toBeHidden();
  await page.keyboard.press("x");
  await expect(page.locator("[data-whyin]")).toBeFocused();
  await page.locator("[data-whycancel]").focus();
  await nothing(
    page,
    MOVES.filter((k) => k !== "Enter")
  );
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-why")).toHaveCount(0);
  expect(await stateOf(page, MAIL)).toBe("needs_decision");
});

test("一覧のメニューとプロジェクトの小窓を開いているあいだも、行は動かない", async ({ page }) => {
  await enterInbox(page);
  await page.keyboard.press("j");
  await page.locator("#viewOptions").click();
  await nothing(page);
  await page.keyboard.press("Escape");
  await row(page, "itm_D08").hover();
  await row(page, "itm_D08").locator('[data-act="pri"]').click();
  await nothing(page);
  await page.keyboard.press("Escape");
  await page.locator('[data-nav="project"]').first().click({ button: "right" });
  await expect(page.locator(".pe-layer > *")).toHaveCount(1);
  // メニューの行にいるので、Enter はその行を押す
  await nothing(
    page,
    MOVES.filter((k) => !k.endsWith("Enter") && !k.startsWith("Arrow"))
  );
  await page.keyboard.press("Escape");
  await expect(page.locator(".pe-layer > *")).toHaveCount(0);
});

test("フォーカスのあるボタンの Enter は、そのボタンだけを押す", async ({ page }) => {
  await enterInbox(page);
  await row(page, MAIL).click();
  await page.locator(".itm-dock [data-reply]").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-replyin]")).toBeFocused();
  await page.waitForTimeout(250);
  expect(await stateOf(page, MAIL)).toBe("needs_decision");
  await page.keyboard.press("Escape");
  // 一覧でも、選んでいる行は開かない
  await page.keyboard.press("Escape");
  await page.keyboard.press("j");
  await page.locator('.ibx-tab[data-tab="done"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('.ibx-tab[data-tab="done"]')).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#item")).toBeHidden();
  await expect(page.locator("#newThreadView")).toBeHidden();
  // マウスで押したボタンには残らない。次の Enter は、選んだ行を開く
  await page.locator('.ibx-tab[data-tab="decide"]').click();
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await expect(page.locator("#pager")).toHaveText("1 / 15");
  await page.locator("#itemNext").click();
  await expect(page.locator("#pager")).toHaveText("2 / 15");
  await page.waitForTimeout(200);
  await page.keyboard.press("Enter");
  await expect(page.locator("#pager")).toHaveText("2 / 14");
});

test("話しているあいだに検索や設定を重ねたら、閉じてから Space を離しても送らない", async ({ page }) => {
  await enterInbox(page);
  await row(page, MAIL).click();
  // 開く前に押した Space は、一覧のもの。遅い機械でも、開いてから押す
  await expect(page.locator("#item")).toBeVisible();
  // 重ねたときに、もうやめている。閉じてから離しても同じ
  for (const [open, at] of [
    ["Meta+k", "#search"],
    ["Meta+,", "#settings"]
  ] as const) {
    await page.keyboard.down(" ");
    await expect(page.locator(".voice-bar")).toBeVisible();
    await page.keyboard.press(open);
    await expect(page.locator(at)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(at)).toBeHidden();
    await expect(page.locator(".voice-bar")).toHaveCount(0);
    await page.keyboard.up(" ");
  }
  await page.keyboard.down(" ");
  await expect(page.locator(".voice-bar")).toBeVisible();
  await page.keyboard.press("Meta+k");
  await expect(page.locator("#searchInput")).toBeFocused();
  await page.keyboard.up(" ");
  await page.waitForTimeout(250);
  await expect(page.locator(".voice-bar")).toHaveCount(0);
  expect(await stateOf(page, MAIL)).toBe("needs_decision");
});

test("はじめて開いたときの画面の後ろで、案件は片づかない", async ({ page }) => {
  await page.locator(".tr-skipall").click();
  await expect(page.locator("#welcome")).toBeVisible();
  await nothing(
    page,
    MOVES.filter((k) => !k.endsWith("Enter"))
  );
  await page.keyboard.press("j");
  await page.keyboard.press("e");
  await page.waitForTimeout(200);
  expect(await waiting(page)).toBe(15);
  // フォーカスのあるボタンの Enter は、Inbox へは進まない
  await page.locator('[data-wl-app="gmail"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#settings")).toBeVisible();
  await expect(page.locator("#welcome")).toBeVisible();
});

test("サインインが終わって描き直しても、フォーカスは残る。Enter で Inbox へは進まない", async ({ page }) => {
  await page.locator(".tr-skipall").click();
  await page.locator("[data-wl-in]").first().click();
  await page.locator('[data-wl-app="gmail"]').focus();
  await expect(page.locator("[data-wl-in]")).toHaveCount(0);
  await expect(page.locator(".wl-ok")).toHaveCount(2);
  await expect(page.locator('[data-wl-app="gmail"]')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#settings")).toBeVisible();
  await expect(page.locator("#welcome")).toBeVisible();
});

test("マウスで開いたキーの一覧は、はじめの ? で閉じる。設定は、閉じたあとの Enter で開き直さない", async ({
  page
}) => {
  await enterInbox(page);
  await page.locator("#keysOpen").click();
  await expect(page.locator("#keys .box")).toBeVisible();
  await page.keyboard.press("?");
  await expect(page.locator("#keys")).toBeHidden();
  await page.locator('[data-nav="settings"]').click();
  await expect(page.locator("#settings")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#settings")).toBeHidden();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  await expect(page.locator("#settings")).toBeHidden();
});

test("はじめての練習の後ろで、案件は片づかない", async ({ page }) => {
  await expect(page.locator("#tour")).toBeVisible();
  await nothing(
    page,
    MOVES.filter((k) => k !== "Enter")
  );
  await page.keyboard.press("j");
  await page.keyboard.press("e");
  await page.waitForTimeout(200);
  expect(await waiting(page)).toBe(15);
});

test("＋ のトレイを開いているあいだは送らない。@ のあとに書き続けたら、トレイは閉じる", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await shape(app, {});
  await row(page, "itm_D11").click();
  for (const [open, field] of [
    ["r", "[data-replyin]"],
    ["a", "[data-askin]"]
  ] as const) {
    await page.keyboard.press(open);
    await expect(page.locator(field)).toBeFocused();
    await page.keyboard.type("hinata@");
    await expect(page.locator(".ak-tray")).toHaveCount(1);
    await expect(page.locator(field)).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Meta+Enter");
    await page.waitForTimeout(100);
    await expect(page.locator(field)).toHaveValue("hinata@");
    await page.keyboard.type("example.com");
    await expect(page.locator(".ak-tray")).toHaveCount(0);
    await expect(page.locator(field)).toHaveValue("hinata@example.com");
    await expect(page.locator(field)).toBeFocused();
    await page.keyboard.press("Escape");
  }
  expect((await called(app, "reply")) + (await called(app, "ask"))).toBe(0);
});

test("日本語の変換を確定する Enter では、どの欄からも送らない", async ({ app, page }) => {
  // 変換中の Enter。keydown のあとに確定（compositionend）が届く
  const convert = (selector: string): Promise<void> =>
    page.locator(selector).evaluate((t: HTMLElement) => {
      t.focus();
      t.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      for (const init of [{ isComposing: true }, { keyCode: 229 }])
        t.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init })
        );
      t.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "変換" }));
    });
  await enterInbox(page);
  await shape(app, {});
  const at = async (selector: string, text = "変換"): Promise<void> => {
    await page.locator(selector).fill(text);
    await convert(selector);
    await page.waitForTimeout(80);
    await expect(page.locator(selector), selector).toBeVisible();
  };
  // 返信、相談、理由
  await row(page, "itm_D08").click();
  await page.keyboard.press("r");
  await at("[data-replyin]");
  await page.keyboard.press("Escape");
  await page.keyboard.press("a");
  await at("[data-askin]");
  await page.keyboard.press("Escape");
  await page.keyboard.press("x");
  await at("[data-whyin]");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // 差分の行へのコメント
  await row(page, "itm_D01").click();
  await page.locator('#item .itm-doc [data-pane="0"]').click();
  await page
    .locator(".dif-ln", { has: page.locator("[data-difcm]") })
    .first()
    .hover();
  await page.locator("[data-difcm]").first().click();
  await at("[data-difin]");
  await page.keyboard.press("Escape");
  await page.locator("#navBack").click();
  // スレッドの返信、新しいスレッド
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, "itm_P01").click();
  await page.locator("[data-ntdock]").click();
  await at("[data-ntin]");
  await page.locator("#navBack").click();
  await page.keyboard.press("n");
  await at("[data-ntin]");
  await page.locator("#navBack").click();
  // 検索、プロジェクトの名前
  await page.keyboard.press("Meta+k");
  await at("#searchInput", "請求書");
  await page.keyboard.press("Escape");
  await page.locator("#sideAddProject").click();
  await page.locator('[data-pe-from="new"]').click();
  await at('[data-pe-field="name"]');
  await page.keyboard.press("Escape");
  await page.locator('[data-nav="project"]').first().click({ button: "right" });
  await page.locator('[data-pe-act="name"]').click();
  await at("[data-pe-name]");
  await page.keyboard.press("Escape");
  // 決まり、つなぐ鍵、設定の検索
  await openSettings(page, "rules");
  await page.locator("[data-st-newrule]").first().click();
  await at("[data-st-rulein]");
  await page.keyboard.press("Escape");
  await page.locator('.st-toc [data-st-page="apps"]').click();
  await page.locator('[data-st-dlg="addApp"]').click();
  await page.locator('[data-st-connect="gmail"]').click();
  await page.locator('[data-st-key="0"]').fill("a@example.com");
  await page.locator('[data-st-key="1"]').fill("abcd efgh");
  await convert('[data-st-key="1"]');
  // つなぎはじめるのは 0.9秒あと。押した直後の形と、そのあとの回数の両方を見る
  await expect(page.locator("[data-st-keyok]")).toBeEnabled();
  await expect(page.locator(".st-dlg .ak-think")).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(await called(app, "connect")).toBe(0);
  await page.locator(".st-dlg-h [data-st-dlgclose]").click();
  await page.locator("[data-st-q]").fill("言語");
  await convert("[data-st-q]");
  await expect(page.locator(".st-res")).toBeVisible();
  for (const op of [
    "reply",
    "ask",
    "hide",
    "reply_thread",
    "start_thread",
    "create_project",
    "update_project"
  ])
    expect(await called(app, op), op).toBe(0);
  for (const op of ["save_rule", "connect", "decide", "mark_done"]) expect(await called(app, op), op).toBe(0);
});

test("S で、選んでいる行と開いているスレッドの作業を止める・続ける", async ({ app, page }) => {
  await enterInbox(page);
  await shape(app, {});
  const [stop, go] = [() => called(app, "stop_run"), () => called(app, "resume_run")];
  // 判断待ちの行には、止めるボタンがない
  await page.keyboard.press("j");
  await page.keyboard.press("s");
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  // まだどの行も選んでいない
  await page.keyboard.press("s");
  const ids = await page
    .locator(".ibx-row")
    .evaluateAll((rows) => rows.map((r) => r.getAttribute("data-id")));
  const pick = async (id: string): Promise<void> => {
    for (let i = 0; i < ids.length; i++) await page.keyboard.press("k");
    for (let i = 0; i < ids.indexOf(id); i++) await page.keyboard.press("j");
    await expect(row(page, id)).toHaveClass(/is-sel/);
  };
  // 順番待ちにも、ボタンがない
  await pick("itm_P03");
  await page.keyboard.press("s");
  await page.waitForTimeout(100);
  expect([await stop(), await go()]).toEqual([0, 0]);
  await pick("itm_P01");
  const halt = row(page, "itm_P01").locator('[data-act="halt"]');
  await expect(halt).toHaveAttribute("aria-label", "止める");
  // 行のボタンには、案内を出さない
  await row(page, "itm_P01").hover();
  await halt.hover();
  await page.waitForTimeout(500);
  await expect(page.locator(".itm-tipf")).toBeHidden();
  await expect(halt).not.toHaveAttribute("title");
  await page.keyboard.press("s");
  await expect(row(page, "itm_P01").locator(".ibx-work")).toHaveClass(/is-stopped/);
  await expect(halt).toHaveAttribute("aria-label", "続ける");
  await page.keyboard.press("s");
  await expect(row(page, "itm_P01").locator(".ibx-work")).not.toHaveClass(/is-stopped/);
  expect([await stop(), await go()]).toEqual([1, 1]);

  // スレッド
  await page.keyboard.press("Enter");
  const button = page.locator("#newThreadView [data-nthalt]");
  // 案内は、判断待ちの丸いボタンと同じ吹き出し
  const tip = page.locator(".itm-tipf");
  await page.locator("[data-ntdock]").hover();
  await expect(tip).toHaveText("返信R");
  await button.hover();
  await expect(tip).toHaveText("止めるS");
  await expect(button).toHaveAttribute("data-tip", "Stop|S");
  await page.keyboard.press("s");
  await expect(button).toHaveAttribute("data-tip", "Continue|S");
  expect(await stop()).toBe(2);
  // メニューを開いているあいだと、書いているあいだは効かない
  await page.locator('#newThreadView [data-ntmenu="pri"]').click();
  await page.keyboard.press("s");
  await page.keyboard.press("Escape");
  await page.keyboard.press("r");
  await page.keyboard.type("s");
  await expect(page.locator("[data-ntin]")).toHaveValue("s");
  expect(await go()).toBe(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("s");
  await expect(button).toHaveAttribute("data-tip", "Stop|S");
  expect(await go()).toBe(2);
});

test("相談の止めるボタンには、キーを出さない", async ({ page }) => {
  await enterInbox(page);
  await row(page, "itm_D01").click();
  await page.keyboard.press("a");
  await page.keyboard.type("どこが変わる？");
  await page.keyboard.press("Enter");
  const halt = page.locator("[data-ak-halt]");
  await expect(halt).toHaveAttribute("aria-label", "止める");
  expect(await halt.getAttribute("data-tip")).toBeNull();
});

test("押したボタンが消えたら、続けて押した ↵ は後ろの画面に届かない", async ({ page, dataDir }) => {
  await enterInbox(page);
  const waits = async (id: string): Promise<void> => {
    await page.waitForTimeout(200);
    expect(await stateOf(page, id)).toBe("needs_decision");
  };
  const twice = async (selector: string): Promise<void> => {
    await page.locator(selector).first().focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
  };
  await row(page, "itm_D04").click();
  await page.locator("[data-primenu]").click();
  await twice('#item [data-setpri="low"]');
  await waits("itm_D04");
  await page.locator("#itemMore").click();
  await page.locator('[data-mm="proj"]').click();
  await twice('[data-setproj="prj_01"]');
  await waits("itm_D04");
  expect(sentTo(dataDir, "itm_D04")).toEqual([]);
  await page.locator("#navBack").click();
  await row(page, "itm_D01").click();
  await page.locator('#item .itm-doc [data-pane="0"]').click();
  await twice("[data-closepane]");
  await waits("itm_D01");
  await page.keyboard.press("a");
  await twice("[data-closeask]");
  await waits("itm_D01");
});
