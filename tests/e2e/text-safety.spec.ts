import { join } from "node:path";
import { MARK, markAll } from "./mark";
import { call, enterInbox, expect, hurry, launch, openSettings, row, test } from "./app";

test("データの文字は、どの画面に出ても文字のまま", async ({ dataDir }) => {
  test.setTimeout(240_000);
  let app = await launch(dataDir);
  await (await app.firstWindow()).locator(".tr-card").waitFor();
  await app.close();
  const marked = markAll(join(dataDir, "app.db"));
  // 書きかえそこねて、何も確かめないまま通ることがないように
  for (const at of [
    "items.title",
    "items.sender_name",
    "messages.body",
    "messages.author_color",
    "projects.name",
    "projects.color",
    "connectors.account_label",
    "artifacts.data",
    "options.label",
    "rules.text",
    "automations.text",
    "mcp_servers.name",
    "client_apps.name",
    "agents.models"
  ])
    expect([...marked]).toContain(at);

  app = await launch(dataDir);
  const page = await app.firstWindow();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  const leaks: string[] = [];
  let seen = 0;
  const t0 = Date.now();
  const look = async (where: string): Promise<void> => {
    const found = await page.evaluate(() => ({
      leaks: [...document.querySelectorAll("[data-leak]")].map((e) =>
        (e.parentElement ?? e).outerHTML.slice(0, 160)
      ),
      shown: document.body.innerText.includes("data-leak"),
      translated: [...document.querySelectorAll<HTMLElement>("body *")]
        .filter((e) =>
          [...[...e.childNodes].map((n) => (n.nodeType === 3 ? n.nodeValue : "")), e.title].some(
            (s) => s?.includes("data-leak") && s.includes("を実行しています")
          )
        )
        .map((e) => e.outerHTML.slice(0, 160))
    }));
    if (found.shown) seen++;
    if (process.env["SWEEP_LOG"])
      console.log(((Date.now() - t0) / 1000).toFixed(1), where, found.leaks.length);
    for (const html of found.leaks) leaks.push(`${where}: ${html}`);
    for (const html of found.translated) leaks.push(`${where}（訳された）: ${html}`);
  };
  const press = async (key: string): Promise<void> => {
    await page.keyboard.press(key);
    await page.waitForTimeout(60);
  };
  const clickAll = async (selector: string, where: string, limit = 12): Promise<void> => {
    const n = Math.min(await page.locator(selector).count(), limit);
    for (let i = 0; i < n; i++) {
      // 部品の上に何かが重なっていても押せるように、画面の中から押す（描き終わるまで待つ）
      const pressed = await page.evaluate(
        async ([s, at]) => {
          const el = document.querySelectorAll<HTMLElement>(s)[at];
          if (!el?.checkVisibility()) return false;
          el.click();
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          return true;
        },
        [selector, i] as const
      );
      if (pressed) await look(`${where} ${selector}[${i}]`);
    }
  };

  await enterInbox(page);
  await look("Inbox");
  const { items } = await call<{ items: { id: string; state: string }[] }>(page, "get_overview", {});
  for (const group of ["project", "source", "none"]) {
    await call(page, "set_view", { changes: { group_by: group } });
    await page.waitForTimeout(80);
    await look(`まとめ方 ${group}`);
  }
  for (const { id } of items.filter((x) => x.state === "needs_decision")) {
    await row(page, id).click();
    await page.locator("#item .itm-title").waitFor();
    await look(id);
    await clickAll("#item [data-hmore], #item [data-hl], #item .itm-doc [data-pane]", id);
    await clickAll(
      ".pane-head button:not([data-close]), .itm-pane [data-choose], .itm-pane [data-difcm]",
      id,
      6
    );
    await page.locator("#itemMore").click();
    await look(`${id} ⋯`);
    await page.locator('[data-mm="proj"]').click();
    await look(`${id} プロジェクト`);
    await press("Escape");
    // 相談の答えは、案件ごとに違う形のものだけ見る（表・コード・下書きに入るもの）
    if (["itm_D01", "itm_D04", "itm_D11"].includes(id)) {
      await press("a");
      await page.locator("[data-askin]").fill(`Running ${MARK}`);
      await page.locator("[data-askin]").press("Enter");
      await page.locator("#item .ak-think").waitFor();
      hurry(dataDir);
      await page.locator("[data-ak-use]").first().waitFor();
      await look(`${id} 相談`);
      await page.locator("[data-ak-use]").first().click();
      await look(`${id} 返信に使う`);
    }
    while (await page.locator("#item").isVisible()) await press("Escape");
  }
  for (const tab of ["progress", "done"]) {
    await page.locator(`.ibx-tab[data-tab="${tab}"]`).click();
    await look(tab);
    const ids = await page
      .locator(".ibx-row")
      .evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset["id"] ?? ""));
    for (const id of ids) {
      await row(page, id).click();
      await page.locator("#newThreadView .nt-title").waitFor();
      await page
        .locator("#newThreadView details:not([open]) summary")
        .first()
        .click({ timeout: 300 })
        .catch(() => {});
      await look(id);
      await page.locator("#navBack").click();
    }
  }
  await press("n");
  await look("New thread");
  for (const menu of ["proj", "folder", "pri", "mode"]) {
    await page
      .locator(`[data-ntmenu="${menu}"]`)
      .click({ timeout: 800 })
      .catch(() => {});
    await look(`New thread ${menu}`);
  }
  await page
    .locator("[data-ntset^='proj|prj_']")
    .first()
    .click({ timeout: 800 })
    .catch(() => {});
  await page.locator("#newThreadView [data-ak-model]").click();
  await look("モデル");
  await press("Escape");
  await page.locator("[data-ntin]").fill(MARK);
  await page.locator("#newThreadView [data-ak-send]").click();
  await page.locator(".nt-title").waitFor();
  hurry(dataDir);
  await page.locator(".nt-now").waitFor();
  await look("送ったスレッド");
  await page.keyboard.press("Meta+k");
  for (const query of ["leak", "請求", "写真"]) {
    await page.locator("#searchInput").fill(query);
    await page.waitForTimeout(150);
    await look(`検索 ${query}`);
  }
  await press("Escape");
  for (const at of [
    "general",
    "appearance",
    "providers",
    "threads",
    "automations",
    "rules",
    "projects",
    "apps",
    "mcp",
    "other",
    "data",
    "about"
  ]) {
    if (at === "general") await openSettings(page, at);
    else await page.locator(`.st-toc [data-st-page="${at}"]`).click();
    await look(`設定 ${at}`);
    await clickAll(".st-md-list .st-mi", `設定 ${at}`);
    await clickAll(".st-main [data-st-menu], #settings .st-md-detail [data-st-menu]", `設定 ${at}`, 20);
    await clickAll('#settings [data-st-act="edit"], #settings [data-st-proj]', `設定 ${at}`, 2);
    // 小窓、メニューの順に、内側から閉じる
    while (await page.locator(".pe-layer > *, #settings .st-dlg, #settings .ak-menu:visible").count())
      await press("Escape");
  }
  while (await page.locator("#settings").isVisible()) await press("Escape");
  await page.locator('[data-nav="project"]').first().click({ button: "right" });
  await look("プロジェクトの右クリック");
  await page.locator('[data-pe-act="folder"]').click();
  await look("プロジェクトの小窓");
  await app.close();

  expect(leaks).toEqual([]);
  expect(problems).toEqual([]);
  expect(seen).toBeGreaterThan(60);
});
