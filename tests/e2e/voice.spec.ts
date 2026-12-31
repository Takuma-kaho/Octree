import { createServer } from "node:http";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { chromium, type Page } from "@playwright/test";
import { call, called, enterInbox, expect, get, openSettings, row, shape, test } from "./app";

const reply = "あと、急ぎじゃないので丁寧めにお願い";
const shots = process.env["OCTREE_VOICE_SHOTS"];
async function ready(page: Page) {
  await enterInbox(page);
  await call(page, "set_setting", { changes: { language: "ja", theme: "dark" } });
  if (shots) await page.setViewportSize({ width: 1280, height: 800 });
}
async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, scale: "css" });
}

test("話した文を見て、離すとエージェントへ1度だけ送る", async ({ app, page }) => {
  await ready(page);
  await row(page, "itm_D01").click();
  await shape(app, {});
  await page.keyboard.down(" ");
  await expect(page.locator(".voice-heard")).toContainText("あと、急ぎじゃないので丁");
  await shot(page, "talk");
  await page.keyboard.up(" ");
  await expect(page.locator(".itm-toast [data-undo]").last()).toBeVisible();
  expect(await called(app, "reply_by_voice")).toBe(1);
});

test("人への返事は送らず、返信欄へ。欄では Esc で戻し、打ち始めたら聞き取りを終える", async ({
  app,
  page
}) => {
  await ready(page);
  await row(page, "itm_D08").click();
  await shape(app, {});
  await page.locator("[data-mic]").click();
  await page.locator("[data-vsend]").click();
  const field = page.locator("[data-replyin]"),
    mic = page.locator(".itm-replywrap [data-ak-mic]");
  await expect(field).toHaveValue(reply);
  await shot(page, "person");
  expect(await called(app, "reply_by_voice")).toBe(0);
  await field.fill("先に");
  await mic.click();
  await expect(field).toHaveValue(/^先にあと/);
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("先に");
  await mic.click();
  await expect(field).toHaveValue(/^先にあと/);
  await field.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(0, 0));
  await page.keyboard.insertText("X");
  await expect(mic).not.toHaveClass(/is-rec/);
  await expect(field).toHaveValue(/^X先にあと/);
  expect(await field.evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe(1);
});

test("進行中と完了のスレッドでも、話して返せる。書きかけがあれば、送らずに足す", async ({ app, page }) => {
  await ready(page);
  const dock = page.locator("#newThreadView .nt-dock"),
    field = page.locator("[data-ntin]");
  await page.locator('.ibx-tab[data-tab="done"]').click();
  await row(page, "itm_C05").click();
  await shape(app, {});
  // 押しているあいだだけ録る。R で、送らずに欄へ
  await page.keyboard.down(" ");
  await expect(dock.locator(".voice-heard")).toContainText("あと、急ぎ");
  await page.keyboard.down("r");
  await expect(field).toHaveValue(reply);
  await page.keyboard.up("r");
  await page.keyboard.up(" ");
  await expect(field).toHaveValue(reply);
  await page.keyboard.press("Escape");
  // 書きかけが残っているので、送らずに後ろへ足す
  await dock.locator("[data-mic]").click();
  await expect(dock.locator(".voice-rec")).toContainText("クリックで入力");
  await shot(page, "thread-write");
  await dock.locator("[data-vsend]").click();
  await expect(field).toHaveValue(reply + reply);
  await field.fill("");
  await page.keyboard.press("Escape");
  expect(await called(app, "reply_thread")).toBe(0);
  await dock.locator("[data-mic]").click();
  await expect(dock.locator(".voice-heard")).toContainText(reply);
  await shot(page, "thread-talk");
  await page.keyboard.press("Escape");
  await expect(dock.locator("[data-ntdock]")).toBeVisible();
  await dock.locator("[data-mic]").click();
  await dock.locator("[data-vsend]").click();
  await expect(page.locator("#newThreadView .pst-bub").last()).toHaveText(reply);
  await expect(page.locator("#newThreadView .is-status")).toBeVisible();
  expect(await called(app, "reply_thread")).toBe(1);
  expect((await get(page, "itm_C05")).item.state).toBe("in_progress");
});

