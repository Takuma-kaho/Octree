import type { ElectronApplication, Page } from "@playwright/test";
import { call, called, edit, enterInbox, expect, openSettings, row, sentTo, shape, test } from "./app";

// プロジェクトを足す・変える（画面レイアウト P09）と、フォルダの場所の見せ方
type Project = {
  id: string;
  name: string;
  color: string;
  icon: string;
  archived: boolean;
  folders: { path: string }[];
};
const projects = async (page: Page): Promise<Project[]> =>
  (await call<{ projects: Project[] }>(page, "get_overview", {})).projects;
const one = async (page: Page, id: string): Promise<Project | undefined> =>
  (await projects(page)).find((p) => p.id === id);
const paths = async (page: Page, id: string): Promise<string[] | undefined> =>
  (await one(page, id))?.folders.map((f) => f.path);
const side = (page: Page, id: string) => page.locator(`#sideProjects [data-id="${id}"]`);
const dialog = (page: Page) => page.locator(".pe-dlg");
const toast = (page: Page) => page.locator("#toastLayer .itm-toast");
const field = (page: Page, name: string) => page.locator(`[data-pe-field="${name}"]`);
const start = (page: Page) => page.locator("#sideAddProject").click();
const from = (page: Page, what: string) => page.locator(`[data-pe-from="${what}"]`).click();
async function menu(page: Page, id: string, act?: string): Promise<void> {
  await side(page, id).click({ button: "right" });
  if (act) await page.locator(`[data-pe-act="${act}"]`).click();
}
// OS のフォルダ選びで、いつもこの場所を選んだことにする
const choose = (app: ElectronApplication, ...list: string[]): Promise<void> =>
  app.evaluate(({ dialog: os }, all) => {
    os.showOpenDialog = () => {
      const path = all.length > 1 ? all.shift() : all[0];
      return Promise.resolve(
        path ? { canceled: false, filePaths: [path] } : { canceled: true, filePaths: [] }
      );
    };
  }, list);
const LONG = "/Users/demo/Documents/しごと/2026/アプリ開発/photo-tools";

test("もうあるフォルダを選ぶと、その名前でできる。同じフォルダなら増やさず、アーカイブからは戻す", async ({
  app,
  page,
  problems
}) => {
  await enterInbox(page);
  await start(page);
  // キーだけで選べる。↑ は最後から
  await expect(page.locator('[data-pe-from="folder"]')).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.locator('[data-pe-from="url"]')).toBeFocused();
  await page.keyboard.press("ArrowDown");
  // 選ばずにやめたら、小窓はそのまま
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await choose(app, LONG);
  await page.locator('[data-pe-from="folder"]').click();
  await expect(dialog(page)).toHaveCount(0);
  const made = (await projects(page)).find((p) => p.name === "photo-tools");
  expect(made).toMatchObject({ color: "#E8833A", icon: "folder", folders: [{ path: LONG }] });
  const id = made?.id ?? "";
  await expect(side(page, id)).toHaveClass(/is-flash/);

  await start(page);
  await from(page, "folder");
  await expect(toast(page)).toContainText("もうプロジェクトになっています");
  await expect(dialog(page)).toHaveCount(0);
  await menu(page, id, "archive");
  await expect(side(page, id)).toHaveCount(0);
  await start(page);
  await from(page, "folder");
  await expect(toast(page)).toContainText("アーカイブから戻しました");
  await expect(side(page, id)).toBeVisible();
  expect((await projects(page)).filter((p) => p.name === "photo-tools")).toHaveLength(1);
  expect(problems).toEqual([]);
});

test("新しく作る。名前が空なら押せず、できる場所が見える。続けて押しても、途中で失敗しても、フォルダは1つ", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await shape(app, { create_folder: { wait: 150 }, create_project: { fail: 1 } });
  await start(page);
  await from(page, "new");
  const go = page.locator("[data-pe-go]");
  await expect(go).toBeDisabled();
  await expect(dialog(page)).not.toContainText("名前を入れてください");
  await field(page, "name").fill("Photo Tools");
  await expect(page.locator(".pe-path")).toHaveText("~/Octree/Projects/Photo Tools");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.locator(".pe-dlg .st-err")).toContainText("うまくいきませんでした");
  await expect(field(page, "name")).toHaveValue("Photo Tools");
  await go.click();
  await expect(dialog(page)).toHaveCount(0);
  expect(await called(app, "create_folder")).toBe(1);
  expect((await projects(page)).filter((p) => p.name === "Photo Tools")).toMatchObject([
    { folders: [{ path: "~/Octree/Projects/Photo Tools" }] }
  ]);
  // 答えだけが届かなかったときも、2つにならない
  await shape(app, { create_folder: { lose: 1 }, create_project: { lose: 1 } });
  await start(page);
  await from(page, "new");
  await field(page, "name").fill("Notes");
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Enter");
    await expect(page.locator(".pe-dlg .st-err")).toBeVisible();
    await expect(go).toBeEnabled();
  }
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  expect((await projects(page)).filter((p) => p.name === "Notes")).toMatchObject([
    { folders: [{ path: "~/Octree/Projects/Notes" }] }
  ]);
});

