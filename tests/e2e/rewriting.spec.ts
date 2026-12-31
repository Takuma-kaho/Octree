import type { Page } from "@playwright/test";
import {
  call,
  called,
  enterInbox,
  expect,
  get,
  give,
  openSettings,
  reads,
  row,
  sentTo,
  shape,
  stateOf,
  test
} from "./app";

// 答えを待つあいだに、書いたものを直した・打ちかえた・閉じたとき（画面詳細設計 2-6）
const MAIL = "itm_D04";
const FORM = "itm_D11";
const asking = (page: Page) => page.locator("[data-askin]");
const failure = (page: Page) => page.locator(".itm-toast", { hasText: "うまくいきませんでした" });
const turns = async (page: Page) => (await get(page, FORM)).ask.turns;
// 全部を選んで打ちかえる。欄は、いちども空にならない
async function retype(page: Page, text: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
}
type Kept = { id: string; text: string; enabled: boolean };
type World = {
  rules: Kept[];
  automations: Kept[];
  projects: { id: string; name: string }[];
  mcp_servers: { id: string; name: string }[];
};
const world = (page: Page): Promise<World> => call<World>(page, "get_overview", {});

test("文頭を直しても同じ文、全部を打ちかえたら別の文。画像はつけた順に送り、送り直しても1つ", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await row(page, FORM).click();
  await page.keyboard.press("a");
  await shape(app, { ask: { wait: 200 } });
  // 同じ言葉から打ちかえた文は、全部残る
  await asking(page).fill("はじめ");
  await page.keyboard.press("Enter");
  await retype(page, "はじめからもう一度");
  await expect.poll(async () => (await turns(page)).length).toBe(1);
  await page.waitForTimeout(300);
  await expect(asking(page)).toHaveValue("はじめからもう一度");
  // 文頭に足して消したら、もとの文のまま。送った文は欄から消える
  await asking(page).fill("続けて");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Home");
  await page.keyboard.type("x");
  await page.keyboard.press("Backspace");
  await expect(asking(page)).toHaveValue("");
  // 打ちかえてすぐ ⌘Z で戻したら、もとの文のまま
  await asking(page).fill("あとで");
  await page.keyboard.press("Enter");
  await retype(page, "べつの文");
  for (let i = 0; i < 4 && (await asking(page).inputValue()) !== "あとで"; i++)
    await page.keyboard.press("ControlOrMeta+z");
  await expect(asking(page)).toHaveValue("");
  // 打ちかえて、⌘Z で戻し、⇧⌘Z でやり直したら、また別の文。はじまりが同じでも、削らない
  await asking(page).fill("ab");
  await page.keyboard.press("Enter");
  await retype(page, "abXYZ");
  for (let i = 0; i < 6 && (await asking(page).inputValue()) !== "ab"; i++)
    await page.keyboard.press("ControlOrMeta+z");
  for (let i = 0; i < 6 && (await asking(page).inputValue()) !== "abXYZ"; i++)
    await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.waitForTimeout(500);
  await expect(asking(page)).toHaveValue("abXYZ");
  await asking(page).fill("");
  // 2枚目が先に読めて、答えも届かなかった
  await reads(page, { slow: { "one.png": 250 } });
  await shape(app, { ask: { lose: 1 } });
  await asking(page).fill("この2枚は？");
  await give(page, "[data-askin]", ["one.png"], "paste");
  await give(page, "[data-askin]", ["two.png"], "paste");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Home");
  await page.keyboard.type("x");
  await page.keyboard.press("Backspace");
  await expect(failure(page)).toBeVisible();
  // 消してから ⌘Z で戻した文も、送り直し
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(asking(page)).toHaveValue("この2枚は？");
  await page.keyboard.press("Enter");
  await expect(asking(page)).toHaveValue("");
  const all = await turns(page);
  expect(all.map((t) => t.question)).toEqual(["はじめ", "続けて", "あとで", "ab", "この2枚は？"]);
  expect(all[4]?.attachments.map((a) => a.name)).toEqual(["one.png", "two.png"]);
  // 答えが届かないまま新しい会話にして、同じ問いをもう一度送る
  await shape(app, { ask: { lose: 1 }, reset_ask: { wait: 300 } });
  await asking(page).fill("何枚まで？");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await turns(page)).length).toBe(6);
  await expect(failure(page)).toBeVisible();
  await page.locator("[data-ak-new]").click();
  await expect(page.locator(".itm-ask .ak-empty")).toBeVisible();
  await expect(asking(page)).toHaveValue("何枚まで？");
  await page.waitForTimeout(400); // 新しいチャットにしているところでは、まだ送らない
  await asking(page).focus();
  await page.keyboard.press("Enter");
  await expect(asking(page)).toHaveValue("");
  expect((await turns(page)).map((t) => t.question)).toEqual(["何枚まで？"]);
});

