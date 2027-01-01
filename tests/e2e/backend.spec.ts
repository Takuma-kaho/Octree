import type { Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import {
  arrive,
  call,
  called,
  closeSettings,
  enterInbox,
  expect,
  get,
  hurry,
  launch,
  openSettings,
  row,
  shape,
  test
} from "./app";

// 試作品にあった障害と、裏とつないだことで守りたいこと（画面詳細設計 1-2）
async function setLevel(page: Page, level: string): Promise<void> {
  await row(page, "itm_D04").click();
  await page.locator(".snd-chip").click();
  await page.locator(`[data-sendset="${level}"]`).click();
  await expect(page.locator(".snd-menu")).toHaveCount(0);
}
async function connectGmail(page: Page): Promise<void> {
  await page.locator('[data-st-connect="gmail"]').click();
  await page.locator('[data-st-key="0"]').fill("me@example.com");
  await page.locator('[data-st-key="1"]').fill("abcd efgh ijkl mnop");
  await page.locator("[data-st-keyok]").click();
  await expect(page.locator(".st-dlg")).toHaveCount(0);
}

test("送る段階は、案件が届いたアカウントだけに効く", async ({ page, problems }) => {
  await enterInbox(page);
  await openSettings(page, "apps");
  await page.locator('[data-st-another="gmail"]').click();
  await connectGmail(page);
  await closeSettings(page);
  await setLevel(page, "grace");
  // 残ったのは、案件が届いたアカウントの、選んだ段階だけ
  const { connector_id } = (await get(page, "itm_D04")).item;
  const { connectors, policies } = await call<{
    connectors: { id: string; service: string }[];
    policies: { connector_id: string; target: string | null; kind: string; level: string }[];
  }>(page, "get_overview", {});
  expect(connectors.filter((c) => c.service === "gmail")).toHaveLength(2);
  expect(policies.filter((p) => p.target === "佐藤 美咲" && p.kind === "send_reply")).toEqual([
    expect.objectContaining({ connector_id, level: "grace" })
  ]);
  expect(connector_id).toBe("con_01");

  await openSettings(page, "apps");
  const gmail = page.locator('.st-mi[data-st-app]:has([class*="src-gmail"])');
  await expect(gmail).toHaveCount(2);
  await gmail.nth(0).click();
  await expect(page.locator(".st-md-detail")).toContainText("佐藤 美咲");
  await gmail.nth(1).click();
  await expect(page.locator(".st-md-detail")).toContainText("hinata@personal.example");
  await expect(page.locator(".st-md-detail")).not.toContainText("佐藤 美咲");
  expect(problems).toEqual([]);
});

test("30秒待っているあいだに「先に聞く」へ戻すと、送らずに下書きつきで判断待ちへ戻る", async ({
  page,
  dataDir
}) => {
  await enterInbox(page);
  await arrive(page, dataDir);
  await expect(page.locator("[data-sendin]")).toHaveText(/^0:[23]\d$/);
  // 待っているあいだは、どの一覧にも出さない
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await expect(page.locator(".ibx-row", { hasText: "写真をもう1枚送りました" })).toHaveCount(0);

  await openSettings(page, "apps");
  await page.locator('.st-md-detail [data-st-menu^="snd-"]').click();
  await page.locator('[data-st-pick$="|human_first"]').click();
  await expect(page.locator(".snd-toast")).toHaveCount(0);
  await closeSettings(page);
  await page.locator('.ibx-tab[data-tab="decide"]').click();
  await page.locator(".ibx-row", { hasText: "写真をもう1枚送りました" }).click();
  await expect(page.locator("[data-draft]")).toContainText("トップの2枚目に入れて");
});

test("待っている送信は、O で送らずに開く", async ({ page, dataDir }) => {
  await enterInbox(page);
  await arrive(page, dataDir);
  await page.keyboard.press("o");
  await expect(page.locator(".itm-title")).toHaveText("写真をもう1枚送りました");
  await expect(page.locator(".snd-toast")).toHaveCount(0);
});

test("半角カナの「ｱﾌﾟﾘ」で「アプリ」が見つかり、当たったところに印が付く", async ({ page }) => {
  await enterInbox(page);
  await page.keyboard.press("Meta+k");
  await page.locator("#searchInput").fill("ｱﾌﾟﾘ");
  await expect(page.locator(".sr-row", { hasText: "アプリのアイコンを作り直した" })).toBeVisible();
  const marks = await page.locator("#searchBody mark").allTextContents();
  expect(marks.length).toBeGreaterThan(0);
  expect(new Set(marks)).toEqual(new Set(["アプリ"]));
});

test("検索は、あとから打った言葉の結果だけを出す", async ({ app, page }) => {
  await enterInbox(page);
  await page.keyboard.press("Meta+k");
  const input = page.locator("#searchInput");
  // 先に打った言葉の答えが、あとから届く
  await shape(app, { search: { waits: [500, 0] } });
  await input.fill("写真");
  await input.fill("請求書");
  const first = page.locator(".sr-row").first();
  await expect(first).toContainText("先月分の請求書がまだ");
  await page.waitForTimeout(600);
  await expect(first).toContainText("先月分の請求書がまだ");
  await expect(page.locator(".sr-row", { hasText: "写真" })).toHaveCount(0);
  await input.fill("");
  await input.fill("写真");
  await input.fill("請求書");
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-title")).toHaveText("先月分の請求書がまだ");
});

test("自分で作ったプロジェクト・フォルダ・別のコピー・はじめのモデルが、新しいスレッドに渡る", async ({
  app,
  page,
  problems
}) => {
  const paths = ["/Users/demo/notes", "/Users/demo/notes-api"];
  await app.evaluate(({ dialog }, list) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [list.shift() ?? ""] });
  }, paths);
  await enterInbox(page);
  // 設定のモデルを変えておく
  await openSettings(page, "threads");
  await page.locator("[data-ak-model]").click();
  await page.locator('[data-ak-tab="codex"]').click();
  await page.locator('[data-ak-pick="codex|GPT-5-Codex"]').click();
  await closeSettings(page);

  await page.locator("#sideAddProject").click();
  await page.locator('[data-pe-from="folder"]').click();
  await page.locator('[data-nav="project"]', { hasText: "notes" }).click({ button: "right" });
  await page.locator('[data-pe-act="folder"]').click();
  await page.locator("[data-pe-addf]").click();
  await expect(page.locator(".pe-folder")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.locator('[data-nav="project"]', { hasText: "notes" }).click({ button: "right" });
  await page.locator('[data-pe-act="name"]').click();
  await page.locator("[data-pe-name]").fill("ノート");
  await page.keyboard.press("Enter");
  await expect(page.locator("#sideProjects")).toContainText("ノート");

  await page.keyboard.press("n");
  await expect(page.locator("#newThreadView .ak-trig .nm")).toHaveText("GPT-5-Codex");
  await page.locator('[data-ntmenu="proj"]').click();
  await page.locator("[data-ntset]", { hasText: "ノート" }).click();
  await expect(page.locator(".nt-hero")).toBeVisible();
  await page.locator('[data-ntmenu="folder"]').click();
  await page.locator("[data-ntset]", { hasText: "notes-api" }).click();
  await page.locator('[data-ntmenu="folder"]').click();
  await page.locator('[data-ntset="copy|toggle"]').click();
  await page.locator("[data-ntin]").fill("一覧を速くして");
  await page.locator("#newThreadView [data-ak-send]").click();
  await expect(page.locator(".nt-title")).toHaveText("一覧を速くする");
  const { items } = await call<{ items: { id: string; title: string }[] }>(page, "list_items", {
    state: "in_progress",
    project_id: null,
    cursor: null
  });
  const { run } = await get(page, items.find((x) => x.title === "一覧を速くする")?.id ?? "");
  expect(run).toMatchObject({ folder_path: "/Users/demo/notes-api", separate_copy: false });
  expect(run?.choice.model).toBe("GPT-5-Codex");
  expect(problems).toEqual([]);
});

