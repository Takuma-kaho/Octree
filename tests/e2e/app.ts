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

export const launch = (dataDir: string): Promise<ElectronApplication> =>
  _electron.launch({
    // CI の Linux には、Chromium の箱に要る権限がない。手元では外さない
    args: [...(process.env["CI"] ? ["--no-sandbox"] : []), "--lang=ja", "."],
    env: { ...process.env, OCTREE_DATA_DIR: dataDir }
  });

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