test("返信を送ったあとに開いたメニューは残る。画像だけの返信も、読み終わる前の Enter で送れる", async ({
  page,
  dataDir
}) => {
  await enterInbox(page);
  await row(page, FORM).click();
  await reads(page, { wait: 300, abort: "broken.png" });
  await page.keyboard.press("r");
  await page.locator("[data-replyin]").fill("このとおりに");
  await give(page, "[data-replyin]", ["one.png"], "paste");
  await page.keyboard.press("Enter");
  await page.locator(".itm-replywrap [data-ak-model]").click();
  const tab = page.locator('.itm-replywrap [data-ak-tab="codex"]');
  await tab.focus();
  await expect.poll(() => stateOf(page, FORM)).toBe("in_progress");
  await page.waitForTimeout(200);
  await expect(tab).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".itm-replywrap .ak-pop")).toHaveCount(0);
  await page.locator("#navBack").click();
  await row(page, MAIL).click();
  await expect(page.locator("[data-draft]")).toBeVisible();
  await page.keyboard.press("r");
  // 途中でやめさせられた読み込みは、失敗として終わる。次の画像は送れる
  await give(page, "[data-replyin]", ["broken.png"], "paste");
  await expect(page.locator(".itm-toast")).toContainText("broken.png");
  await give(page, "[data-replyin]", ["one.png"], "paste");
  // 送るキーを ⌘↵ にしていても同じ
  await page.keyboard.press("Meta+Enter");
  await expect.poll(() => stateOf(page, MAIL)).toBe("done");
  expect(sentTo(dataDir, MAIL)).toEqual([{ body: "", files: 1 }]);
});

test("返信の答えを待つあいだに、マイクを押したら移らない。足した画像が読めなければ、空の欄は閉じる", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await row(page, FORM).click();
  const box = page.locator(".itm-replywrap");
  await shape(app, { reply: { wait: 300 } });
  await page.keyboard.press("r");
  await page.locator("[data-replyin]").fill("このとおりに");
  await page.keyboard.press("Enter");
  await box.locator("[data-ak-mic]").click();
  await page.waitForTimeout(500);
  await expect(page.locator(".itm-title")).toHaveText("予約フォームの試作品");
  await expect(box.locator(".ak-comp")).toHaveClass(/is-rec/);
  await page.locator("#navBack").click();
  await row(page, "itm_D02").click();
  await reads(page, { wait: 500, abort: "two.png" });
  await page.keyboard.press("r");
  await page.locator("[data-replyin]").fill("このとおりに");
  await page.keyboard.press("Enter");
  await give(page, "[data-replyin]", ["two.png"], "paste");
  await expect(page.locator(".itm-toast")).toContainText("two.png");
  await expect(box).toHaveCount(0);
  await expect(page.locator(".itm-pill.is-settled")).toBeVisible();
});

test("話しているあいだに絵を大きくしたら、閉じてから Space を離しても送らない", async ({ app, page }) => {
  await enterInbox(page);
  await row(page, "itm_D02").click();
  await expect(page.locator("#item")).toBeVisible();
  const picture = page.locator("[data-zoom]").first();
  if (!(await picture.isVisible())) await page.locator("#item .itm-doc [data-pane]").first().click();
  await expect(picture).toBeVisible();
  await shape(app, {});
  await page.keyboard.down(" ");
  await expect(page.locator(".voice-bar")).toBeVisible();
  await picture.click();
  await expect(page.locator(".itm-zoom")).toBeVisible();
  await expect(page.locator(".voice-bar")).toHaveCount(0);
  await page.locator("[data-zoomclose]").click();
  await page.keyboard.up(" ");
  await page.waitForTimeout(200);
  expect(await called(app, "reply_by_voice")).toBe(0);
  expect(await stateOf(page, "itm_D02")).toBe("needs_decision");
});

