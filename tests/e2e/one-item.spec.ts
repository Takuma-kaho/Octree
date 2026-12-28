import type { Page } from "@playwright/test";
import {
  arrive,
  call,
  closeSettings,
  enterInbox,
  expect,
  get,
  launch,
  openSettings,
  row,
  shape,
  stateOf,
  test,
  waiting
} from "./app";

// 押した1回は、押したときに見ていた案件だけに効く（画面詳細設計 2-3）
const title = (page: Page) => page.locator(".itm-title");
const pager = (page: Page) => page.locator("#pager");
const D08 = "メモが1万件を超えると検索が遅い";

// 押したままにする（1回目のあとは、キーのリピートになる）
async function hold(page: Page, key: string, ms: number): Promise<void> {
  for (let at = 0; at < ms; at += 40) {
    await page.keyboard.down(key);
    await page.waitForTimeout(40);
  }
  await page.keyboard.up(key);
}

test("相談の欄の送るキーは、相談だけを送る。下書きのメールは送らない", async ({ page }) => {
  await enterInbox(page);
  await call(page, "set_setting", { changes: { send_key: "cmd_enter" } });
  await row(page, "itm_D04").click();
  await page.keyboard.press("a");
  await page.locator("[data-askin]").fill("何枚まで載せられる？");
  await page.keyboard.press("Meta+Enter");
  await expect.poll(async () => (await get(page, "itm_D04")).ask.turns.length).toBe(1);
  // 決めるときの間（0.16秒）を過ぎても、送られない
  await page.waitForTimeout(400);
  expect(await stateOf(page, "itm_D04")).toBe("needs_decision");
  // 下書きの中の ⌘↵ は、下書きを送る
  await page.locator("[data-draft]").click();
  await page.keyboard.press("Meta+Enter");
  await expect.poll(() => stateOf(page, "itm_D04")).not.toBe("needs_decision");
});

test("隠す理由の小窓は、開いたときの案件のもの。ほかへ移ると閉じる", async ({ page }) => {
  await enterInbox(page);
  const rules = async (): Promise<number> =>
    (await call<{ rules: unknown[] }>(page, "list_rules", {})).rules.length;
  const before = await rules();
  await row(page, "itm_D08").click();
  await page.keyboard.press("x");
  await page.locator("[data-whyin]").fill("通知は不要");
  await page.locator("#itemNext").click();
  await expect(title(page)).not.toHaveText(D08);
  await expect(page.locator(".itm-why")).toHaveCount(0);
  // 一覧で開いた小窓も、案件を開いたら閉じる
  await page.locator("#navBack").click();
  await row(page, "itm_D08").hover();
  await row(page, "itm_D08").locator('[data-act="hide"]').click();
  await expect(page.locator(".itm-why")).toBeVisible();
  await row(page, "itm_D02").click();
  await expect(title(page)).toBeVisible();
  await expect(page.locator(".itm-why")).toHaveCount(0);
  expect(await waiting(page)).toBe(15);
  expect(await rules()).toBe(before);
});

test("知らせと取り消しは、窓の中に1つだけ。Z は見えている知らせのものを戻す", async ({ page }) => {
  await enterInbox(page);
  await row(page, "itm_D08").click();
  await page.keyboard.press("e");
  await expect(title(page)).not.toHaveText(D08);
  await page.locator("#navBack").click();
  await row(page, "itm_D02").hover();
  await row(page, "itm_D02").locator('[data-act="done"]').click();
  await expect(row(page, "itm_D02")).toHaveCount(0);
  await row(page, "itm_D04").click();
  await expect(title(page)).toContainText("写真");
  await expect(page.locator(".itm-toast")).toHaveCount(1);
  await page.keyboard.press("z");
  await expect.poll(() => stateOf(page, "itm_D02")).toBe("needs_decision");
  expect(await stateOf(page, "itm_D08")).toBe("done");
  await expect(page.locator(".itm-toast")).toHaveCount(0);
  // もう取り消せるものはない
  await page.keyboard.press("z");
  await page.waitForTimeout(100);
  expect(await stateOf(page, "itm_D08")).toBe("done");
});

