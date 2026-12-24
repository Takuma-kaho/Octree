import { GITHUB_TOKEN_URL, SLACK_APP_URL } from "../../app/shared/model/connect";
import { enterInbox, expect, openSettings, test } from "./app";

test.beforeEach(async ({ page }) => {
  await enterInbox(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (text: string) => {
          document.body.dataset.copied = text;
          return Promise.resolve();
        }
      }
    });
    window.open = (url) => {
      document.body.dataset.opened = String(url);
      return null;
    };
  });
  await openSettings(page, "apps");
  await page.locator(".st-md-add").click();
});

test("Slack は作成先を開き、貼った鍵が違えば同じ欄で直せる", async ({ page }) => {
  await page.locator('[data-st-connect="slack"]').click();
  await expect(page.locator(".st-step b")).toHaveText(["Slack アプリを作る", "User OAuth Token を貼る"]);
  await page.locator("[data-st-keylink]").click();
  await expect(page.locator("body")).toHaveAttribute("data-opened", SLACK_APP_URL);
  const field = page.locator("[data-st-key]");
  await field.fill("bad");
  await page.locator("[data-st-keyok]").click();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill("abcd");
  await expect(page.locator(".st-err")).toHaveCount(0);
  await page.locator("[data-st-keyok]").click();
  await expect(page.locator(".st-toast")).toContainText("Slack");
});

test("GitHub はログイン済みならそのまま、未ログインなら本人が押してからコピーする", async ({ app, page }) => {
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, name: string, input: { method?: string }) => unknown;
    const real = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get(
      "octree:call"
    )!;
    ipcMain.removeHandler("octree:call");
    let count = 0,
      stop: (() => void) | undefined;
    ipcMain.handle("octree:call", async (event, name: string, input: { method?: string }) => {
      if (name === "start_github_login")
        return {
          ok: true,
          value: {
            state: ["waiting", "unavailable", "signed_in"][count++],
            code: "7F3K-9QXA",
            url: "https://github.com/login/device"
          }
        };
      if (name === "connect" && input.method === "browser_login") {
        await new Promise<void>((resolve) => {
          stop = resolve;
        });
        return { ok: false, error: { code: "timeout", hint: "" } };
      }
      if (name === "stop_github_login") stop?.();
      if (name === "connect" && (!stop || input.method !== "cli_login")) throw new Error("unexpected login");
      return real(event, name, input);
    });
  });
  const github = page.locator('[data-st-connect="github"]');
  await github.click();
  await expect(page.locator(".st-login-code")).toHaveText("7F3K-9QXA");
  const body = page.locator("body");
  await expect(body).not.toHaveAttribute("data-copied", /.+/);
  await page.locator("[data-st-github]").click();
  await expect(body).toHaveAttribute("data-copied", "7F3K-9QXA");
  await expect(body).toHaveAttribute("data-opened", "https://github.com/login/device");
  await expect(page.locator("[data-st-github]")).toHaveText("ブラウザで待っています…");
  await page.locator("[data-st-keyback]").click();
  await github.click();
  await page.locator("[data-st-keylink]").click();
  await expect(body).toHaveAttribute("data-opened", GITHUB_TOKEN_URL);
  await page.locator("[data-st-keyback]").click();
  await github.click();
  await expect(page.locator(".st-toast")).toContainText("GitHub");
  await expect(page.locator(".st-dlg")).toHaveCount(0);
});

test("期限切れのGitHubは再接続からトークンの入力へ進む", async ({ app, page }) => {
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, name: string, input: { method?: string }) => unknown;
    const real = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get(
      "octree:call"
    )!;
    ipcMain.removeHandler("octree:call");
    ipcMain.handle("octree:call", (event, name: string, input: { method?: string }) => {
      if (name === "reconnect") return { ok: false, error: { code: "auth_expired", hint: "" } };
      if (name === "start_github_login")
        return { ok: true, value: { state: "unavailable", code: null, url: null } };
      if (name === "connect" && input.method !== "api_key") throw new Error("unexpected login");
      return real(event, name, input);
    });
  });
  await page.keyboard.press("Escape");
  await page.locator('[data-st-app="con_04"]').click();
  await page.locator("[data-st-reconnect]").click();
  await expect(page.locator(".st-dlg-h")).toContainText("GitHub をつなぐ");
  await page.locator("[data-st-key]").fill("sample");
  await page.locator("[data-st-keyok]").click();
  await expect(page.locator(".st-toast")).toContainText("GitHub");
  await expect(page.locator(".st-dlg")).toHaveCount(0);
});