test("設定：待つあいだに閉じても書き足した分は残り、全部を打ちかえたものは別のものになる", async ({
  app,
  page
}) => {
  await enterInbox(page);
  const before = await world(page);
  const added = async () => {
    const now = await world(page);
    return {
      rules: now.rules.filter((x) => !before.rules.some((y) => y.id === x.id)).map((x) => x.text),
      automations: now.automations.filter((x) => !before.automations.some((y) => y.id === x.id)),
      projects: now.projects.filter((x) => !before.projects.some((y) => y.id === x.id)).map((x) => x.name),
      servers: now.mcp_servers
        .filter((x) => !before.mcp_servers.some((y) => y.id === x.id))
        .map((x) => x.name)
    };
  };
  const auto = page.locator("[data-st-autoin]"),
    rule = page.locator("[data-st-rulein]"),
    dialog = page.locator(".st-dlg");
  await shape(app, {
    save_automation: { wait: 250 },
    save_rule: { wait: 250 },
    save_mcp: { wait: 250 },
    create_project: { wait: 250 }
  });
  await openSettings(page, "automations");
  // 残しているあいだに書き足して、Esc で一覧に戻った
  await page.locator("[data-st-newauto]").click();
  await auto.fill("朝のまとめ");
  await give(page, "[data-st-autoin]", ["one.png"], "paste");
  await expect(page.locator(".st-cmp .ak-thumb")).toHaveCount(1);
  await page.locator("[data-st-autosave]").click();
  await auto.focus();
  await page.keyboard.press("End");
  await page.keyboard.type("を短く");
  await page.keyboard.press("Escape");
  await expect(auto).toHaveCount(0);
  await page.waitForTimeout(400);
  // そのあいだに一覧で止めたものは、書きかけの続きを残しても、止めたまま
  await page.locator('[data-st-row^="auto"] [data-st-sw^="auto"]').first().click();
  await expect.poll(async () => (await added()).automations.map((x) => x.enabled)).toEqual([false]);
  await page.locator("[data-st-newauto]").click();
  await expect(auto).toHaveValue("朝のまとめを短く");
  await page.locator("[data-st-autosave]").click();
  await expect(auto).toHaveCount(0);
  const [made, ...others] = (await added()).automations;
  expect([made?.text, made?.enabled, others.length]).toEqual(["朝のまとめを短く", false, 0]);
  // 前からの画像だけを残して、文を消しても残せる
  await page.locator(`[data-st-row="auto${made?.id}"] [data-st-menu^="ax"]`).click();
  await page.locator('[data-st-act="edit"]').click();
  await auto.fill("");
  await page.locator("[data-st-autosave]").click();
  await expect(auto).toHaveCount(0);
  expect((await added()).automations.map((x) => x.text)).toEqual([""]);
  // 文、画像の順に全部消して書いたものは、別のもの
  await page.locator("[data-st-newauto]").click();
  await auto.fill("昼のまとめ");
  await give(page, "[data-st-autoin]", ["two.png"], "paste");
  await expect(page.locator(".st-cmp .ak-thumb")).toHaveCount(1);
  await page.locator("[data-st-autosave]").click();
  await auto.fill("");
  await page.locator("[data-st-unref]").click();
  await auto.fill("夜のまとめ");
  await page.waitForTimeout(400);
  await page.locator("[data-st-autosave]").click();
  await expect(auto).toHaveCount(0);
  expect((await added()).automations.map((x) => x.text).sort()).toEqual(
    ["", "夜のまとめ", "昼のまとめ"].sort()
  );
  // 決まり。文頭に足したら同じもの、同じ文でも打ちかえたら別のもの
  await page.locator('.st-toc [data-st-page="rules"]').click();
  await page.locator("[data-st-newrule]").first().click();
  await rule.fill("広告は出さない");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Home");
  await page.keyboard.type("夜の");
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  expect((await added()).rules).toEqual(["夜の広告は出さない"]);
  await page.locator("[data-st-newrule]").first().click();
  await rule.fill("通知は出さない");
  await page.keyboard.press("Enter");
  await retype(page, "通知は出さない");
  await page.waitForTimeout(400);
  await expect(rule).toHaveValue("通知は出さない");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  expect((await added()).rules.sort()).toEqual(["夜の広告は出さない", "通知は出さない", "通知は出さない"]);
  // MCP サーバー
  await page.locator('.st-toc [data-st-page="apps"]').click();
  await page.locator('[data-st-dlg="addApp"]').click();
  await page.locator('[data-st-dlg="addMcp"]').first().click();
  const name = page.locator('[data-st-f="name"]'),
    where = page.locator('[data-st-f="where"]');
  await name.fill("one");
  await where.fill("https://one.example.com/mcp");
  // しまった鍵の欄に残っているものは、数えない
  await page.locator('[data-st-auth="key"]').click();
  await page.locator('[data-st-f="secret"]').fill("demo-key");
  await page.locator('[data-st-auth="auto"]').click();
  await page.locator("[data-st-addmcp]").click();
  await name.fill("");
  await where.fill("");
  await name.fill("two");
  await where.fill("https://two.example.com/mcp");
  await page.waitForTimeout(400);
  await page.locator("[data-st-addmcp]").click();
  await expect(dialog).toHaveCount(0);
  expect((await added()).servers.sort()).toEqual(["one", "two"]);
  await page.keyboard.press("Escape");
  await expect(page.locator("#settings")).toBeHidden();
  // プロジェクト
  await page.locator("#sideAddProject").click();
  await page.locator('[data-pe-from="new"]').click();
  await page.locator('[data-pe-field="name"]').fill("ひとつめ");
  await page.keyboard.press("Enter");
  await retype(page, "ふたつめ");
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await expect(page.locator(".pe-dlg")).toHaveCount(0);
  expect((await added()).projects.sort()).toEqual(["ひとつめ", "ふたつめ"]);
  // 直しただけなら、できたものの続き
  await page.locator("#sideAddProject").click();
  await page.locator('[data-pe-from="new"]').click();
  await page.locator('[data-pe-field="name"]').fill("みっつめ");
  await page.keyboard.press("Enter");
  await page.keyboard.type("のメモ");
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await expect(page.locator(".pe-dlg")).toHaveCount(0);
  expect((await added()).projects.sort()).toEqual(["ひとつめ", "ふたつめ", "みっつめのメモ"]);
});