test("キーを押したままにしても、決める・片づけるは1回も続かない。移動だけが続く", async ({ page }) => {
  await enterInbox(page);
  await page.keyboard.press("j");
  await hold(page, "Enter", 700);
  await expect(page.locator("#item")).toBeVisible();
  await expect(pager(page)).toHaveText("1 / 15");
  expect(await waiting(page)).toBe(15);
  // 案件の画面で E を押したまま
  await hold(page, "e", 500);
  await expect(pager(page)).toHaveText("1 / 14");
  expect(await waiting(page)).toBe(14);
  // 次へは、押したままで動ける
  await hold(page, "j", 300);
  await expect(pager(page)).not.toHaveText("1 / 14");
  await page.locator("#navBack").click();
  await page.keyboard.press("k");
  await hold(page, "e", 500);
  expect(await waiting(page)).toBe(13);
});

test("話しているあいだにほかの案件へ移ると、録音をやめて、どこにも送らない", async ({ page }) => {
  await enterInbox(page);
  await row(page, "itm_D08").click();
  await page.keyboard.down(" ");
  await expect(page.locator(".voice-bar")).toBeVisible();
  await page.locator("#itemNext").click();
  await expect(title(page)).not.toHaveText(D08);
  await expect(page.locator(".voice-bar")).toHaveCount(0);
  await page.keyboard.up(" ");
  await page.waitForTimeout(200);
  expect(await waiting(page)).toBe(15);
});

test("続けて2回押しても、片づくのは1件だけ。間をあければ、次の案件にも効く", async ({ page }) => {
  await enterInbox(page);
  // 一覧の行のボタン
  await row(page, "itm_D08").hover();
  await row(page, "itm_D08").locator('[data-act="done"]').dblclick();
  await page.waitForTimeout(300);
  expect(await waiting(page)).toBe(14);
  await page.waitForTimeout(300);
  // 上の帯のボタン。2回目が、入れ替わったあとに届くとき
  await row(page, "itm_D02").click();
  await page.locator("#itemDone").dblclick({ delay: 60 });
  await page.waitForTimeout(200);
  expect(await waiting(page)).toBe(13);
  // キー。押したあとすぐに入れ替わる E と、少し見せてから入れ替わる Enter
  await page.waitForTimeout(300);
  await page.keyboard.press("e");
  await page.waitForTimeout(80);
  await page.keyboard.press("e");
  await page.waitForTimeout(250);
  expect(await waiting(page)).toBe(12);
  await page.keyboard.press("e");
  await expect.poll(() => waiting(page)).toBe(11);
  await page.keyboard.press("Escape");
  await page.locator(".ibx-row").first().click();
  await expect(pager(page)).toHaveText("1 / 11");
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await expect(pager(page)).toHaveText("1 / 10");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  expect(await waiting(page)).toBe(10);
});

test("送るのは画面に出ている下書きだけ。見ているあいだに変わったら、送らずに新しい文を出す", async ({
  app,
  page
}) => {
  await enterInbox(page);
  const draft = page.locator("[data-draft]");
  const outside = (body: string): Promise<unknown> => call(page, "save_draft", { item_id: "itm_D04", body });
  // 開いている途中で変わった
  await shape(app, { get_item: { wait: 300 } });
  await row(page, "itm_D04").click();
  await outside("開いている途中で変わった文");
  await expect(draft).toHaveText("開いている途中で変わった文");
  // 変わったことが画面に出る前に送ろうとした。カーソルが下書きにあっても同じ
  await draft.click();
  await outside("あとから変わった文\n2行目");
  await page.keyboard.press("Meta+Enter");
  await expect(draft).toHaveText("あとから変わった文\n2行目", { useInnerText: true });
  await page.waitForTimeout(500);
  expect(await stateOf(page, "itm_D04")).toBe("needs_decision");
  // 自分で直した文は、よそから変わっても残り、そのまま送られる
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("自分で直した文");
  await outside("よそで書かれた文");
  await page.waitForTimeout(350);
  await expect(draft).toHaveText("自分で直した文");
  await page.keyboard.press("Meta+Enter");
  await expect.poll(async () => (await get(page, "itm_D04")).decision?.reply_text).toBe("自分で直した文");
});