test("小窓を閉じたあとに終わったら、知らせだけを出す。戻るは前のページ、Esc は閉じる", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await start(page);
  await from(page, "new");
  await page.locator("[data-pe-back]").click();
  await expect(page.locator('[data-pe-from="new"]')).toBeVisible();
  await from(page, "new");
  await shape(app, { create_folder: { wait: 400 } });
  await field(page, "name").fill("Later");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(toast(page)).toContainText("Later を追加しました");
  await expect(page.locator("#sideProjects .is-flash")).toHaveCount(0);
  await expect(page.locator("#sideProjects")).toContainText("Later");
});

test("GitHub が切れていれば、つなぎ直しへ案内する。つながっていれば、探して選ぶだけで取り込む", async ({
  app,
  page,
  dataDir
}) => {
  await enterInbox(page);
  await start(page);
  await from(page, "github");
  await expect(dialog(page)).toContainText("GitHub の接続が切れています");
  await shape(app, {});
  await page.locator("[data-pe-link]").click();
  await expect.poll(() => called(app, "start_github_login")).toBe(1);
  await expect.poll(() => called(app, "connect")).toBe(1);
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator("#settings")).toBeHidden();

  edit(dataDir, "UPDATE connectors SET state='connected' WHERE service='github'");
  await start(page);
  await from(page, "github");
  const repos = page.locator("[data-pe-repo]");
  await expect(repos).toHaveCount(3);
  await expect(repos.first()).toContainText("memo-app");
  await expect(repos.first()).toContainText("非公開 · 2時間前に更新");
  await expect(repos.last()).toContainText("公開 · 7日前に更新");
  await field(page, "query").fill("zzz");
  await expect(dialog(page)).toContainText("見つかりません");
  await field(page, "query").fill("NOTES");
  await expect(repos).toHaveCount(1);
  await shape(app, { clone_repo: { wait: 200 } });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(repos.first()).toBeDisabled();
  await expect(dialog(page)).toHaveCount(0);
  expect((await projects(page)).at(-1)).toMatchObject({
    name: "open-notes",
    folders: [{ path: "~/Octree/Projects/open-notes" }]
  });

  // まだつないでいなければ、アプリを足すところへ
  edit(dataDir, "UPDATE connectors SET state='disconnected' WHERE service='github'");
  await start(page);
  await from(page, "github");
  await expect(dialog(page)).toContainText("まだつないでいません");
});

