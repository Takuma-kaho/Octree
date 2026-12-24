import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { call, edit, enterInbox, expect, row, test } from "./app";

test("ブラウザの画面は1枚ずつ入れ替え、次の作業でたたむ", async ({ page, app, dataDir, problems }) => {
  await enterInbox(page);
  const item_id = "itm_P01";
  const dir = join(dataDir, "files", item_id);
  mkdirSync(dir, { recursive: true });
  const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]!);
  for (const n of [1, 2]) writeFileSync(join(dir, `art_${n}.png`), Buffer.from(png, "base64"));
  // 見本の「いまの一言」が割り込まないように、次の予定を遠くに置く。
  edit(
    dataDir,
    `
    INSERT INTO demo_messages(run_id,due_at,message) SELECT id,9999999999999,'{}' FROM runs WHERE item_id='itm_P01';
    DELETE FROM messages WHERE item_id='itm_P01' AND seq>3;
    UPDATE messages SET body='Used the browser 2 times', work='{"kind":"used_browser","count":2,"steps":["Opened example.com","Typed"]}' WHERE id='msg_P01_3';
    UPDATE runs SET doing='{"kind":"note","text":"Typing","browser_id":"msg_P01_3"}' WHERE item_id='itm_P01';
  `
  );
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await row(page, item_id).click();
  await expect(page.locator(".nt-think")).toContainText("入力しています");
  const shot = page.locator(".nt-shot");
  await expect(shot).toHaveCount(0);
  const send = (event: object) =>
    app.evaluate(
      ({ BrowserWindow }, e) => BrowserWindow.getAllWindows()[0]!.webContents.send("octree:event", e),
      event
    );
  const detail = await call<{ messages: object[] }>(page, "get_item", { item_id });
  for (const n of [1, 2]) {
    const image = { name: "Browser.png", src: `file:itm_P01/art_${n}.png` };
    await send({ type: "thread.message", item_id, message: { ...detail.messages[2], image } });
    await expect(shot).toHaveAttribute("src", `app://octree/files/itm_P01/art_${n}.png`);
    await expect(shot).toBeVisible();
  }
  await send({ type: "run.doing", item_id, doing: { kind: "reading", text: "a.txt" } });
  await expect(shot).toBeHidden();
  await page.getByText("ブラウザで2回操作しました").click();
  await expect(shot).toBeVisible();
  await expect(page.locator(".nt-steps-in .nt-step")).toHaveText([
    "example.com を開きました",
    "入力しました"
  ]);
  expect(problems).toEqual([]);
});