test("名前に書いた HTML は、どこに出ても文字のまま", async ({ dataDir }) => {
  const evil = `"><img src=x onerror="window.hacked=1">`;
  // 人の名前は画面からは変えられないので、いちど開いてできたデータを書きかえる
  let app = await launch(dataDir);
  await (await app.firstWindow()).locator(".tr-card").waitFor();
  await app.close();
  const db = new DatabaseSync(join(dataDir, "app.db"));
  db.prepare("UPDATE items SET sender_name=? WHERE id='itm_D04'").run(evil);
  db.prepare("UPDATE messages SET author_name=?, author_address=?, author_color=? WHERE id='msg_D04_1'").run(
    evil,
    evil,
    `red" onclick="window.hacked=1`
  );
  db.prepare(`UPDATE messages SET "to"=?, send_label=? WHERE id='msg_D04_2'`).run(evil, evil);
  db.prepare("UPDATE projects SET name=?, color=? WHERE id='prj_02'").run(evil, `red" onclick="x`);
  db.prepare("UPDATE mcp_servers SET name=? WHERE id='mcp_01'").run(evil);
  db.prepare("UPDATE client_apps SET name=? WHERE id='cli_01'").run(evil);
  db.prepare("UPDATE rules SET text=? WHERE id='lrn_01'").run(evil);
  db.close();

  app = await launch(dataDir);
  const page = await app.firstWindow();
  const clean = async (where: string): Promise<void> => {
    const found = await page.evaluate(() => ({
      images: document.querySelectorAll('img[src="x"]').length,
      handlers: document.querySelectorAll("[onclick], [onerror]").length,
      hacked: "hacked" in window
    }));
    expect(found, where).toEqual({ images: 0, handlers: 0, hacked: false });
  };
  await enterInbox(page);
  await expect(page.locator("#sideProjects")).toContainText("<img");
  await clean("Inbox");
  await row(page, "itm_D04").click();
  await expect(page.locator(".itm-draft .to")).toContainText("<img");
  await page.locator(".snd-chip").click();
  await page.locator('[data-sendset="grace"]').click();
  await clean("案件");
  await page.locator("#itemMore").click();
  await page.locator('[data-mm="proj"]').click();
  await clean("プロジェクトのメニュー");
  await page.keyboard.press("Escape");
  await page.keyboard.press("n");
  await page.locator('[data-ntmenu="proj"]').click();
  await clean("新しいスレッド");
  await page.keyboard.press("Escape");
  for (const at of ["providers", "rules", "projects", "apps"]) {
    await openSettings(page, at);
    await clean(`設定の ${at}`);
    if (at === "providers") {
      await page.locator('[data-st-prov="outside"]').click();
      await expect(page.locator('[data-st-row="cl-cli_01"]')).toContainText("<img");
      await clean("外から使う");
    }
    if (at === "apps") {
      await page.locator('.st-md-detail [data-st-menu^="snd-"]').click();
      await page.locator('[data-st-pick$="|direct"]').click();
      await expect(page.locator('.st-md-detail [data-st-menu^="snd-"]')).toContainText("すぐに送る");
      // 名前に何が入っていても、MCP サーバーのスイッチが動く
      await page.locator('[data-st-app="mcp_01"]').click();
      await clean("MCP サーバー");
      const on = page.locator('.st-md-detail [data-st-sw="mcp-mcp_01"]');
      await on.click();
      await expect(on).toHaveAttribute("aria-checked", "false");
    }
    await closeSettings(page);
  }
  await page.locator('[data-nav="project"][data-id="prj_02"]').click({ button: "right" });
  await clean("プロジェクトのメニュー（右クリック）");
  await page.locator('[data-pe-act="folder"]').click();
  await clean("プロジェクトの小窓");
  await app.close();
});