test("よそで片づいた案件は飛ばし、見ている案件はその場に残して、どうなったかを出す", async ({ page }) => {
  await enterInbox(page);
  const rows = page.locator(".ibx-row");
  const [second = "", third = "", fourth = ""] = (
    await rows.evaluateAll((L) => L.map((r) => (r as HTMLElement).dataset.id ?? ""))
  ).slice(1);
  const after = (await row(page, fourth).locator(".ibx-title").textContent()) ?? "";
  await row(page, second).click();
  await expect(pager(page)).toHaveText("2 / 15");
  const now = (await title(page).textContent()) ?? "";
  await call(page, "mark_done", { item_id: third });
  await expect(pager(page)).toHaveText("2 / 14");
  await page.keyboard.press("j");
  await expect(pager(page)).toHaveText("3 / 14");
  await expect(title(page)).toHaveText(after);
  await page.keyboard.press("k");
  await expect(title(page)).toHaveText(now);
  // 見ている案件が片づいた
  await call(page, "mark_done", { item_id: second });
  await expect(page.locator(".itm-pill.is-settled")).toHaveText("完了にしました");
  await expect(title(page)).toHaveText(now);
  await expect(page.locator(".itm-op, .itm-go, .itm-sendb")).toHaveCount(0);
  await expect(page.locator("#itemDone")).toBeDisabled();
  await page.keyboard.press("Enter");
  await page.keyboard.press("x");
  await expect(page.locator(".itm-why")).toHaveCount(0);
  await page.keyboard.press("j");
  await expect(pager(page)).toHaveText("2 / 13");
  expect(await waiting(page)).toBe(13);
});

test("開いている途中でほかを頼んだら、あとから頼んだ画面だけが出る", async ({ app, page }) => {
  await enterInbox(page);
  await shape(app, { get_item: { wait: 250 } });
  await row(page, "itm_D08").click();
  await page.keyboard.press("n");
  await page.waitForTimeout(500);
  await expect(page.locator("#newThreadView")).toBeVisible();
  await expect(page.locator("#item")).toBeHidden();
  // スレッドを開いている途中で、案件を頼んだ
  await page.locator("#navBack").click();
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, "itm_P01").click();
  await page.locator('.ibx-tab[data-tab="decide"]').click();
  await row(page, "itm_D08").click();
  await page.waitForTimeout(500);
  await expect(title(page)).toHaveText(D08);
  await expect(page.locator("#newThreadView")).toBeHidden();
});

test("前の問いが受けられるのを待つあいだに書いた次の問いは、欄に残る", async ({ app, page }) => {
  await enterInbox(page);
  await row(page, "itm_D11").click();
  await page.keyboard.press("a");
  await shape(app, { ask: { wait: 400 } });
  const field = page.locator("[data-askin]");
  await field.fill("ひとつめ");
  await page.keyboard.press("Enter");
  await page.keyboard.type("ふたつめ");
  await expect(page.locator(".ak-bub")).toHaveText("ひとつめ");
  await page.waitForTimeout(500);
  await expect(field).toHaveValue("ふたつめ");
});

test("待っている送信は、2件あっても出るのは1つ。「1 / 2」で替えられて、1件ずつ止められる", async ({
  page,
  dataDir
}) => {
  await enterInbox(page);
  await arrive(page, dataDir, 2);
  const front = page.locator(".snd-toast"),
    rest = page.locator(".snd-rest .row");
  await expect(front).toHaveCount(1);
  await expect(front.locator(".snd-n")).toHaveText("1 / 2");
  await expect(rest).toHaveCount(0);
  const first = await front.getAttribute("data-send");
  await front.locator(".snd-n").click();
  await expect(front.locator(".snd-n")).toHaveText("2 / 2");
  await expect(front).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath("one.png") });
  const second = await front.getAttribute("data-send");
  expect(second).not.toBe(first);
  await page.waitForTimeout(450); // 続けて押したものとして止められないように
  await front.locator(".snd-n").click();
  await expect(front).toHaveAttribute("data-send", first ?? "");

  // ほかの知らせや、理由の小窓が出ているあいだは、その下に1行だけ
  await row(page, "itm_D02").hover();
  await row(page, "itm_D02").locator('[data-act="done"]').click();
  await expect(page.locator(".itm-toast")).toContainText("完了にしました");
  await expect(rest).toHaveCount(1);
  await expect(rest).toContainText("佐藤 美咲");
  await expect(rest).toContainText(/0:[12]\d/);
  await expect(rest.locator(".snd-n")).toHaveText("1 / 2");
  await page.keyboard.press("z");
  await expect(row(page, "itm_D02")).toHaveCount(1);
  await expect(front).toHaveCount(1);
  await row(page, "itm_D02").hover();
  await row(page, "itm_D02").locator('[data-act="hide"]').click();
  await expect(rest).toHaveCount(1);
  await expect(page.locator("[data-iwhyin]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(front).toHaveCount(1);

  // 設定を重ねているあいだ、O は後ろで何も開かない。Z は、見えている送信を止める
  await openSettings(page, "general");
  await expect(page.locator(".toast-layer")).toHaveClass(/is-over/);
  await expect(front.locator("[data-sendopen]")).toBeHidden();
  await page.keyboard.press("o");
  await page.waitForTimeout(200);
  await expect(front).toHaveAttribute("data-send", first ?? "");
  await expect(page.locator("#item")).toBeHidden();
  // 続けて押しても、止まるのは見えていた1件だけ
  await page.keyboard.press("z");
  await expect(front).toHaveAttribute("data-send", second ?? "");
  await page.keyboard.press("z");
  await page.waitForTimeout(250);
  await expect(front).toHaveAttribute("data-send", second ?? "");
  await expect(rest).toHaveCount(0);
  await expect(front.locator(".snd-n")).toHaveCount(0);
  await closeSettings(page);
  await page.keyboard.press("o");
  await expect(title(page)).toHaveText("写真をもう1枚送りました");
  await expect(page.locator(".toast-layer > *")).toHaveCount(0);
});

