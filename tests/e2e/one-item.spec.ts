import type { ElectronApplication, Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { call, closeSettings, enterInbox, expect, launch, openSettings, row, test } from "./app";

// 押した1回は、押したときに見ていた案件だけに効く（画面詳細設計 2-3）
type Detail = {
  item: { state: string };
  draft: { body: string } | null;
  decision: { reply_text: string | null } | null;
  proposal: { options: { id: string }[] } | null;
  ask: { turns: { question: string }[] };
};
const get = (page: Page, item_id: string): Promise<Detail> => call<Detail>(page, "get_item", { item_id });
const stateOf = async (page: Page, id: string): Promise<string> => (await get(page, id)).item.state;
const title = (page: Page) => page.locator(".itm-title");
const pager = (page: Page) => page.locator("#pager");
const D08 = "メモが1万件を超えると検索が遅い";

// 判断待ちの数。裏に聞くので、画面がまちがえていても分かる
async function waiting(page: Page): Promise<number> {
  const { items } = await call<{ items: { state: string }[] }>(page, "get_overview", {});
  return items.filter((x) => x.state === "needs_decision").length;
}
// 答えが画面に届くのを遅らせる。答えは、頼まれたときに作る（そのあとの変わり方は入らない）
async function slow(app: ElectronApplication, ops: Record<string, number>): Promise<void> {
  await app.evaluate(({ ipcMain }, waits) => {
    type Handler = (event: unknown, name: string, ...rest: unknown[]) => unknown;
    const store = globalThis as unknown as { octreeCall?: Handler };
    const { _invokeHandlers: map } = ipcMain as unknown as { _invokeHandlers: Map<string, Handler> };
    const real = (store.octreeCall ??= map.get("octree:call"));
    if (!real) throw new Error("octree:call");
    ipcMain.removeHandler("octree:call");
    ipcMain.handle("octree:call", async (event, name: string, ...rest: unknown[]) => {
      const reply = await real(event, name, ...rest);
      await new Promise((done) => setTimeout(done, waits[name] ?? 0));
      return reply;
    });
  }, ops);
}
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
  await slow(app, { get_item: 300 });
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
  await page.keyboard.press("Meta+a");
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
  await slow(app, { get_item: 250 });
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
  await slow(app, { ask: 400 });
  const field = page.locator("[data-askin]");
  await field.fill("ひとつめ");
  await page.keyboard.press("Enter");
  await page.keyboard.type("ふたつめ");
  await expect(page.locator(".ak-bub")).toHaveText("ひとつめ");
  await page.waitForTimeout(500);
  await expect(field).toHaveValue("ふたつめ");
});

test("待っている送信は、2件あっても両方が見えて、1件ずつ止められる", async ({ dataDir }) => {
  // 返信を送ったあとに届く見本のメールを、2通にする（ふつうは1通だけ）
  let app = await launch(dataDir);
  let page = await app.firstWindow();
  await enterInbox(page);
  await call(page, "set_policy", {
    connector_id: "con_01",
    target: "佐藤 美咲",
    kind: "send_reply",
    level: "grace"
  });
  const { proposal } = await get(page, "itm_D04");
  await call(page, "decide", {
    item_id: "itm_D04",
    option_id: proposal?.options[0]?.id,
    draft_body: null
  });
  await app.close();
  const db = new DatabaseSync(join(dataDir, "app.db"));
  db.exec(`UPDATE outbound SET send_after=0;
    UPDATE effect_outbox SET available_at=0 WHERE kind='send_outbound';
    UPDATE effect_outbox SET available_at=1 WHERE kind='demo_arrival';
    INSERT INTO effect_outbox (id,op_id,kind,payload,available_at,status,created_at)
      SELECT 'eff_two',op_id,kind,payload,available_at,status,created_at FROM effect_outbox WHERE kind='demo_arrival'`);
  db.close();

  app = await launch(dataDir);
  page = await app.firstWindow();
  const front = page.locator(".snd-toast"),
    rest = page.locator(".snd-rest .row");
  await expect(front).toHaveCount(1);
  await expect(front.locator(".snd-n")).toHaveText("1 / 2");
  await expect(rest).toHaveCount(1);
  await expect(rest).toContainText("佐藤 美咲");
  await expect(rest).toContainText(/0:[12]\d/);

  // ほかの知らせや、理由の小窓が出ているあいだも、待っているものは全部見える
  await row(page, "itm_D02").hover();
  await row(page, "itm_D02").locator('[data-act="done"]').click();
  await expect(page.locator(".itm-toast")).toContainText("完了にしました");
  await expect(rest).toHaveCount(2);
  await page.keyboard.press("z");
  await expect(row(page, "itm_D02")).toHaveCount(1);
  await expect(front).toHaveCount(1);
  await row(page, "itm_D02").hover();
  await row(page, "itm_D02").locator('[data-act="hide"]').click();
  await expect(rest).toHaveCount(2);
  await expect(page.locator("[data-iwhyin]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(front).toHaveCount(1);

  // 設定を重ねているあいだ、O は後ろで何も開かない。Z は、見えている送信を止める
  const [first, second] = [await front.getAttribute("data-send"), await rest.getAttribute("data-send")];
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
  await app.close();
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
  await page.locator("[data-pe-color]").nth(1).click();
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
  await page.keyboard.press("Meta+a");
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