test("外したアカウントをつなぎ直すと、その名前が出る。鍵のリンクはブラウザで開く", async ({ app, page }) => {
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openExternal = (url) => Promise.resolve(void opened.push(url));
  });
  const opened = (): Promise<string[]> =>
    app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
  await enterInbox(page);
  await openSettings(page, "apps");
  for (const [service, url] of [
    ["gmail", "https://myaccount.google.com/apppasswords"],
    ["x", "https://console.x.com/"]
  ] as const) {
    await page.locator('[data-st-dlg="addApp"]').click();
    await page.locator(`[data-st-connect="${service}"]`).click();
    await page.locator("[data-st-keylink]").click();
    await expect.poll(opened).toContain(url);
    await page.locator(".st-dlg-h [data-st-dlgclose]").click();
  }

  await page.locator('[data-st-app="con_01"]').click();
  await page.locator('[data-st-off="con_01"]').click();
  await page.locator("[data-cf-ok]").click();
  await expect(page.locator('[data-st-app="con_01"]')).toHaveCount(0);
  await page.locator('[data-st-dlg="addApp"]').click();
  await connectGmail(page);
  await expect(page.locator(".st-md-detail .acct")).toHaveText("cafe@minato.example");
  await expect(page.locator("#settings")).not.toContainText("undefined");
});

test("同じ相手の優先度を2回変えると、次からどうなるかを知らせる。取り消すと、ルールも消える", async ({
  page
}) => {
  await enterInbox(page);
  const item_id = "itm_D04";
  const rules = async (): Promise<number> =>
    (await call<{ rules: unknown[] }>(page, "list_rules", {})).rules.length;
  const before = await rules();
  await call(page, "set_priority", { item_id, priority: "low" });
  await call(page, "set_priority", { item_id, priority: "medium" });
  await row(page, item_id).click();
  await page.locator("[data-primenu]").click();
  await expect(page.locator(".pri-note")).toHaveCount(0);
  await page.locator('#item [data-setpri="low"]').click();
  await expect(page.locator(".itm-toast b")).toHaveText("佐藤 美咲さんは、次から「低」で届きます");
  expect(await rules()).toBe(before + 1);
  await page.keyboard.press("z");
  await expect(page.locator(".itm-toast")).toHaveCount(0);
  await expect(page.locator("[data-primenu]")).toHaveText("中");
  expect(await rules()).toBe(before);
});