test("キーの一覧や検索を重ねているあいだ、O と Z は後ろの案件に効かない", async ({ page }) => {
  await enterInbox(page);
  await row(page, "itm_D08").click();
  await page.keyboard.press("e");
  await expect(page.locator("[data-undo]")).toHaveCount(2);
  await page.keyboard.press("?");
  await expect(page.locator("#keys .box")).toBeVisible();
  await page.keyboard.press("o");
  await page.keyboard.press("z");
  await page.waitForTimeout(100);
  expect(await stateOf(page, "itm_D08")).toBe("done");
  await page.keyboard.press("Escape");
  await page.locator("#sideAddProject").click();
  await expect(page.locator('[data-pe-from="folder"]')).toBeFocused();
  await page.keyboard.press("e");
  await page.keyboard.press("o");
  await page.waitForTimeout(100);
  expect(await waiting(page)).toBe(14);
});

test("スレッドの返信、新しいスレッドの箱で選んだもの、直したばかりの下書きは、閉じても残る", async ({
  dataDir
}) => {
  let app = await launch(dataDir);
  let page = await app.firstWindow();
  await enterInbox(page);
  // スレッドの返信。戻って、もう一度開いても残る
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, "itm_P01").click();
  await expect(page.locator(".nt-title")).toBeVisible();
  await page.keyboard.press("r");
  await page.locator("[data-ntin]").fill("ボタンの色も見て");
  await page.locator("#navBack").click();
  await row(page, "itm_P01").click();
  await expect(page.locator(".nt-title")).toBeVisible();
  await page.keyboard.press("r");
  await expect.soft(page.locator("[data-ntin]")).toHaveValue("ボタンの色も見て");
  await page.locator("#navBack").click();
  // 新しいスレッドの箱
  await page.keyboard.press("n");
  await page.locator("[data-ntin]").fill("一覧を速くして");
  await page.locator("#newThreadView [data-ak-model]").click();
  await page.locator('#newThreadView [data-ak-tab="codex"]').click();
  await page.locator('#newThreadView [data-ak-pick="codex|GPT-5-Codex"]').click();
  await page.locator("#newThreadView [data-ak-model]").click();
  await page.locator('[data-ntmenu="proj"]').click();
  await page.locator('[data-ntset="proj|prj_02"]').click();
  await page.locator('[data-ntmenu="pri"]').click();
  await page.locator('[data-ntset="pri|urgent"]').click();
  await page.locator("#navBack").click();
  // 下書きを直して、すぐ閉じる
  await page.locator('.ibx-tab[data-tab="decide"]').click();
  await row(page, "itm_D04").click();
  await page.locator("[data-draft]").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("閉じる直前の文");
  await app.close();

  app = await launch(dataDir);
  page = await app.firstWindow();
  await expect(page.locator(".ibx-row").first()).toBeVisible();
  await expect.soft.poll(async () => (await get(page, "itm_D04")).draft?.body).toBe("閉じる直前の文");
  await page.keyboard.press("n");
  await expect(page.locator("[data-ntin]")).toHaveValue("一覧を速くして");
  await expect.soft(page.locator("#newThreadView .ak-trig .nm")).toHaveText("GPT-5-Codex");
  await expect.soft(page.locator('[data-ntmenu="proj"]')).toContainText("ミナト");
  await expect.soft(page.locator('[data-ntmenu="pri"]')).toContainText("緊急");
  await page.locator("#navBack").click();
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, "itm_P01").click();
  await expect(page.locator(".nt-title")).toBeVisible();
  await page.keyboard.press("r");
  await expect.soft(page.locator("[data-ntin]")).toHaveValue("ボタンの色も見て");
  // 送ったら消える（残っていなければ、ここから先は確かめられない）
  expect(test.info().errors).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(page.locator(".nt-you", { hasText: "ボタンの色も見て" })).toBeVisible();
  await page.keyboard.press("r");
  await expect(page.locator("[data-ntin]")).toHaveValue("");
  await app.close();
});

