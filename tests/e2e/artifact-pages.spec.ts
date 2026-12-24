import { artifactImports, bindFolder } from "../../app/main/files/artifacts";
import { transaction } from "../../app/main/db";
import { Storage } from "../../app/main/files/storage";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { call, closeSettings, enterInbox, expect, openSettings, row, test } from "./app";

function seed(dir: string, item: string, html: string, script: string) {
  const key = randomUUID();
  const root = join(dir, item);
  mkdirSync(root);
  writeFileSync(join(root, "index.html"), html);
  writeFileSync(join(root, "next.html"), "<h1>確認画面</h1>");
  writeFileSync(join(root, "app.js"), script);
  writeFileSync(join(root, "style.css"), "body{color:rgb(45,60,51)}");
  const path = join(dir, "app.db");
  const db = new DatabaseSync(path);
  bindFolder(db, key, root);
  const { files, html_pages } = transaction(db, () =>
    artifactImports(db, key, new Storage(db, path), item).prototype([
      { name: "予約", path: "index.html" },
      { name: "確認", path: "next.html" }
    ])
  );
  const data = { kind: "prototype", demo: null, html_pages };
  writeFileSync(join(root, "index.html"), "<h1>変更後</h1>");
  db.prepare(
    "INSERT INTO artifacts(id,item_id,message_id,name,kind,trust,data,pages) VALUES(?,?,?,?,?,?,?,?)"
  ).run(
    "art_" + key,
    item,
    item === "itm_D11" ? "msg_D11_1" : null,
    "喫茶ミナト",
    "prototype",
    "local_workspace",
    JSON.stringify(data),
    JSON.stringify(files)
  );
  db.exec("DELETE FROM artifacts WHERE id='art_D11_1'");
  db.close();
  return "octree-page://0-" + key + "/";
}
const sample = `<link rel="stylesheet" href="style.css"><style>
*{box-sizing:border-box}body{background:#f8f6ef;font:14px system-ui;margin:0;padding:26px 8%}header{display:flex;align-items:center;justify-content:space-between;letter-spacing:3px;font:18px serif}small{font:10px system-ui;letter-spacing:3px}hr{border:0;border-top:1px solid #d2d6c9;margin:22px 0}h1{font:28px serif;margin:24px 0 6px}p{color:#788577;font-size:12px;margin:0 0 24px}label{display:block;margin:16px 0 6px;font-weight:600;font-size:12px}input,button{font:14px system-ui;width:100%;padding:12px;border:1px solid #ccd2c8;border-radius:7px;background:white;color:inherit}button{background:#295746;color:white;border:0;margin:24px 0;font-weight:bold}section{display:grid;grid-template-columns:2fr 1fr;gap:16px}
</style><header>喫茶ミナト<small>MINATO COFFEE</small></header><hr><h1>お席のご予約</h1><p>窓辺の席で、ゆっくりとお過ごしください。</p>
<section><div><label>ご来店日</label><input value="3月8日（土）"></div><div><label>人数</label><input value="2名"></div></section>
<label>お時間</label><input value="12:30"><label>お名前</label><input value="中村 陽"><label>電話番号（必須）</label><input placeholder="090-0000-0000"><button>予約内容を確認する</button><script src="app.js"></script>`;
const panel = ".pane-canvas iframe";
test("写しを触り、部品にピンを付け、ページを切り替える", async ({ app, page, dataDir, problems }) => {
  await enterInbox(page);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 800));
  await openSettings(page, "appearance");
  await page.locator('[data-st-set="theme|dark"]').click();
  await closeSettings(page);
  seed(
    dataDir,
    "itm_D11",
    sample,
    'document.querySelector("button").onclick=e=>e.target.textContent="確認しました";document.body.dataset.ready=""'
  );
  await row(page, "itm_D11").click();
  const shot = async (name: string) => {
    if (process.env["OCTREE_ART_SHOTS"]) {
      await page.waitForTimeout(550);
      await page.screenshot({ path: join(process.env["OCTREE_ART_SHOTS"], name + ".png"), scale: "css" });
    }
  };
  await expect(page.frameLocator(".itm-page iframe").locator("h1"), problems.join("\n")).toHaveText(
    "お席のご予約"
  );
  // 試作品が出ているあいだも、文の中のリンクは外のブラウザで開ける
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openExternal = (url) => Promise.resolve(void opened.push(url));
  });
  await page.evaluate(() => {
    const link = document.createElement("a");
    Object.assign(link, { href: "https://example.org/", target: "_blank", rel: "noopener", id: "outside" });
    document.body.append(link);
    link.click();
    link.remove();
  });
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened))
    .toEqual(["https://example.org/"]);
  await shot("card");
  await page.locator(".itm-page").click();
  const frame = page.frameLocator(panel);
  const button = frame.locator("button");
  await expect(frame.locator("body")).toHaveCSS("color", "rgb(45, 60, 51)");
  await shot("panel");
  // 色は先に付く。ボタンの動きが入るのを待ってから押す
  await expect(frame.locator("body[data-ready]")).toHaveCount(1);
  await button.click();
  await expect(button).toHaveText("確認しました");
  // 触っている途中で案件が新しくなっても、枠は作り直さない
  for (const priority of ["high", "low", "medium"])
    await call(page, "set_priority", { item_id: "itm_D11", priority });
  await call(page, "set_setting", { changes: { sound: false } });
  await page.waitForTimeout(300);
  await expect(button).toHaveText("確認しました");
  await page.locator('.pane-foot [data-comment="1"]').click();
  const rect = await button.boundingBox();
  if (!rect) throw Error();
  await page.mouse.click(rect.x + rect.width / 2, rect.y + 10);
  await expect(page.locator(".pane-pin")).toBeVisible();
  await shot("pin");
  const detail = await call<{ pins: { path: string }[] }>(page, "get_item", { item_id: "itm_D11" });
  expect(detail.pins.at(-1)?.path).toContain("|button|確認しました");
  await page.keyboard.press("Escape");
  await page.locator('[data-device="tablet"]').click();
  await expect(button).toHaveText("確認しました");
  await expect
    .poll(async () => {
      const b = await button.boundingBox(),
        pin = await page.locator(".pane-pin").boundingBox();
      return b && pin ? Math.abs(b.y + 10 - pin.y - pin.height) : Infinity;
    })
    .toBeLessThan(3);
  await page.locator("[data-pagemenu]").click();
  await page.locator('[data-page="1"]').click();
  await expect(frame.locator("h1")).toHaveText("確認画面");
  await expect(page.locator(".pane-pin")).toHaveCount(0);
  await page.locator('.pane-foot [data-comment="0"]').click();
  await frame.locator("h1").click();
  // Playwright のキーは Electron の before-input-event を通らない。
  await app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0]!.webContents;
    wc.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    wc.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  });
  await expect(page.locator(panel)).toHaveCount(0);
});