test("答えの届かなかった番号は、アプリを開き直して作るものには使わない", async ({ app, page }) => {
  await enterInbox(page);
  await shape(app, { save_rule: { lose: 1 } });
  const text = "広告は出さない",
    same = async (): Promise<Kept[]> => (await world(page)).rules.filter((x) => x.text === text);
  const write = async (): Promise<void> => {
    await openSettings(page, "rules");
    await page.locator("[data-st-newrule]").first().click();
    await page.locator("[data-st-rulein]").fill(text);
    await page.keyboard.press("Enter");
  };
  await write();
  await expect.poll(async () => (await same()).length).toBe(1);
  await expect(page.locator(".st-toast", { hasText: "うまくいきませんでした" })).toBeVisible();
  await page.reload();
  await expect(page.locator(".ibx-row").first()).toBeVisible();
  await call(page, "delete_rule", { rule_id: (await same())[0]?.id });
  await write();
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  expect(await same()).toHaveLength(1);
});

test("新しいスレッドでも、打ちかえて ⌘Z・⇧⌘Z をくり返した文は、先頭を削らずに残る", async ({ app, page }) => {
  await enterInbox(page);
  await page.keyboard.press("n");
  const box = page.locator("[data-ntin]");
  await shape(app, { start_thread: { wait: 1500 } });
  await box.fill("ab");
  await page.keyboard.press("Enter");
  await retype(page, "abXYZ");
  const until = async (keys: string, text: string): Promise<void> => {
    for (let i = 0; i < 8 && (await box.inputValue()) !== text; i++) await page.keyboard.press(keys);
    await expect(box).toHaveValue(text);
  };
  for (let i = 0; i < 2; i++) {
    await until("ControlOrMeta+z", "ab");
    await until("ControlOrMeta+Shift+z", "abXYZ");
  }
  await page.waitForTimeout(1800);
  await expect(box).toHaveValue("abXYZ");
});