test("相談や返信の欄のマイクを使っていても、下の帯の声と混ざらない。できごとが届いてもバーは入れ替わらない", async ({
  app,
  page
}) => {
  await ready(page);
  const dock = page.locator("#newThreadView .nt-dock"),
    field = page.locator("[data-ntin]");
  await page.locator('.ibx-tab[data-tab="done"]').click();
  await row(page, "itm_C05").click();
  await shape(app, {});
  // 相談のマイクのあとに話しても、R は話しているバーに届く
  await page.keyboard.press("a");
  await page.locator(".itm-ask:visible [data-ak-mic]").click();
  await dock.locator("[data-mic]").click();
  await expect(dock.locator(".voice-heard")).toContainText(reply);
  await dock.locator(".voice-bar").evaluate((e) => (e.id = "same-bar"));
  await call(page, "set_priority", { item_id: "itm_C05", priority: "high" });
  await expect(page.locator("#newThreadView .nt-tags")).toContainText("高");
  await expect(dock.locator("#same-bar")).toBeVisible();
  await page.keyboard.press("r");
  await expect(field).toHaveValue(reply);
  // 返信の欄のマイク中の Space は、ただの1文字。聞き取った文は消えない
  await field.fill("");
  await dock.locator("[data-ak-mic]").click();
  await expect(field).toHaveValue(/^あと、急ぎ/);
  await page.keyboard.press(" ");
  await expect(dock.locator(".voice-bar")).toHaveCount(0);
  await expect(field).toHaveValue(/^あと、急ぎ.* $/);
  expect(await called(app, "reply_thread")).toBe(0);
});

test("途中で編集に移り、押したままのキーを欄に入れない。相談は別の欄に入る", async ({ page }) => {
  await ready(page);
  await row(page, "itm_D01").click();
  await page.keyboard.down(" ");
  await page.keyboard.down("r");
  await expect(page.locator("[data-replyin]")).toHaveValue(reply);
  await page.keyboard.down("r");
  await page.keyboard.down(" ");
  await page.keyboard.up("r");
  await page.keyboard.up(" ");
  await expect(page.locator("[data-replyin]")).toHaveValue(reply);
  await page.keyboard.press("Escape");
  await page.keyboard.press("a");
  const mic = page.locator(".itm-ask [data-ak-mic]");
  await mic.click();
  await expect(page.locator("[data-askin]")).not.toHaveValue("");
  await mic.click();
  await expect(mic).not.toHaveClass(/is-rec/);
  await expect(page.locator("[data-askin]")).not.toHaveValue("");
});

test("新しいスレッドと自動の作業で、書きかけに足す", async ({ page }) => {
  await ready(page);
  await page.keyboard.press("n");
  const field = page.locator("[data-ntin]"),
    mic = page.locator("[data-ak-mic]:visible");
  await field.fill("トップの写真を秋のメニューに替えて、");
  await mic.click();
  await expect(field).toHaveValue(/終わったら、前と/);
  await shot(page, "box");
  await mic.click();
  await expect(field).toHaveValue(/終わったら、前とあとの違いも見せて$/);
  await page.keyboard.press("Escape");
  await openSettings(page, "automations");
  await page.locator("[data-st-newauto]").click();
  const auto = page.locator("[data-st-autoin]");
  await auto.fill("朝");
  await mic.click();
  await expect(auto).toHaveValue(/^朝終/);
  await page.keyboard.press("Escape");
  await expect(auto).toHaveValue("朝");
});

test("無音なら送らない。許可がないときは設定を開ける", async ({ app, page }) => {
  await ready(page);
  await row(page, "itm_D01").click();
  await shape(app, {});
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("octree:voice:stop");
    ipcMain.handle("octree:voice:stop", () => "");
  });
  await page.locator("[data-mic]").click();
  await page.locator("[data-vsend]").click();
  const note = page.locator(".voice-notice");
  await expect(note).toHaveText("聞き取れませんでした");
  await shot(page, "empty");
  await expect(note).toHaveCount(0);
  expect(await called(app, "reply_by_voice")).toBe(0);
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("octree:voice:start");
    ipcMain.handle("octree:voice:start", () => ({ state: "denied" }));
    ipcMain.removeAllListeners("octree:voice:settings");
    ipcMain.on("octree:voice:settings", () => Object.assign(globalThis, { settingsOpened: true }));
  });
  await page.locator("[data-mic]").click();
  await expect(note).toContainText("マイクがオフになっています");
  await shot(page, "denied");
  await note.locator("button").click();
  await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, "settingsOpened") === true)).toBe(true);
  await expect(note).toHaveCount(0);
});