test("Git URL は、形が合うときだけ押せる。鍵の入った住所は、理由を出して断る", async ({ page }) => {
  await enterInbox(page);
  await start(page);
  await from(page, "url");
  const go = page.locator("[data-pe-go]"),
    url = field(page, "url");
  for (const bad of ["", "github.com/a/b", "http://github.com/a/b", "https://github.com", "file:///tmp/a"]) {
    await url.fill(bad);
    await expect(go, bad).toBeDisabled();
  }
  await url.fill("https://name:pass@github.com/a/b");
  await go.click();
  await expect(page.locator(".pe-dlg .st-err")).toContainText("名前とパスワード");
  await expect(url).toHaveValue("https://name:pass@github.com/a/b");
  // 鍵は、窓のどこにも残さない
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("pass");
  await url.fill("git@github.com:team/My_App.git");
  await expect(page.locator(".pe-dlg .st-err")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  expect((await projects(page)).at(-1)).toMatchObject({
    name: "My_App",
    folders: [{ path: "~/Octree/Projects/My_App" }]
  });
});

test("名前は、その行で書き換える。↵ かほかを押すと決まり、Esc と空は元のまま", async ({ page }) => {
  await enterInbox(page);
  const input = page.locator("[data-pe-name]");
  const open = (): Promise<void> => menu(page, "prj_02", "name");
  const name = async (): Promise<string | undefined> => (await one(page, "prj_02"))?.name;
  const was = await name();
  await open();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(was ?? "");
  // 行の名前の上に、ちょうど重なる
  const [a, b] = [await input.boundingBox(), await side(page, "prj_02").boundingBox()];
  expect(a && b && a.y >= b.y && a.y + a.height <= b.y + b.height && a.x > b.x).toBe(true);
  await input.fill("やめる");
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await open();
  await input.fill("  ");
  await page.keyboard.press("Enter");
  await expect(input).toHaveCount(0);
  expect(await name()).toBe(was);
  await open();
  await input.fill("喫茶のサイト");
  await page.keyboard.press("Enter");
  await expect(side(page, "prj_02")).toContainText("喫茶のサイト");
  await open();
  await input.fill("ミナト");
  await page.locator(".ibx-bar").click({ position: { x: 5, y: 5 } });
  await expect(side(page, "prj_02")).toContainText("ミナト");
  await expect(input).toHaveCount(0);
});

test("色とアイコンは、押したらすぐ変わる。続けて押しても、最後に押したものになる", async ({ app, page }) => {
  await enterInbox(page);
  await menu(page, "prj_03", "look");
  await expect(page.locator("[data-pe-color]")).toHaveCount(8);
  await expect(page.locator("[data-pe-icon]")).toHaveCount(12);
  await shape(app, { update_project: { waits: [300, 0, 0] } });
  for (const n of [1, 4, 6]) await page.locator("[data-pe-color]").nth(n).click();
  await page.locator('[data-pe-icon="heart"]').click();
  await expect(page.locator("[data-pe-color]").nth(6)).toHaveClass("is-on");
  await expect(page.locator("[data-pe-color].is-on")).toHaveCount(1);
  await expect.poll(() => one(page, "prj_03")).toMatchObject({ color: "#D4A72C", icon: "heart" });
  await expect(side(page, "prj_03").locator(".is-ic")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".pe-look")).toHaveCount(0);
  // 断られたら、元の色に戻して知らせる
  await shape(app, { update_project: { fail: 1 } });
  await menu(page, "prj_03", "look");
  await page.locator("[data-pe-color]").nth(0).click();
  await expect(toast(page)).toContainText("うまくいきませんでした");
  await expect(page.locator("[data-pe-color]").nth(6)).toHaveClass("is-on");
});

test("フォルダは、足すのも外すのもすぐ。外したものと、アーカイブは、右上の知らせから元に戻せる", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await choose(app, LONG);
  const before = (await paths(page, "prj_01")) ?? [];
  expect(before).toHaveLength(2);
  await menu(page, "prj_01", "folder");
  await page.locator("[data-pe-addf]").click();
  await expect(page.locator(".pe-folder")).toHaveCount(3);
  expect(await paths(page, "prj_01")).toEqual([...before, LONG]);
  // 同じフォルダは増えない
  await page.locator("[data-pe-addf]").click();
  await page.waitForTimeout(150);
  await expect(page.locator(".pe-folder")).toHaveCount(3);
  // ダブルクリックでも、外れるのは1つ
  await page.locator("[data-pe-rmf]").first().dblclick();
  await expect(page.locator(".pe-folder")).toHaveCount(2);
  await expect(toast(page)).toContainText("memo-app を外しました");
  // 小窓を開いたまま押せて、元の順に戻る
  await toast(page).locator("[data-undo]").click();
  await expect(page.locator(".pe-folder")).toHaveCount(3);
  expect(await paths(page, "prj_01")).toEqual([...before, LONG]);
  await page.locator("[data-pe-rmf]").last().click();
  await expect(page.locator(".pe-folder")).toHaveCount(2);
  await page.keyboard.press("z");
  await expect(page.locator(".pe-folder")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);

  await side(page, "prj_01").click();
  await menu(page, "prj_01", "archive");
  await expect(side(page, "prj_01")).toHaveCount(0);
  await expect(page.locator('[data-nav="inbox"]')).toHaveClass(/is-current/);
  await toast(page).locator("[data-undo]").click();
  await expect(side(page, "prj_01")).toBeVisible();
  await expect(toast(page)).toHaveCount(0);
});

