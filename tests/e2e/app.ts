import { test as base, _electron, type ElectronApplication, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeWithTests } from "../orphan";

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
    env: { ...process.env, OCTREE_MODE: "demo", OCTREE_DATA_DIR: dataDir }
  });
  await closeWithTests(app);
  // OS の選ぶ窓は、テストからは閉じられない。出さずに、やめたことにする（選ぶテストは、自分で差し替える）
  await app.evaluate(({ clipboard, dialog }) => {
    // 使っている人のクリップボードには触らない。写したものは copied で見る
    clipboard.writeText = (text) => {
      (globalThis as { octreeCopied?: string }).octreeCopied = text;
      return Promise.resolve();
    };
    dialog.showOpenDialog = () => Promise.resolve({ canceled: true, filePaths: [] });
    dialog.showSaveDialog = () => Promise.resolve({ canceled: true, filePath: "" });
  });
  return app;
}

// 答えの届き方を変える。操作の名前ごとに決め、もう一度呼ぶと入れ替わる
// - wait：裏が答えを作ったあと、画面に届くまで（ミリ秒）。waits は1回ずつちがう待ち時間（使い切ったら wait）
// - lose：裏は受けたが、答えが届かない。fail：裏まで届かない。どちらも、はじめの n 回だけ
// fails：何回目の呼び出しが裏まで届かないか（1から）
export type Rule = { wait?: number; waits?: number[]; lose?: number; fail?: number; fails?: number[] };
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
      const nth = calls.filter((x) => x === name).length;
      if (rule.fails?.includes(nth) || (rule.fail && rule.fail-- > 0)) throw new Error(`no way to ${name}`);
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

// 最後に写した文
export const copied = (app: ElectronApplication): Promise<string | undefined> =>
  app.evaluate(() => (globalThis as { octreeCopied?: string }).octreeCopied);

export type Detail = {
  item: { id: string; state: string; connector_id: string | null; unread: boolean };
  draft: { body: string } | null;
  decision: { reply_text: string | null } | null;
  proposal: { options: { id: string; next_kind: string }[] } | null;
  messages: {
    author_kind: string;
    body: string | null;
    attachments: { kind: string; name: string }[];
    comments: { side: string; line: number; body: string }[];
  }[];
  ask: {
    turns: { question: string; answer: string; state: string; attachments: { name: string }[] }[];
    chats: { id: string; title: string }[];
  };
  automation_id: string | null;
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
  // 窓ができた直後は、まだ何も読みこんでいない（localStorage に触れない）ので、練習が出るまで待つ
  await page.locator(".tr-skipall").waitFor();
  // はじめてだけの知らせは、右上のボタンに重なるので出さない
  await page.evaluate(() => localStorage.setItem("octree.keysTip.v1", "1"));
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
// 動いているアプリのデータを、外から直す（待ち時間を縮める、ふつうは起きない形にする）
export function edit(dataDir: string, sql: string): void {
  const db = new DatabaseSync(join(dataDir, "app.db"));
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA foreign_keys=OFF; ${sql}`);
  db.close();
}
// 外へ送ったもの（文と、ファイルの数）。画面には出ないので、データを見る
export function sentTo(dataDir: string, item_id: string): { body: string; files: number }[] {
  const db = new DatabaseSync(join(dataDir, "app.db"), { readOnly: true });
  const rows = db.prepare("SELECT payload FROM outbound WHERE item_id=?").all(item_id);
  db.close();
  return rows.map(({ payload }) => {
    const { body, attachments } = JSON.parse(String(payload)) as { body: string; attachments: unknown[] };
    return { body, files: attachments.length };
  });
}
// 見本のエンジンの、答えるまでの間をなくす（送ったあとに呼ぶ）
export const hurry = (dataDir: string): void =>
  edit(dataDir, "UPDATE demo_answers SET due_at=0; UPDATE demo_messages SET due_at=0");
// 佐藤さんへの返信を「30秒後に送る」にして送り、続きのメールをすぐに n 通届かせる（ふつうは、少しあとに1通だけ）
export async function arrive(page: Page, dataDir: string, n = 1): Promise<void> {
  const item_id = "itm_D04";
  await call(page, "set_policy", {
    connector_id: "con_01",
    target: "佐藤 美咲",
    kind: "send_reply",
    level: "grace"
  });
  const option_id = (await get(page, item_id)).proposal?.options[0]?.id;
  await call(page, "decide", { item_id, option_id, draft_body: null });
  edit(
    dataDir,
    `BEGIN IMMEDIATE;
    UPDATE outbound SET send_after=0;
    UPDATE effect_outbox SET available_at=0 WHERE kind='send_outbound';
    WITH RECURSIVE more(i) AS (SELECT 1 WHERE ${n}>1 UNION ALL SELECT i+1 FROM more WHERE i<${n - 1})
      INSERT INTO effect_outbox (id,op_id,kind,payload,available_at,status,created_at)
      SELECT 'eff_more_'||i,op_id,kind,payload,1,status,created_at FROM effect_outbox, more WHERE kind='demo_arrival';
    UPDATE effect_outbox SET available_at=1 WHERE kind='demo_arrival';
    COMMIT`
  );
  await page.locator(".snd-toast").waitFor();
}
export const row = (page: Page, id: string) => page.locator(`.ibx-row[data-id="${id}"]`);
// ファイルを読むのに時間がかかる（fail は読めない、abort は途中でやめさせられる）ことにする。slow は、そのファイルだけの待ち時間
export const reads = (
  page: Page,
  how: { wait?: number; fail?: string; abort?: string; slow?: Record<string, number> }
): Promise<void> =>
  page.evaluate(({ wait = 0, fail = "", abort = "", slow = {} }) => {
    type Read = (this: FileReader, blob: Blob) => void;
    const proto = FileReader.prototype,
      kept = window as unknown as { read?: Read };
    const real = (kept.read ??= Reflect.get<FileReader, "readAsDataURL">(proto, "readAsDataURL"));
    proto.readAsDataURL = function (blob) {
      setTimeout(
        () => {
          if (fail && blob instanceof File && blob.name === fail)
            this.onerror?.(new ProgressEvent("error") as ProgressEvent<FileReader>);
          else if (abort && blob instanceof File && blob.name === abort)
            this.onabort?.(new ProgressEvent("abort") as ProgressEvent<FileReader>);
          else real.call(this, blob);
        },
        (blob instanceof File ? slow[blob.name] : undefined) ?? wait
      );
    };
  }, how);
export const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
// how：paste は貼りつけ、drop は落とす
export const give = (
  page: Page,
  selector: string,
  names: string[],
  how: "drop" | "paste" = "drop"
): Promise<void> =>
  page.locator(selector).evaluate(
    (at, { names, png, how }) => {
      const data = new DataTransfer();
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      for (const name of names)
        data.items.add(new File([bytes], name, { type: `image/${name.split(".").pop() ?? ""}` }));
      at.dispatchEvent(
        how === "drop"
          ? new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data })
          : new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data })
      );
    },
    { names, png: PNG, how }
  );