test("試作品の通信・移動・アプリと他案件の読み取りを遮断する", async ({ app, page, dataDir }) => {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url ?? "");
    res.end("bad");
  });
  server.on("upgrade", (_, socket) => {
    hits.push("ws");
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const base = "http://127.0.0.1:" + addr.port;
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      Object.assign(globalThis, { opened });
      shell.openExternal = (url) => Promise.resolve(void opened.push(url));
    });
    await enterInbox(page);
    const other = seed(dataDir, "itm_D01", '<h1>秘密</h1><script src="app.js"></script>', "bad.push('leak')");
    writeFileSync(
      join(dataDir, "files", "itm_D01", "art_x.png"),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64"
      )
    );
    const url = seed(
      dataDir,
      "itm_D11",
      `<body><a href="${base}/link">link</a><form action="${base}/form"></form>
    <img src="${base}/img"><script src="${base}/script"></script>
    <script>window.bad=[];try{parent.document.body;bad.push("parent")}catch{}
    if(window.octree||window.require||window.RTCPeerConnection) bad.push("bridge");

    for(const name of ["${base}/fetch","app://octree/files/itm_D01/art_x.png","${other}"])fetch(name).then(()=>bad.push(name)).catch(()=>{});
    try{new WebSocket("${base.replace("http", "ws")}/ws")}catch{}
    try{window.open("${base}/open")}catch{}
    try{top.location="${base}/top"}catch{}

    parent.postMessage({path:"fake",x:1,y:1},"*");
    document.body.dataset.ready="yes";
    </script><img src="app://octree/files/itm_D01/art_x.png" onload="bad.push('file')"><script src="${other}app.js"></script><iframe src="${other}"></iframe>
`,
      ""
    );
    await row(page, "itm_D11").click();
    await page.locator(".itm-page").click();
    const frame = page.frameLocator(panel);
    await expect(frame.locator("body")).toHaveAttribute("data-ready", "yes");
    await frame.locator("a").click();
    await expect(frame.locator("body")).toHaveAttribute("data-ready", "yes");
    await frame.locator("body").evaluate((_, other) => {
      location.href = other;
    }, other);
    await page.waitForTimeout(500);
    expect(
      await frame
        .locator("body")
        .evaluate(() => [location.href, (window as unknown as { bad: string[] }).bad])
    ).toEqual([url, []]);
    await page
      .frameLocator(".itm-page iframe")
      .locator("form")
      .evaluate((el: HTMLFormElement) => el.submit());
    await frame.locator("body").evaluate((el, base) => {
      const meta = document.createElement("meta");
      meta.httpEquiv = "refresh";
      meta.content = "0;url=" + base + "/meta";
      el.append(meta);
    }, base);
    await page.waitForTimeout(400);
    expect(hits).toEqual([]);
    expect(app.windows()).toHaveLength(1);
    expect(await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual([]);
    expect(page.url()).toContain("app://octree/");
    expect((await call<{ pins: unknown[] }>(page, "get_item", { item_id: "itm_D11" })).pins).toHaveLength(0);
  } finally {
    server.close();
  }
});

test("別のコピーから外のファイル・リンク・隠しファイル・上限を超えたページを渡せない", async ({
  dataDir
}) => {
  const { createBackend } = await import("../../app/main/ops/entry");

  const { symlinkSync } = await import("node:fs");
  const backend = createBackend({ path: join(dataDir, "app.db") });
  try {
    const cwd = join(dataDir, "copy");
    mkdirSync(cwd);
    const outside = join(dataDir, "index.html");
    writeFileSync(outside, "<h1>外</h1>");
    symlinkSync(outside, join(cwd, "link.html"));
    writeFileSync(join(cwd, ".hidden.html"), "<h1>秘密</h1>");
    writeFileSync(join(cwd, "big.html"), "<h1>" + "a".repeat(2 * 1024 * 1024));
    writeFileSync(join(cwd, "ok.html"), "<h1>確認</h1>");
    bindFolder(backend.db, "run_P01", cwd);
    const add = (path: string) =>
      backend.call(
        "add_artifact",
        { name: "画面", content: { kind: "prototype", pages: [{ name: "予約", path }] } },
        { actor: "agent", id: "run_P01" }
      );
    for (const path of [outside, "../index.html", "link.html", ".hidden.html", "big.html"])
      expect(add(path)).toMatchObject({
        ok: false,
        error: { code: path === "big.html" ? "too_large" : "invalid_request" }
      });
    expect(add("ok.html")).toMatchObject({ ok: true });
  } finally {
    backend.close();
  }
});
