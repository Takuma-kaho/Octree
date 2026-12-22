import { test as base, _electron, type ElectronApplication, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 裏の操作を、画面と同じ入口から直接呼ぶ（画面に出ない値を確かめるとき、よそから変わったことにするとき）
export const call = <T = unknown>(page: Page, op: string, input: object): Promise<T> =>
  page.evaluate(
    async ([name, value]) => {
      const { octree } = window as unknown as {
        octree: { call(op: string, input: object): Promise<{ ok: boolean; value: unknown }> };
      };
      return (await octree.call(name, value)).value as never;
    },
    [op, input] as const
  );

export async function launch(dataDir: string): Promise<ElectronApplication> {
  const app = await _electron.launch({
    // CI の Linux には、Chromium の箱に要る権限がない。手元では外さない
    args: [...(process.env["CI"] ? ["--no-sandbox"] : []), "--lang=ja", "."],
    env: { ...process.env, OCTREE_DATA_DIR: dataDir }
  });
  // OS の選ぶ窓は、テストからは閉じられない。出さずに、やめたことにする（選ぶテストは、自分で差し替える）
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: true, filePaths: [] });
    dialog.showSaveDialog = () => Promise.resolve({ canceled: true, filePath: "" });
  });
  return app;
}

// 答えの届き方を変える。操作の名前ごとに決め、もう一度呼ぶと入れ替わる
// - wait：裏が答えを作ったあと、画面に届くまで（ミリ秒）。waits は1回ずつちがう待ち時間（使い切ったら wait）
// - lose：裏は受けたが、答えが届かない。fail：裏まで届かない。どちらも、はじめの n 回だけ
export type Rule = { wait?: number; waits?: number[]; lose?: number; fail?: number };
export async function shape(app: ElectronApplication, rules: Record<string, Rule>): Promise<void> {
  await app.evaluate(({ ipcMain }, given) => {
    type Handler = (event: unknown, name: string, ...rest: unknown[]) => unknown;
    const kept = globalThis as unknown as { octreeCall?: Handler; octreeCalls?: string[] };
    const { _invokeHandlers: map } = ipcMain as unknown as { _invokeHandlers: Map<string, Handler> };
    const real = (kept.octreeCall ??= map.get("octree:call"));
    if (!real) throw new Error("octree:call");
    const calls = (kept.octreeCalls = [] as string[]);
    ipcMain.removeHandler("octree:call");
    ipcMain.handle("octree:call", async (event, name: string, ...rest: unknown[]) => {
      calls.push(name);
      const rule = given[name] ?? {};
      if (rule.fail && rule.fail-- > 0) throw new Error(`no way to ${name}`);
      const reply = await real(event, name, ...rest);
      if (rule.lose && rule.lose-- > 0) throw new Error(`answer of ${name} is lost`);
      const wait = rule.waits?.shift() ?? rule.wait;
      if (wait) await new Promise((done) => setTimeout(done, wait));
      return reply;
    });
  }, rules);
}
// shape を呼んでから、その操作が何回呼ばれたか
export const called = (app: ElectronApplication, op: string): Promise<number> =>
  app.evaluate(
    (_, name) =>
      ((globalThis as unknown as { octreeCalls?: string[] }).octreeCalls ?? []).filter((x) => x === name)
        .length,
    op
  );

export type Detail = {
  item: { id: string; state: string; unread: boolean; priority: string; ai_line: string | null };
  draft: { body: string } | null;
  decision: { reply_text: string | null; option_id: string | null } | null;
  proposal: { options: { id: string; next_kind: string }[] } | null;
  messages: { author_kind: string; body: string | null; attachments: { name: string }[] }[];
  ask: { turns: { question: string; answer: string; state: string }[] };
  run: { folder_path: string | null; separate_copy: boolean; choice: { model: string } } | null;
};
export const get = (page: Page, item_id: string): Promise<Detail> =>
  call<Detail>(page, "get_item", { item_id });
export const stateOf = async (page: Page, id: string): Promise<string> => (await get(page, id)).item.state;
type Summary = { id: string; title: string; state: string; unread: boolean };
export const itemsOf = async (page: Page): Promise<Summary[]> =>
  (await call<{ items: Summary[] }>(page, "get_overview", {})).items;
// 判断待ちの数。裏に聞くので、画面がまちがえていても分かる
export const waiting = async (page: Page): Promise<number> =>
  (await itemsOf(page)).filter((x) => x.state === "needs_decision").length;

type Fixtures = { dataDir: string; app: ElectronApplication; page: Page; problems: string[] };

// まっさらなデータのフォルダでアプリを開く。画面で起きたエラーは problems に集める
export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  dataDir: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), "octree-e2e-"));
    await use(dir);
    rmSync(dir, { recursive: true, force: true });
  },
  app: async ({ dataDir }, use) => {
    const app = await launch(dataDir);
    await use(app);
    await app.close();
  },
  problems: async ({}, use) => use([]), // eslint-disable-line no-empty-pattern
  page: async ({ app, problems }, use) => {
    const page = await app.firstWindow();
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    // 裏からデータを受け取って、はじめの画面が出るまで待つ
    await page.locator(".tr-card, .wl-in, .ibx-row").first().waitFor();
    await use(page);
  }
});

export { expect } from "@playwright/test";

// はじめての練習と、はじめて開いたときの画面を通り抜けて、Inbox まで進む
export async function enterInbox(page: Page): Promise<void> {
  await page.locator(".tr-skipall").click();
  await page.locator("[data-wl-go]").click();
  await page.locator(".ibx-row").first().waitFor();
}

export async function openSettings(page: Page, at: string): Promise<void> {
  await page.locator('[data-nav="settings"]').click();
  await page.locator(`.st-toc [data-st-page="${at}"]`).click();
}
export async function closeSettings(page: Page): Promise<void> {
  await page.locator("[data-st-close]").click();
  await page.locator("#settings").waitFor({ state: "hidden" });
}
export const row = (page: Page, id: string) => page.locator(`.ibx-row[data-id="${id}"]`);