test("設定の Projects も、同じメニューと部品。Esc は手前から閉じる", async ({ app, page }) => {
  await enterInbox(page);
  await openSettings(page, "projects");
  const at = page.locator('#settings [data-st-row="proj-prj_01"]'),
    more = page.locator('[data-st-proj="prj_01"]');
  await more.click();
  await expect(page.locator("[data-pe-act]")).toHaveCount(4);
  await more.click();
  await expect(page.locator("[data-pe-act]")).toHaveCount(0);
  for (const [act, part] of [
    ["name", "[data-pe-name]"],
    ["look", ".pe-look"],
    ["folder", ".pe-dlg"]
  ] as const) {
    await more.click();
    await page.locator(`[data-pe-act="${act}"]`).click();
    await expect(page.locator(part)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(part)).toHaveCount(0);
    await expect(page.locator("#settings")).toBeVisible();
  }
  await more.click();
  await page.locator('[data-pe-act="name"]').click();
  await page.locator("[data-pe-name]").fill("メモ");
  await page.keyboard.press("Enter");
  await expect(at.locator(".st-tt")).toHaveText("メモ");
  // 知らせは、設定の上に出て、押せる
  await more.click();
  await page.locator('[data-pe-act="archive"]').click();
  await expect(at).toHaveCount(0);
  await toast(page).locator("[data-undo]").click();
  await expect(at).toBeVisible();
  await choose(app, LONG);
  await page.locator("[data-st-newproj]").click();
  await from(page, "folder");
  await expect(page.locator("#settings .st-row.is-flash")).toContainText("photo-tools");
  await page.keyboard.press("Escape");
  await expect(page.locator("#settings")).toBeHidden();
});

test("長い場所は、前を省略して最後の名前を残す。乗せるかフォーカスで、全体が窓の中に出る", async ({
  app,
  page
}) => {
  await choose(app, LONG);
  // はじめて開いたときの画面
  await page.locator(".tr-skipall").click();
  await page.locator("[data-wl-folder]").click();
  const path = page.locator(`[data-path="${LONG}"]`),
    tip = page.locator(".fp-tip");
  await expect(path).toHaveText("…/しごと/2026/アプリ開発/photo-tools");
  await path.hover();
  await expect(tip).toHaveText(LONG);
  await page.mouse.move(1, 1);
  await expect(tip).toBeHidden();
  await page.locator("[data-wl-go]").click();
  await expect(page.locator("#sideProjects")).toContainText("photo-tools");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(700, 600));
  await openSettings(page, "projects");
  await page.locator("#settings").locator(path).focus();
  await expect(tip).toHaveText(LONG);
  const box = await tip.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 700 && box.y >= 0).toBe(true);
  // 短いものは、全部見えているので出さない
  await page.locator('[data-path="~/Developer/kissa-minato"]').focus();
  await expect(tip).toBeHidden();
});

test("名前を決めた ↵ を続けて押しても、開いている案件のメールは送らない", async ({ page, dataDir }) => {
  await enterInbox(page);
  await row(page, "itm_D04").click();
  await expect(page.locator("#item .itm-title")).toBeVisible();
  await menu(page, "prj_02", "name");
  await page.keyboard.type("ミナト");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  expect(sentTo(dataDir, "itm_D04")).toEqual([]);
  expect((await one(page, "prj_02"))?.name).toBe("ミナト");
});