test("中身からルールを覚えた知らせは、ほかの知らせのあとに出る。Z で、ルールだけが消える", async ({
  app,
  page
}) => {
  await enterInbox(page);
  const item_id = "itm_D04";
  const make = async (): Promise<string> =>
    (
      await call<{ rule: { id: string } }>(page, "save_rule", {
        id: null,
        text: "「本番の不具合」は「高」",
        enabled: true
      })
    ).rule.id;
  let rule_id = await make();
  const has = async (): Promise<boolean> =>
    (await call<{ rules: { id: string }[] }>(page, "list_rules", {})).rules.some((r) => r.id === rule_id);
  const learned = (): Promise<void> =>
    app.evaluate(
      ({ BrowserWindow }, rule_id) =>
        BrowserWindow.getAllWindows()[0]!.webContents.send("octree:event", {
          type: "rule.learned",
          rule_id,
          topic: "本番の不具合",
          priority: "high"
        }),
      rule_id
    );
  expect(await has()).toBe(true);
  await row(page, item_id).click();
  await page.locator("[data-primenu]").click();
  await page.locator('#item [data-setpri="low"]').click();
  const toast = page.locator(".itm-toast");
  await expect(toast).toContainText("優先度：低");
  await learned();
  await page.waitForTimeout(600);
  await expect(toast).toContainText("優先度：低");
  await expect(toast.locator("b")).toHaveText("「本番の不具合」は、次から「高」になります", {
    timeout: 8000
  });
  await expect(toast).toContainText("ルールを覚えました");
  await page.keyboard.press("z");
  await expect(toast).toHaveCount(0);
  expect(await has()).toBe(false);
  await expect(page.locator("[data-primenu]")).toHaveText("低");
  // 消したルールと、待つあいだに止めたルールのことは、知らせない
  await learned();
  rule_id = await make();
  await call(page, "save_rule", { id: rule_id, text: "「本番の不具合」は「高」", enabled: false });
  await learned();
  await page.waitForTimeout(600);
  await expect(toast).toHaveCount(0);
});

test("理由を書いて隠したあとに取り消すと、覚えた決まりも消える", async ({ page }) => {
  await enterInbox(page);
  const rules = async (): Promise<string[]> =>
    (await call<{ rules: { text: string }[] }>(page, "list_rules", {})).rules.map((r) => r.text);
  await row(page, "itm_D08").click();
  await page.keyboard.press("x");
  await page.locator("[data-whyin]").fill("通知は不要");
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-toast")).toContainText("次から似たものも隠します");
  expect(await rules()).toContain("通知は不要");
  await page.keyboard.press("z");
  await expect(page.locator(".itm-title")).toHaveText("メモが1万件を超えると検索が遅い");
  expect(await rules()).not.toContain("通知は不要");
  await openSettings(page, "rules");
  await expect(page.locator(".st-doc")).not.toContainText("通知は不要");
});

test("断られたら、案件はその場に残り、理由が出る", async ({ app, page }) => {
  await enterInbox(page);
  await call(page, "sign_out_engine", { engine_id: "agt_01" });
  await row(page, "itm_D11").click();
  await page.keyboard.press("Enter");
  await expect(page.locator(".itm-toast")).toContainText("Claude Code にサインインしていません");
  await expect(page.locator(".itm-title")).toHaveText("予約フォームの試作品");
  await expect(page.locator("#pager")).toHaveText("7 / 15");
  await call(page, "sign_in_engine", { engine_id: "agt_01" });
  // 2回続けて押しても、決めるのは1件だけ。裏が2回目を断るからではなく、画面が1回しか頼まない
  await shape(app, { decide: { wait: 150 } });
  await page.locator(".itm-op.is-on").dblclick();
  await expect(page.locator("#pager")).toHaveText("7 / 14");
  await page.waitForTimeout(300);
  await expect(page.locator("[data-undo]")).toHaveCount(2);
  expect(await called(app, "decide")).toBe(1);
  expect((await get(page, "itm_D12")).item.state).toBe("needs_decision");
});