test("疑似マイクの音が16ビット、0.1秒ずつ届き、やめたらマイクを放す", async ({ page }) => {
  // Mac の許可に触れずに音を取るため、ここだけ Chromium で動かす
  const executablePath = process.env["OCTREE_TEST_CHROMIUM"] ?? chromium.executablePath();
  test.skip(!existsSync(executablePath), "Chromium が必要");
  const overview = await call(page, "get_overview", {});
  const browser = await chromium.launch({
    executablePath,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]
  });
  // Worklet の読み込みは Playwright の route を通らない
  const server = createServer((req, res) => {
    const file = req.url === "/" ? "/index.html" : (req.url ?? "");
    if (file !== "/index.html" && !/^\/assets\/[\w-]+\.(js|css)$/.test(file)) return res.writeHead(404).end();
    res.setHeader(
      "Content-Type",
      file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html"
    );
    res.setHeader("Content-Security-Policy", `script-src http://${req.headers.host}/assets/`);
    res.end(readFileSync("out/renderer" + file));
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw Error("listen");
    const tab = await browser.newPage();
    await tab.addInitScript((data) => {
      localStorage.setItem("octree.welcome.v1", "1");
      const devices = navigator.mediaDevices;
      const get = devices.getUserMedia.bind(devices);
      devices.getUserMedia = async (options) => {
        const stream = await get(options);
        Object.assign(window, { testMic: stream });
        return stream;
      };
      Object.assign(window, {
        octree: {
          on: () => () => {},
          call: (op: string) => ({ ok: true, value: op === "get_overview" ? data : { items: [] } }),
          voice: {
            start: () => Promise.resolve({ state: "listening", id: "fake", capture: true }),
            onText: () => () => {},
            audio: (id: string, pcm: Int16Array) => {
              if (
                id === "fake" &&
                pcm instanceof Int16Array &&
                pcm.length === 1600 &&
                pcm.some((x) => x !== 0)
              )
                document.body.dataset.heard = "yes";
            },
            cancel: () => {}
          }
        }
      });
    }, overview);
    await tab.goto(`http://127.0.0.1:${address.port}/`);
    await tab.locator(".ibx-row").first().waitFor();
    await tab.keyboard.press("n");
    await tab.locator("[data-ak-mic]:visible").click();
    await expect(tab.locator("body")).toHaveAttribute("data-heard", "yes");
    await tab.keyboard.press("Escape");
    await expect
      .poll(() => tab.evaluate(() => (window as Window & { testMic?: MediaStream }).testMic?.active))
      .toBe(false);
  } finally {
    server.close();
    await browser.close();
  }
});

test("Electron の画面から録音用の部品を読み込める", async ({ page }) => {
  const file = readdirSync("out/renderer/assets").find((f) => /^voice-worklet-.*\.js$/.test(f));
  if (!file) throw Error("voice worklet");
  await page.evaluate(async (name) => {
    const audio = new AudioContext({ sampleRate: 16000 });
    try {
      await audio.audioWorklet.addModule(new URL("assets/" + name, location.href).href);
      new AudioWorkletNode(audio, "octree-voice").disconnect();
    } finally {
      await audio.close();
    }
  }, file);
});

test("準備と確定が遅いときの表示。案件を移ったら、遅れて届いても送らない", async ({ app, page }) => {
  await ready(page);
  await row(page, "itm_D01").click();
  await shape(app, {});
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("octree:voice:start");
    ipcMain.removeHandler("octree:voice:stop");
    ipcMain.handle("octree:voice:start", async () => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      return { state: "listening", id: "test", capture: false };
    });
    ipcMain.handle("octree:voice:stop", async () => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      return "遅れた返事";
    });
  });
  await page.locator("[data-mic]").click();
  const bar = page.locator("[data-vsend]");
  await expect(bar).toHaveAttribute("aria-busy", "true");
  await expect(bar).not.toHaveAttribute("aria-busy", "true");
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.webContents.send("octree:voice:text", {
      id: "test",
      fixed: "Open Settings",
      draft: "<b>text</b>"
    })
  );
  await expect(page.locator(".voice-heard")).toHaveText("Open Settings<b>text</b>");
  await bar.click();
  await expect(bar).toBeDisabled();
  await page.locator("#itemNext").click();
  await expect(bar).toHaveCount(0);
  await page.waitForTimeout(950);
  expect(await called(app, "reply_by_voice")).toBe(0);
});

test("スレッドの返信には返信用の文が入る", async ({ page }) => {
  await ready(page);
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, "itm_P01").click();
  await expect(page.locator(".nt-title")).toBeVisible();
  await page.keyboard.press("r");
  const mic = page.locator("[data-ak-mic]:visible");
  await mic.click();
  await mic.click();
  await expect(page.locator("[data-ntin]")).toHaveValue(reply);
});