test("作っているあいだに名前を直したら同じもの、全部を打ちかえたら別のもの。答えが届かなくても、直した名前で残る", async ({
  app,
  page
}) => {
  await enterInbox(page);
  const go = page.locator("[data-pe-go]");
  await shape(app, { create_folder: { wait: 300 } });
  await start(page);
  await from(page, "new");
  await field(page, "name").fill("Alpha");
  await page.keyboard.press("Enter");
  await page.keyboard.type(" one");
  await expect(go).toBeEnabled();
  // できたあとで全部を消して書いたら、できたものの名前は変えずに、もう1つ作る
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("Beta");
  await expect(page.locator(".pe-path")).toHaveText("~/Octree/Projects/Beta");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  const named = async (): Promise<string[]> =>
    (await projects(page)).flatMap((p) => (p.id.length > 6 ? [`${p.name} ${p.folders[0]?.path ?? ""}`] : []));
  expect(await named()).toEqual(["Alpha ~/Octree/Projects/Alpha", "Beta ~/Octree/Projects/Beta"]);

  // できたものの名前を変えるのに失敗しても、打ちかえたら別のもの
  await shape(app, { create_folder: { waits: [300] }, update_project: { fail: 1 } });
  await start(page);
  await from(page, "new");
  await field(page, "name").fill("Delta");
  await page.keyboard.press("Enter");
  await page.keyboard.type(" two");
  await expect(go).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(page.locator(".pe-dlg .st-err")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Eps");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  expect((await named()).slice(2)).toEqual(["Delta ~/Octree/Projects/Delta", "Eps ~/Octree/Projects/Eps"]);

  await shape(app, { create_project: { lose: 1 } });
  await start(page);
  await from(page, "new");
  await field(page, "name").fill("Gama");
  await page.keyboard.press("Enter");
  await expect(page.locator(".pe-dlg .st-err")).toBeVisible();
  await field(page, "name").fill("Gamma");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  expect((await named()).at(-1)).toBe("Gamma ~/Octree/Projects/Gama");
  expect(await named()).toHaveLength(5);
});

test("色を続けて変えて、答えを待つあいだに開き直しても、最後に押した色が選ばれている", async ({
  app,
  page
}) => {
  await enterInbox(page);
  await shape(app, { update_project: { wait: 300 } });
  await menu(page, "prj_01", "look");
  const color = (c: string) => page.locator(`[data-pe-color="${c}"]`);
  await color("#B7793B").click();
  await color("#D4A72C").click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await menu(page, "prj_01", "look");
  await expect(color("#D4A72C")).toHaveClass("is-on");
  await expect.poll(async () => (await one(page, "prj_01"))?.color).toBe("#D4A72C");
  await page.waitForTimeout(100);
  await expect(color("#D4A72C")).toHaveClass("is-on");
  // 残せなかった色は、そのあとに名前を変えていても、選ばれたままにしない
  await shape(app, { update_project: { wait: 300, fails: [1] } });
  await color("#B7793B").click();
  await page.keyboard.press("Escape");
  await menu(page, "prj_01", "name");
  await page.keyboard.type("メモ");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  await menu(page, "prj_01", "look");
  await expect.poll(async () => (await one(page, "prj_01"))?.name).toBe("メモ");
  await expect(color("#D4A72C")).toHaveClass("is-on");
});

test("プロジェクトを作る間も下書きと添付を保ち、やめても入力に戻る", async ({ page, app }) => {
  await enterInbox(page);
  await choose(app, "/Users/demo/Documents/new-work");
  await page.keyboard.press("n");
  const tag = page.locator('[data-ntmenu="proj"]'),
    input = page.locator("[data-ntin]");
  await input.fill("書きかけ");
  await page
    .locator("[data-ntfile]")
    .setInputFiles({ name: "memo.txt", mimeType: "text/plain", buffer: Buffer.from("memo") });
  await expect(page.locator("#newThreadView")).toContainText("memo.txt");
  await tag.click();
  await page.locator('[data-ntset="proj|none"]').click();
  await expect(tag.locator(".is-ic svg")).toBeVisible();
  await tag.click();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("[data-new-project]")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input).toBeFocused();
  await expect(tag).toContainText("プロジェクトなし");
  await tag.click();
  await page.locator("[data-new-project]").click();
  await from(page, "folder");
  await expect(tag).toContainText("new-work");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("書きかけ");
  await expect(page.locator("#newThreadView")).toContainText("memo.txt");
});

test("案件から作ったプロジェクトにそのまま移す", async ({ page, app }) => {
  await enterInbox(page);
  await choose(app, "/Users/demo/Documents/new-work");
  await row(page, "itm_D04").click();
  await page.locator("#itemMore").click();
  await page.locator('[data-mm="proj"]').click();
  await page.locator("[data-new-project]").click();
  await from(page, "folder");
  await expect(page.locator(".itm-meta")).toContainText("new-work");
});

test("スレッドから作ったプロジェクトには確認してから移す", async ({ page, app }) => {
  await enterInbox(page);
  await choose(app, "/Users/demo/Documents/new-work");
  await page.locator('[data-tab="progress"]').click();
  await row(page, "itm_P01").click();
  const tag = page.locator('.nt-tags [data-ntmenu="proj"]');
  await page.keyboard.press("s");
  await expect(page.locator(".nt-tag.is-stopped")).toBeVisible();
  await tag.click();
  await page.locator("[data-new-project]").click();
  await from(page, "folder");
  await expect(page.locator(".cf-box b")).toHaveText("「new-work」に移しますか？");
  await expect(tag).toContainText("メモアプリ");
  await expect(page.locator("[data-cf-no]")).toBeFocused();
  await page.locator("[data-cf-ok]").click();
  await expect(tag).toContainText("new-work");
});