test("選んだボタンの名前は、スレッドの中でも画面の言葉で出る。開いただけでは「最近」は動かない", async ({
  page
}) => {
  await enterInbox(page);
  const recent = page.locator("#sideRecent .side-name");
  const before = await recent.allTextContents();
  await row(page, "itm_D08").click();
  await page.locator("#navBack").click();
  await page.waitForTimeout(200);
  await expect(recent).toHaveText(before);
  const { items } = await call<{ items: { id: string; title: string }[] }>(page, "get_overview", {});
  const invoice = items.find((x) => x.title === "先月分の請求書がまだ");
  await row(page, invoice?.id ?? "").click();
  await expect(title(page)).toHaveText("先月分の請求書がまだ");
  // 押した行と同じ場所に選択肢が出る。続けて押した2回目は受けないので、間を空ける（shell/press）
  await page.waitForTimeout(450);
  // 1つ目は、はじめから選ばれている。1回押すと決まる
  await page.locator(".itm-op.is-on").click();
  await expect(recent.first()).toHaveText("先月分の請求書がまだ");
  await recent.first().click();
  await expect(page.locator(".nt-you p")).toHaveText("下書きを作る");
});

test("途中で切れた選択肢だけ、乗せると全体が出る。OS の吹き出しは、どこにも付いていない", async ({
  page
}) => {
  await enterInbox(page);
  await row(page, "itm_D08").click();
  const [first, second] = [page.locator(".itm-op .nm").first(), page.locator(".itm-op .nm").nth(1)];
  const tip = page.locator(".fp-tip");
  const long = "とても長い選択肢の名前".repeat(12);
  await first.evaluate((e, text) => void (e.textContent = text), long);
  await first.hover();
  await expect(tip).toHaveText(long);
  // 全部見えているものには、出さない
  await second.hover();
  await expect(tip).toBeHidden();
  await expect(page.locator("#app [title]")).toHaveCount(0);
  await openSettings(page, "providers");
  await expect(page.locator("#app [title]")).toHaveCount(0);
});

test("Fast を選べないモデルでは切り替えを出さず、戻すと選んだままになる", async ({ page }) => {
  await enterInbox(page);
  await page.keyboard.press("n");
  const view = page.locator("#newThreadView"),
    trigger = view.locator("[data-ak-model]"),
    speed = view.locator("[data-ak-speed]");
  await trigger.click();
  await view.locator('[data-ak-tab="codex"]').click();
  await view.locator('[data-ak-pick="codex|GPT-5-Codex"]').click();
  await view.locator('[data-ak-speed="fast"]').click();
  await expect(trigger.locator(".ak-bolt")).toBeVisible();
  await view.locator('[data-ak-pick="codex|GPT-5-Codex mini"]').click();
  await expect(speed).toHaveCount(0);
  await expect(trigger.locator(".ak-bolt")).toHaveCount(0);
  await expect(view.locator("[data-ak-permbtn]")).toBeVisible();
  await view.locator('[data-ak-pick="codex|GPT-5-Codex"]').click();
  await expect(view.locator('[data-ak-speed="fast"]')).toHaveClass("is-on");
  await expect(trigger.locator(".ak-bolt")).toBeVisible();
});

test("＋ は File の1行だけで、画像もほかのファイルも付けられる", async ({ page }) => {
  await enterInbox(page);
  await page.keyboard.press("n");
  const view = page.locator("#newThreadView");
  await view.locator("[data-ak-attach]").click();
  await expect(view.locator('.ak-tray [role="menuitem"]')).toHaveCount(1);
  const chooser = page.waitForEvent("filechooser");
  await view.locator("[data-ak-addfile]").click();
  await (
    await chooser
  ).setFiles([
    { name: "memo.txt", mimeType: "text/plain", buffer: Buffer.from("memo") },
    { name: "shot.png", mimeType: "image/png", buffer: Buffer.from("png") }
  ]);
  await expect(view.locator(".ak-ref")).toContainText("memo.txt");
  await expect(view.locator(".ak-thumb")).toHaveAttribute("aria-label", "shot.png");
});
