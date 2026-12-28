import {
  call,
  called,
  closeSettings,
  copied,
  edit,
  enterInbox,
  expect,
  openSettings,
  shape,
  test
} from "./app";

// つながる先を1つの一覧に（画面レイアウト 4章の Apps・Providers、P10、P12）
test("アプリと MCP サーバーが1つの一覧に並び、同じ Add から足せる", async ({ page, problems }) => {
  await enterInbox(page);
  await openSettings(page, "apps");
  await expect(page.locator(".st-toc [data-st-page]")).toHaveCount(10);
  await expect(page.locator(".st-md-h")).toHaveText(["アプリ", "MCP サーバー"]);
  // 一覧が長くても、足すボタンは見えている
  await expect(page.locator(".st-md-add")).toBeInViewport({ ratio: 1 });
  await page.locator('[data-st-app="mcp_02"]').click();
  const detail = page.locator(".st-md-detail");
  await expect(detail.locator(".st-dh .st-state")).toHaveText("サインインが必要");
  await detail.locator("[data-st-signin]").click();
  await expect(detail.locator(".st-dh .st-state")).toHaveText("サインイン中");
  // エージェントの設定にもう入っているものは、足すとそのまま選ばれる
  await page.locator(".st-md-add").click();
  await expect(page.locator(".st-found [data-st-import]")).toHaveCount(2);
  await page.locator('[data-st-import="sentry"]').click();
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  await expect(detail.locator(".st-dh b")).toHaveText("sentry");
  await expect(page.locator(".st-md-list .st-mi.is-on")).toBeInViewport();
  await page.locator(".st-md-add").click();
  await expect(page.locator(".st-found [data-st-import]")).toHaveCount(1);
  // 自分のサーバーを足す。直すのも、中身から
  await page.locator('[data-st-dlg="addMcp"]').click();
  await page.locator('[data-st-f="name"]').fill("mine");
  await page.locator('[data-st-f="where"]').fill("https://mine.example.com/mcp");
  await page.locator("[data-st-addmcp]").click();
  await expect(detail.locator(".st-dh b")).toHaveText("mine");
  await detail.locator("[data-st-editmcp]").click();
  await expect(page.locator('[data-st-f="where"]')).toHaveValue("https://mine.example.com/mcp");
  await page.keyboard.press("Escape");
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("検索から、MCP サーバーと、外から使う設定が開く", async ({ page }) => {
  await enterInbox(page);
  await openSettings(page, "general");
  const q = page.locator("[data-st-q]");
  await q.fill("MCP");
  await page.locator('.st-res [data-st-with="mcp"]').click();
  await expect(page.locator('[data-st-app="mcp_01"]')).toHaveClass(/is-on/);
  await q.fill("cursor");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-st-prov="outside"]')).toHaveClass(/is-on/);
  await closeSettings(page);
  await page.keyboard.press("Meta+k");
  await page.locator("#searchInput").fill("opencode");
  await page.keyboard.press("Enter");
  await expect(page.locator(".st-md-detail .st-dh b")).toHaveText("Octree の外から使う");
});

test("外のアプリは、写したあとログインしに来て、許してからつながる", async ({ app, page, problems }) => {
  await enterInbox(page);
  await shape(app, {});
  await openSettings(page, "providers");
  await page.locator('[data-st-prov="outside"]').click();
  await page.locator('[data-st-dlg="connect"]').click();
  await expect(page.locator("[data-st-client]")).toHaveCount(5);
  // もうつながっているものは選べない
  await expect(page.locator('[data-st-client="cursor"]')).toBeDisabled();
  await page.locator('[data-st-client="codex"]').click();
  await expect(page.locator(".st-dlg .st-code")).toContainText("codex mcp add octree");
  // 写すまでは、待たない
  expect(await called(app, "connect_app")).toBe(0);
  await page.locator(".st-dlg [data-st-copy]").click();
  await expect.poll(() => copied(app)).toMatch(/^codex mcp add octree --url http/);
  await expect(page.locator(".st-dlg-h b")).toHaveText("Codex (Terminal) がつなごうとしています");
  await expect(page.locator('[data-st-level="suggest"]')).toHaveAttribute("aria-checked", "true");
  // 閉じただけでは、断ったことにならない。一覧から、もう一度開ける
  await page.keyboard.press("Escape");
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  await page.locator("[data-st-review]").click();
  await page.locator('[data-st-level="view"]').click();
  await page.locator("[data-st-allow]").click();
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  await expect(page.locator(".st-md-detail .st-drow.is-app")).toHaveCount(3);
  await expect(page.locator(".st-md-detail .st-drow.is-app").first()).toContainText("見るだけ");
  await expect(page.locator(".st-toast")).toContainText("見るだけ");
  // 設定を閉じているあいだに来たら、直接許可を聞く。断ると、残らない
  await page.locator('[data-st-dlg="connect"]').click();
  await page.locator('[data-st-client="opencode"]').click();
  await page.locator(".st-dlg [data-st-copy]").click();
  await page.keyboard.press("Escape");
  await closeSettings(page);

  await expect(page.locator(".st-dlg-h b")).toContainText("OpenCode");
  await page.locator("[data-st-refuse]").click();
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  await expect(page.locator("#settings")).toBeHidden();
  expect(await called(app, "allow_app")).toBe(1);
  expect(problems).toEqual([]);
});

test("Cursor はボタンで開き、失敗したら同じ待ち受けで再試行できる", async ({ app, page, problems }) => {
  await enterInbox(page);
  await call(page, "remove_app", { app_id: "cli_01" });
  await shape(app, { open_app_setup: { fail: 1 } });
  await openSettings(page, "providers");
  await page.locator('[data-st-prov="outside"]').click();
  await page.locator('[data-st-dlg="connect"]').click();
  await page.locator('[data-st-client="cursor"]').click();
  await expect(page.locator(".st-code")).toHaveCount(0);
  const open = page.getByRole("button", { name: "Cursor を開く" });
  await open.click();
  await expect(page.locator(".st-toast")).toContainText("Cursor");
  await open.click();
  await expect.poll(() => called(app, "open_app_setup")).toBe(2);
  expect(await called(app, "connect_app")).toBe(1);
  await expect(page.locator(".st-dlg-h b")).toContainText("Cursor がつなごうとしています");
  await page.locator("[data-st-refuse]").click();
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  await expect(page.locator("#settings")).toBeVisible();
  expect(problems).toEqual([]);
});

test("入力中は許可の知らせから開き、断ったあとも書きかけを残す", async ({ page }) => {
  await enterInbox(page);
  await page.locator("#newThreadTop").click();
  const input = page.locator("[data-ntin]");
  await input.fill("まだ途中");
  await call(page, "connect_app", { kind: "opencode" });
  await expect(page.locator("#toastLayer .itm-toast")).toContainText("つなごうとしています");
  await expect(input).toBeFocused();
  await page.locator("[data-sendopen]").click();
  await page.locator("[data-st-refuse]").click();
  await expect(page.locator("#settings")).toBeHidden();
  await expect(input).toHaveValue("まだ途中");
});

test("Cursor を開く前にキャンセルしたら待ち受けもやめる", async ({ page, app }) => {
  await enterInbox(page);
  await call(page, "remove_app", { app_id: "cli_01" });
  await shape(app, { connect_app: { wait: 700 } });
  await openSettings(page, "providers");
  await page.locator('[data-st-prov="outside"]').click();
  await page.locator('[data-st-dlg="connect"]').click();
  await page.locator('[data-st-client="cursor"]').click();
  await page.locator("[data-st-cursor]").click();
  await page.locator("[data-st-cancelcursor]").click();
  await expect.poll(() => called(app, "remove_app")).toBe(1);
  expect(await called(app, "open_app_setup")).toBe(0);
});

test("届かない MCP サーバーは、サインイン中と出さない", async ({ page, dataDir }) => {
  await enterInbox(page);
  edit(dataDir, "UPDATE mcp_servers SET state='off' WHERE id='mcp_01'");
  await page.reload();
  await openSettings(page, "apps");
  const row = page.locator('[data-st-app="mcp_01"]');
  await expect(row).toContainText("つながりません");
  await row.click();
  await expect(page.locator(".st-md-detail .st-state")).toHaveText("つながりません");
});

test("プロバイダーを追加から、まだのものの入れ方が開き、全部入っていても一覧は出る", async ({
  app,
  page,
  dataDir,
  problems
}) => {
  await enterInbox(page);
  await openSettings(page, "providers");
  const rows = page.locator('.st-md-list [data-st-prov]:not([data-st-prov="outside"])');
  await expect(rows).toHaveCount(2);
  await page.locator("[data-st-addprov]").click();
  const tile = (name: string) => page.locator(".st-dlg .st-tile", { hasText: name });
  await expect(tile("Claude Code")).toBeDisabled();
  await expect(tile("Codex")).toContainText("つながっています");
  await tile("OpenCode").click();
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  await expect(page.locator(".st-md-detail")).toContainText("インストール");
  await expect(rows).toHaveCount(3);
  // 入れ終わると、使えるモデルの数と、相手を足すコマンドが出る
  edit(
    dataDir,
    `UPDATE agents SET state='available',version='1.19.6',latest_version='1.19.6',checked_at=1,enabled=1,models='[{"name":"a/b","label":"A/B"}]' WHERE engine='opencode'`
  );
  await page.reload();
  await openSettings(page, "providers");
  await rows.last().click();
  await expect(rows.last()).toContainText("1 モデル");
  await page.locator(".st-md-detail [data-st-copy]").click();
  await expect.poll(() => copied(app)).toBe("opencode auth login");
  await page.locator("[data-st-addprov]").click();
  await expect(page.locator(".st-dlg .st-tile:disabled")).toHaveCount(3);
  expect(problems).toEqual([]);
});

test("Antigravity は、使用量が枠ごとに分かれ、考える深さは選んだモデルのものだけ出る", async ({
  page,
  dataDir,
  problems
}) => {
  await enterInbox(page);
  const gemini = ["gemini-4-neon", "gemini-pro-orchestrator"];
  const meter = (window: string, percent: number, resets: string, models: string[]) => ({
    window,
    percent,
    resets,
    models
  });
  const models = [
    { name: "gemini-4-neon", label: "Gemini Neon", fast: false, efforts: ["low", "medium", "high", "xhigh"] },
    { name: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)", fast: false, efforts: [] },
    { name: "claude-opus-5-5", label: "Claude Opus 5.5", fast: false, efforts: ["low", "medium", "high"] }
  ];
  const usage = [
    meter("Gemini · Every 5 hours", 22, "Resets at 18:05", gemini),
    meter("Gemini · This week", 100, "Resets 1/4 12:55", gemini),
    meter("Claude, GPT · Every 5 hours", 0, "", ["claude-opus-5-5"]),
    meter("Claude, GPT · This week", 8, "Resets 1/4 12:55", ["claude-opus-5-5"])
  ];
  edit(
    dataDir,
    `UPDATE agents SET state='available',version='1.6.4',latest_version='1.6.4',checked_at=1,enabled=1,account='a@example.test',
      plan_label='Google AI Pro',efforts='["low","medium","high","xhigh"]',models='${JSON.stringify(models)}',
      usage='${JSON.stringify(usage)}' WHERE engine='antigravity'`
  );
  await page.reload();
  await openSettings(page, "providers");
  await page.locator(".st-md-list [data-st-prov]", { hasText: "Antigravity" }).click();
  const detail = page.locator(".st-md-detail");
  await expect(detail.locator(".st-use-h .st-tt")).toHaveText([
    "Gemini · 5時間ごと",
    "Gemini · 今週",
    "Claude・GPT · 5時間ごと",
    "Claude・GPT · 今週"
  ]);
  await expect(detail.locator(".st-use-h .st-ds").nth(2)).toHaveText("0% 使用 · まだ使っていません");
  await closeSettings(page);
  await page.locator("#newThreadTop").click();
  await page.locator("#newThreadView [data-ak-model]").click();
  await page.locator('.ak-pop [data-ak-tab="antigravity"]').click();
  const efforts = page.locator(".ak-pop [data-ak-effort]");
  await page.locator('[data-ak-pick="antigravity|gemini-4-neon"]').click();
  await expect(efforts).toHaveCount(4);
  await page.locator('[data-ak-effort="xhigh"]').click();
  // 選べない深さのモデルに替えると、選べるものに戻る
  await page.locator('[data-ak-pick="antigravity|claude-opus-5-5"]').click();
  await expect(efforts).toHaveCount(3);
  await expect(page.locator(".ak-pop .ak-rrow", { has: page.locator(".chk") })).toContainText("中");
  await page.locator('[data-ak-pick="antigravity|gemini-pro-orchestrator"]').click();
  await expect(efforts).toHaveCount(0);
  await expect(page.locator(".ak-pop [data-ak-speed]")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("Grok は、契約も使用量も分からなければ、その欄を出さない", async ({ page, dataDir, problems }) => {
  await enterInbox(page);
  await openSettings(page, "providers");
  await page.locator("[data-st-addprov]").click();
  await page.locator(".st-dlg .st-tile", { hasText: "Grok" }).click();
  await expect(page.locator(".st-md-detail")).toContainText("https://x.ai/cli/unified/install.sh");
  const ready = (more: string) =>
    edit(
      dataDir,
      `UPDATE agents SET state='available',version='2.0.25',latest_version='2.0.25',checked_at=1,enabled=1,
        models='[{"name":"grok-4.7","label":"Grok 4.7","fast":false,"efforts":["low","high"]}]',efforts='["low","high"]'${more} WHERE engine='grok'`
    );
  const show = async () => {
    await page.reload();
    await openSettings(page, "providers");
    await page.locator(".st-md-list [data-st-prov]", { hasText: "Grok" }).click();
  };
  const headings = page.locator(".st-md-detail .st-dsec h3");
  ready("");
  await show();
  await expect(headings.first()).toHaveText("状態");
  await expect(headings.nth(1)).toHaveText("アカウント");
  await expect(page.locator(".st-md-detail .st-dsec").first()).toContainText("サインイン中");
  ready(
    `,account='a@example.test',usage='[{"window":"This month","percent":12,"resets":"Resets 1/20 9:00"}]'`
  );
  await show();
  await expect(headings.nth(1)).toHaveText("使用量");
  await expect(page.locator(".st-use-h .st-tt")).toHaveText(["今月"]);
  expect(problems).toEqual([]);
});