test("プロジェクトを見ながら New thread を押すと、そのプロジェクトとフォルダから始まる", async ({
  page,
  problems
}) => {
  await enterInbox(page);
  const project = page.locator('#newThreadView [data-ntmenu="proj"]'),
    folder = page.locator('#newThreadView [data-ntmenu="folder"]'),
    write = page.locator("#newThreadView textarea").first();
  const back = () => page.locator("#navBack").click();
  // 全体の一覧からは、書いた文で決める
  await page.locator("#newThreadTop").click();
  await expect(project).toContainText("自動");
  await back();
  await side(page, "prj_02").click();
  await page.locator("#newThreadTop").click();
  await expect(project).toContainText("喫茶ミナト");
  await expect(folder).toContainText("kissa-minato");
  await back();
  await page.keyboard.press("n");
  await expect(project).toContainText("喫茶ミナト");
  // 書きかけは、選んでいたプロジェクトのまま続ける
  await write.fill("お知らせを直して");
  await side(page, "prj_01").click();
  await page.locator("#newThreadTop").click();
  await expect(write).toHaveValue("お知らせを直して");
  await expect(project).toContainText("喫茶ミナト");
  await write.fill("");
  await back();
  await page.locator("#newThreadTop").click();
  await expect(project).toContainText("メモアプリ");
  expect(problems).toEqual([]);
});

test("保存先は、その場だけ変えることも、設定でいつもの場所を変えることもできる", async ({
  app,
  page,
  problems
}) => {
  await enterInbox(page);
  // 選んだことにして、窓をどこから開こうとしたかを残す
  const picks = (path: string): Promise<void> =>
    app.evaluate(({ dialog: os }, chosen) => {
      os.showOpenDialog = ((options: { defaultPath?: string }) => {
        (globalThis as { startedAt?: string | undefined }).startedAt = options.defaultPath;
        return Promise.resolve({ canceled: false, filePaths: [chosen] });
      }) as typeof os.showOpenDialog;
    }, path);
  const startedAt = (): Promise<string | undefined> =>
    app.evaluate(() => (globalThis as { startedAt?: string }).startedAt);
  const place = page.locator(".pe-path"),
    change = page.locator("[data-pe-to]");
  await picks("/Volumes/Work");
  await start(page);
  await from(page, "new");
  await expect(place).toHaveText("~/Octree/Projects/…");
  await field(page, "name").fill("引っ越しの準備");
  await expect(place).toHaveText("~/Octree/Projects/引っ越しの準備");
  await change.click();
  await expect(place).toHaveText("/Volumes/Work/引っ越しの準備");
  await expect(field(page, "name")).toHaveValue("引っ越しの準備");
  await page.locator("[data-pe-go]").click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await projects(page)).at(-1)?.folders).toMatchObject([{ path: "/Volumes/Work/引っ越しの準備" }]);
  // 次は、いつもの場所に戻っている。取り込むときも、場所が見える
  await start(page);
  await from(page, "url");
  await expect(place).toHaveText("~/Octree/Projects/…");
  await field(page, "url").fill("https://github.com/me/shop.git");
  await expect(place).toHaveText("~/Octree/Projects/shop");
  await page.keyboard.press("Escape");

  await openSettings(page, "projects");
  const setting = page.locator('[data-st-row="projectFolder"]');
  await expect(setting).toContainText("~/Octree/Projects");
  await expect(page.locator('[data-st-row="threadFolder"]')).toContainText("~/Octree/Threads");
  await expect(setting.locator("[data-st-reset]")).toHaveCount(0);
  await setting.locator("[data-st-saveto]").click();
  await expect(setting).toContainText("/Volumes/Work");
  await page.locator("[data-st-newproj]").click();
  await from(page, "new");
  await field(page, "name").fill("旅行");
  await expect(place).toHaveText("/Volumes/Work/旅行");
  await page.keyboard.press("Escape");
  await setting.locator("[data-st-reset]").click();
  await expect(setting).toContainText("~/Octree/Projects");
  await page.locator("[data-st-close]").click();
  // フォルダを足すときは、いまのフォルダの隣から
  await menu(page, "prj_01", "folder");
  await page.locator("[data-pe-addf]").click();
  await expect.poll(startedAt).toMatch(/Developer$|^\/Users\/[^/]+$|^\/home\/[^/]+$/);
  expect(problems).toEqual([]);
});
