// 組み立てたアプリを、まっさらな Mac ではじめて開いた人と同じ道で動かす（配る前に release.mjs が呼ぶ）
// 空のホームを作って、その中で開く。本人のデータ、キーチェーン、ログイン項目には触らない
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { setTimeout as wait } from "node:timers/promises";

const app = resolve(process.argv[2] ?? "");
const home = mkdtempSync(join(tmpdir(), "octree-first-"));
const data = join(home, "Library/Application Support/Octree");
const active = join(data, "DevToolsActivePort");
const shots = "test-results/first-open";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

function check(ok, what) {
  if (!ok) throw new Error(what);
  process.stdout.write(`✓ ${what}\n`);
}
check(existsSync(join(app, "Contents/MacOS/Octree")), "アプリがある");
mkdirSync(shots, { recursive: true });

async function open(use) {
  rmSync(active, { force: true });
  // Dock から開いたときと同じ、短い PATH と少ない環境で
  const { USER, TMPDIR } = process.env;
  const child = spawn(
    join(app, "Contents/MacOS/Octree"),
    ["--remote-debugging-port=0", "--lang=en-US", "--use-mock-keychain", `--first-open-check=${home}`],
    {
      env: {
        HOME: home,
        CFFIXED_USER_HOME: home,
        USER,
        TMPDIR,
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        SHELL: "/bin/zsh"
      },
      stdio: "inherit"
    }
  );
  const ended = new Promise((done) => child.once("exit", done));
  const problems = [];
  try {
    let browser, page;
    for (let i = 0; i < 60 && !page; i++) {
      await wait(500);
      // 番号は、アプリが自分のデータの場所に書く。空のホームの中にあるので、ほかのアプリにはつながらない
      const port = existsSync(active) && readFileSync(active, "utf8").split("\n")[0];
      if (port) browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
      page = browser?.contexts().flatMap((c) => c.pages())[0];
    }
    if (!page) throw new Error("窓が開かない");
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    page.setDefaultTimeout(20_000);
    try {
      await use(page, (name) => page.screenshot({ path: join(shots, name + ".png") }));
    } catch (error) {
      await page.screenshot({ path: join(shots, "failed.png") }).catch(() => {});
      throw error;
    }
    check(problems.length === 0, "画面のエラーがない" + problems.join("\n"));
  } finally {
    child.kill("SIGTERM");
    const closed = await Promise.race([ended.then(() => true), wait(15_000, false)]);
    if (!closed) child.kill("SIGKILL");
    check(closed, "終わらせると、ちゃんと閉じる");
  }
}

try {
  await open(async (page, shot) => {
    check(existsSync(data), "データは、空のホームの中にできる");
    await page.locator(".tr-skipall").waitFor();
    await shot("1-practice");
    await page.locator(".tr-skipall").click();
    await page.locator("[data-wl-go]").waitFor();
    // エンジンを探し終わるまで
    await wait(4000);
    await shot("2-welcome");
    // エージェントが1つもなければ、入れるコマンドがその場に出る
    if (await page.locator("[data-wl-add]").count()) {
      await page.locator("[data-wl-add]").click();
      check(
        /^curl -fsSL https:/.test(await page.locator(".wl-how .st-mono").innerText()),
        "エージェントの入れ方が出る"
      );
      await shot("2-add-agent");
    }
    await page.locator("[data-wl-go]").click();
    await page.locator(".ibx-tab.is-on").waitFor();
    await shot("3-inbox");
    check(true, "練習 → はじめの画面 → 空の Inbox まで進める");
    await page.locator('[data-nav="settings"]').click();
    await page.locator('.st-toc [data-st-page="providers"]').click();
    await shot("4-providers");
    await page.locator('.st-toc [data-st-page="about"]').click();
    await page.locator("[data-st-checkupd]").waitFor();
    check((await page.locator(".st-doc").innerText()).includes(version), `版は ${version}`);
    await shot("5-about");
  });
  check((statSync(data).mode & 0o077) === 0, "データのフォルダは、本人だけが読める");
  await open(async (page, shot) => {
    await page.locator(".ibx-tab.is-on").waitFor();
    check((await page.locator(".tr-skipall").count()) === 0, "2回目は、練習から始まらない");
    await shot("6-again");
  });
} finally {
  rmSync(home, { recursive: true, force: true });
}