test("裏のできごとは、開いているメニュー、書いている文、カーソルを壊さない", async ({ page }) => {
  await enterInbox(page);
  await row(page, "itm_D08").hover();
  await row(page, "itm_D08").locator('[data-act="pri"]').click();
  await call(page, "mark_unread", { item_id: "itm_D05" });
  await expect(row(page, "itm_D05")).toHaveClass(/is-unread/);
  await expect(page.locator(".ibx-prilayer .ak-menu")).toBeVisible();
  await page.keyboard.press("Escape");

  await row(page, "itm_D02").click();
  await page.keyboard.press("r");
  const reply = page.locator("[data-replyin]");
  await reply.fill("もう少し明るく");
  await reply.evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(2, 4));
  await call(page, "set_priority", { item_id: "itm_D02", priority: "urgent" });
  await expect(page.locator(".itm-pri")).toContainText("緊急");
  expect(
    await reply.evaluate((t: HTMLTextAreaElement) => [
      t.value,
      t.selectionStart,
      t.selectionEnd,
      document.activeElement === t
    ])
  ).toEqual(["もう少し明るく", 2, 4, true]);

  // 設定の選ぶ箱も、開いたまま
  await page.keyboard.press("Escape");
  await openSettings(page, "general");
  await page.locator('[data-st-sw="notify"]').click();
  await page.locator('[data-st-menu="notify"]').click();
  await call(page, "set_setting", { changes: { sound: false } });
  await expect(page.locator('[data-st-sw="sound"]')).toHaveAttribute("aria-checked", "false");
  await expect(page.locator('[data-st-pick="notify|urgent"]')).toBeVisible();
  await expect(page.locator('[data-st-pick="notify|off"]')).toHaveCount(0);
});

test("相談の答えを途中で止めると、見えていたところまでが残り、続きから出る", async ({ page, dataDir }) => {
  await enterInbox(page);
  await row(page, "itm_D11").click();
  await page.keyboard.press("a");
  await page.locator("[data-ak-chip]").nth(1).click();
  await page.locator(".itm-ask .ak-think").waitFor();
  hurry(dataDir);
  await expect(page.locator(".ak-md .t-stream-w.is-in").nth(8)).toBeVisible({ timeout: 10_000 });
  await page.locator("[data-ak-halt]").click();
  await expect(page.locator(".ak-cut")).toBeVisible();
  const shown = (await page.locator(".ak-md").textContent()) ?? "";
  const { turns } = (await get(page, "itm_D11")).ask;
  expect(turns[0]?.state).toBe("stopped");
  const text = await page.evaluate((html) => {
    const t = document.createElement("template");
    t.innerHTML = html;
    return t.content.textContent;
  }, turns[0]?.answer ?? "");
  expect(text).toBe(shown);
  expect(shown.startsWith("増えやすいです。")).toBe(true);
  // まだ見えていなかった、うしろの文は残らない
  expect(shown).not.toContain("お店の要望も満たせます");
  await page.locator("[data-ak-halt]").click();
  await expect(page.locator("[data-ak-use]")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".ak-md")).toContainText("お店の要望も満たせます");
});

test("決めたこと、設定、送っていない返信は、閉じて開いても残る", async ({ dataDir }) => {
  let app = await launch(dataDir);
  let page = await app.firstWindow();
  await enterInbox(page);
  await row(page, "itm_W01").click();
  await page.keyboard.press("e");
  await expect(page.locator(".itm-toast")).toBeVisible();
  await page.locator("#navBack").click();
  await row(page, "itm_D02").click();
  await page.keyboard.press("r");
  await page.locator("[data-replyin]").fill("C の案をもう少し見たい");
  await openSettings(page, "appearance");
  await page.locator('[data-st-set="theme|dark"]').click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await app.close();

  app = await launch(dataDir);
  page = await app.firstWindow();
  await expect(page.locator(".ibx-row").first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(row(page, "itm_W01")).toHaveCount(0);
  await row(page, "itm_D02").click();
  await page.keyboard.press("r");
  await expect(page.locator("[data-replyin]")).toHaveValue("C の案をもう少し見たい");
  await page.keyboard.press("Escape");
  await page.locator("#navBack").click();
  await page.locator('.ibx-tab[data-tab="done"]').click();
  await expect(row(page, "itm_W01")).toBeVisible();

  // すべて消すと、はじめの練習から
  await openSettings(page, "data");
  await page.locator("[data-st-del]").click();
  await page.locator("[data-cf-ok]").click();
  await expect(page.locator(".tr-card.is-open")).toBeVisible();
  await enterInbox(page);
  await expect(page.locator(".ibx-row")).toHaveCount(15);
  // 前に書いた文も、どこにも残っていない
  await row(page, "itm_D02").click();
  await page.keyboard.press("r");
  await expect(page.locator("[data-replyin]")).toHaveValue("");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("C の案をもう少し見たい");
  await app.close();
});
