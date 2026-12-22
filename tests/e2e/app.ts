import { test as base, _electron, type ElectronApplication, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
    const app = await _electron.launch({
      // CI の Linux には、Chromium の箱に要る権限がない。手元では外さない
      args: [...(process.env["CI"] ? ["--no-sandbox"] : []), "--lang=ja", "."],
      env: { ...process.env, OCTREE_DATA_DIR: dataDir }
    });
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
    await page.waitForLoadState("domcontentloaded");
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
