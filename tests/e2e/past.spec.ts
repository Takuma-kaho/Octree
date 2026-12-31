import type { Page } from "@playwright/test";
import { edit, enterInbox, expect, get, row, test, waiting } from "./app";

const text = (s: string): string => `'${s.replaceAll("'", "''")}'`;
const HOUR = 3_600_000;
// 3日にわたる長いやり取り。途中で Claude Code から Codex に替わる
const SAID: [ago: number, engine: "claude_code" | "codex", said: string, title: string, body: string][] = [
  [
    52,
    "claude_code",
    "テーマ5のレポートを手伝ってほしい。まずフォルダの中身を見て、何が足りないか教えて。",
    "足りないのは、グラフ2枚と参考文献。",
    "目的・原理・方法は、もう直すところがないくらい書けている。先に測定データを表にまとめると、グラフと考察が続けて書ける。\n\n- 測定データ：3つの実験の分が、7つのファイルに分かれている\n- グラフ：まだ1枚もない\n- 考察：「理論とほぼ一致した」だけで、理由が書かれていない"
  ],
  [
    51,
    "claude_code",
    "測定データを表にまとめて。単位がファイルごとにバラバラだから、そろえてほしい。",
    "3つの実験の測定値を、それぞれ1つの表にまとめたよ。",
    "長さは mm、磁束密度は mT にそろえた。元のファイルは変えていない。\n\n| 距離 [mm] | B [mT] |\n|---|---|\n| 5 | 182 |\n| 10 | 121 |\n| 20 | 52.3 |\n| 30 | 26.1 |\n\nコイルの位置を変えたデータは、0 cm の行が2回ある。値はほぼ同じなので、平均にした。"
  ],
  [
    50,
    "claude_code",
    "グラフも作って",
    "両対数グラフを2枚作った。傾きは −1.94 になったよ。",
    "距離が 30 mm より遠いところに直線を当てると、傾きは −1.94。テキストの予想の −2 とよく合っている。\n\n5 mm と 10 mm の点は、直線から下に外れる。磁石の大きさが無視できない距離だから、これは正しい外れ方。"
  ],
  [
    28,
    "claude_code",
    "コイルの巻数って、結局何回だった？実際の値とどれくらいずれてる？",
    "計算では約129回。書いてある130回と、ずれは 1% もない。",
    "電流と磁束密度のグラフの傾き 0.54 mT/A から計算した値。コイルの半径を 0.15 m として出している。\n\n半径の読み取りが 1 mm ずれると、巻数は約1回ずれる。だから、129回と130回の差は、測り方の誤差の範囲に入っている。"
  ],
  [
    27,
    "claude_code",
    "表紙っている？",
    "いるよ。もう1ページ目に付いてる。",
    "学籍番号・氏名・共同実験者・実験日の4つとも入っているのを確かめた。"
  ],
  [
    2,
    "codex",
    "問4って何を聞かれてるの？",
    "2つのコイルの間隔を、半径と同じにすると磁場が一様になる理由。",
    "真ん中の磁場の式を位置で2回微分して、間隔が半径と同じときに 0 になることを見せるのが近道。\n\n間隔を変えた3本のグラフを並べると、真ん中が平らになるのがひと目でわかる。"
  ],
  [
    0.1,
    "codex",
    "残りは何？今日で終わらせたい。",
    "残りは参考文献と問4だけ。参考文献は、この2冊で書いていい？",
    "レポートは9ページまでできていて、本文と図に直すところはもうない。\n\n- 実験テキスト テーマ5：2章の原理、3章の方法\n- 電磁気学の教科書：5.3節のコイルの式\n\n参考文献が決まったら、問4を書いて、PDF を作り直して終わり。"
  ]
];
const PLAN = ["表にまとめる", "グラフを作る", "考察を書き直す", "課題の問4を書く", "PDF を作り直す"].map(
  (name, i) => ({
    name,
    estimate: i < 3 ? "✓" : "",
    weight: 1
  })
);
function longThread(dataDir: string): void {
  const now = Date.now();
  const messages = SAID.flatMap(([ago, engine, said, title, body], i) => {
    const at = now - ago * HOUR,
      last = i === SAID.length - 1;
    return [
      `(${text(`m${i}a`)},'itm_D06',${i * 2 + 1},'user',NULL,'message',NULL,${text(said)},'[]','[]','user',0,${at})`,
      `(${text(`m${i}b`)},'itm_D06',${i * 2 + 2},'agent','${engine}',${last ? "'question'" : "'report'"},${text(title)},${text(body)},'[]','[]','local_workspace',0,${at + 60_000})`
    ];
  });
  edit(
    dataDir,
    `BEGIN;
 DELETE FROM messages WHERE item_id='itm_D06';
 DELETE FROM artifacts WHERE item_id='itm_D06';
 DELETE FROM decisions WHERE item_id='itm_D06';
 INSERT INTO messages(id,item_id,seq,author_kind,engine,kind,headline,body,comments,attachments,trust,failed,at) VALUES ${messages.join(",")};
 UPDATE items SET title='テーマ5のレポートを仕上げる',source='codex',current_from_seq=${SAID.length * 2} WHERE id='itm_D06';
 UPDATE proposals SET question='参考文献は、この2冊で書いていい？' WHERE item_id='itm_D06' AND state='open';
 INSERT INTO artifacts(id,item_id,kind,name,data,trust)
  SELECT id||'_report','itm_D06','report','',${text(JSON.stringify({ kind: "report", total: "3 / 5", steps: PLAN }))},'local_workspace' FROM runs WHERE item_id='itm_D06' ORDER BY rowid DESC LIMIT 1;
 COMMIT;`
  );
}
// 目次から飛んで、動きが終わるまで
const topOf = (page: Page, n: number): Promise<number> =>
  page.locator(`[data-ex="${n}"]`).evaluate((el) => el.getBoundingClientRect().top);
const shot = async (page: Page, name: string): Promise<void> => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
};

test("過去はボタン1つで全部開き、目次から探せる。読んでいる途中も、下の操作と返信は使える", async ({
  page,
  dataDir,
  problems
}) => {
  await enterInbox(page);
  longThread(dataDir);
  await page.reload();
  await row(page, "itm_D06").click();
  // ふだんは最新の答えだけ。たたまずに全部出す
  await expect(page.locator("#item .itm-turn")).toHaveCount(1);
  await expect(page.locator("#item .itm-turn")).toContainText("PDF を作り直して終わり");
  await expect(page.locator("#item .itm-asked")).toHaveText(/残りは何？今日で終わらせたい。$/);
  await expect(page.locator("#item .is-clamp")).toHaveCount(0);
  await expect(page.locator("#item .pst-side h6")).toHaveText(["判断待ち", "進行中", "完了"]);
  await expect(page.locator("#item .pst-head")).toContainText("6件中 3件 完了");
  // 件数は出さない
  await expect(page.locator("#item .pst-btn")).toHaveText("前のやり取り");
  await shot(page, "item");

  await page.locator("#item [data-pst-open]").click();
  await expect(page.locator("#item .pst-me")).toHaveCount(7);
  await expect(page.locator("#item .pst-to")).toHaveCount(7);
  await expect(page.locator("#item .pst-sep .tk")).toHaveText("ここから Codex");
  await expect(page.locator("#item .pst-to.is-on")).toHaveText("残りは何？今日で終わらせたい。");
  await shot(page, "past");
  await page.locator('#item [data-pst-to="3"]').click();
  await expect.poll(() => topOf(page, 3)).toBeLessThan(200);
  await expect(page.locator("#item .pst-to.is-on")).toHaveText(/^コイルの巻数/);
  // 下の操作はそのまま。右はしに、最新へ戻るボタンが増える
  const latest = page.locator("#item .itm-dock [data-pst-latest]");
  await expect(latest).toBeVisible();
  await expect(page.locator("#item .itm-stack-opts .itm-op").first()).toBeVisible();
  await shot(page, "jump");
  // 読んでいるところのまま、返信を書ける
  await page.waitForTimeout(300);
  await page.keyboard.press("r");
  await expect(page.locator("[data-replyin]")).toBeFocused();
  expect(await topOf(page, 3)).toBeLessThan(200);
  await page.keyboard.press("Escape");
  // 乗せても動かない（動くと、左に伸びたボタンを押してしまう）
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  const at = await latest.boundingBox();
  await latest.hover();
  await page.waitForTimeout(400);
  expect(await latest.boundingBox()).toEqual(at);
  await latest.click();
  await expect(latest).toBeHidden();
  await expect(page.locator('#item [data-ex="6"] .pst-bub')).toBeInViewport();
  expect((await get(page, "itm_D06")).item.state).toBe("needs_decision");

  // 閉じても、最新の答えのもとになった入力だけは残る
  await page.locator("#item [data-pst-open]").click();
  await expect(page.locator("#item .pst-bub")).toHaveText("残りは何？今日で終わらせたい。");
  // 決めたあとは、選んだものと、いまの作業だけ
  await page.locator("#item .itm-op, #item .itm-go").first().click();
  if ((await get(page, "itm_D06")).item.state === "needs_decision") await page.keyboard.press("Enter");
  await expect.poll(async () => (await get(page, "itm_D06")).item.state).not.toBe("needs_decision");
  await page.locator('[data-nav="inbox"]').first().click();
  const { state } = (await get(page, "itm_D06")).item;
  await page.locator(`[data-tab="${state === "done" ? "done" : "progress"}"]`).click();
  await row(page, "itm_D06").click();
  await expect(page.locator("#newThreadView .pst-me")).toHaveCount(state === "done" ? 2 : 1);
  await shot(page, "thread");
  await page.locator("#newThreadView [data-pst-open]").click();
  await expect(page.locator("#newThreadView .pst-me")).toHaveCount(8);
  // 途中から Antigravity に替えても、ボタンの印は、エンジンごとに1つ
  edit(dataDir, `UPDATE messages SET engine='antigravity' WHERE item_id='itm_D06' AND engine='codex'`);
  await page.reload();
  await page.locator(`[data-tab="${state === "done" ? "done" : "progress"}"]`).click();
  await row(page, "itm_D06").click();
  await expect(page.locator("#newThreadView .pst-who > *")).toHaveCount(2);
  await shot(page, "marks");
  await shot(page, "thread-past");
  expect(problems).toEqual([]);
});

test("似た案件を束ねて、まとめて決めて、取り消せる", async ({ page, dataDir, problems }) => {
  await enterInbox(page);
  // 取り込み待ちを3件にする
  edit(
    dataDir,
    `UPDATE options SET next_kind='merge',next_state='in_progress',result_text='Merging' WHERE id IN
      (SELECT min(o.id) FROM options o JOIN proposals p ON p.id=o.proposal_id WHERE p.item_id IN ('itm_D07','itm_D12') GROUP BY p.item_id);
     DELETE FROM settings WHERE key='group_by'`
  );
  await page.reload();
  const all = await waiting(page);
  const merge = page.locator('.is-group[data-kind="merge"]'),
    kids = page.locator('[data-key="k-merge"] .is-kid');
  await expect(merge.locator("em")).toHaveText("3");
  await expect(kids.first()).not.toBeInViewport();
  await shot(page, "list");
  // 乗せたときの印は、優先度と時刻と同じ縦の列に並び、題の幅は変わらない
  const one = page.locator('.ibx-row[data-id="itm_D02"]'),
    edges = (sel: string): Promise<{ left: number; right: number }> =>
      one.locator(sel).evaluate((el) => {
        const { left, right } = el.getBoundingClientRect();
        return { left, right };
      });
  const [bars, time, line] = [await edges(".pri-bars"), await edges(".ibx-time"), await edges(".ibx-line")];
  await one.hover();
  const [flag, eye] = [await edges('[data-act="pri"] svg'), await edges('[data-act="hide"] svg')];
  expect(Math.abs((flag.left + flag.right) / 2 - (bars.left + bars.right) / 2)).toBeLessThan(1);
  expect(Math.abs(eye.right - time.right)).toBeLessThan(1);
  expect(await edges(".ibx-line")).toEqual(line);
  await shot(page, "hover");
  await page.locator("#viewOptions").click();
  await expect(page.locator("[data-vgroup]")).toHaveText(["なし", "似たもの", "プロジェクト", "来たところ"]);
  await shot(page, "menu");
  await page.keyboard.press("Escape");
  await merge.locator("[data-fold]").click();
  await expect(kids.first()).toBeInViewport();
  await merge.locator("[data-fold]").hover();
  await shot(page, "open");
  // 1往復だけの案件には、前のやり取りのボタンを出さない
  await row(page, "itm_D12").click();
  await expect(page.locator("#item .itm-turn").first()).toBeVisible();
  await expect(page.locator("#item .itm-asked .pst-bub")).toHaveCount(1);
  await expect(page.locator("#item [data-pst-open]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  // 開閉は残る。キーでも閉じられる
  await page.reload();
  await expect(kids.first()).toBeInViewport();

  // 片づく行は右へ抜けて消え、残る行は1コマも消えない（取り消したときも）
  await expect(page.locator(".ibx-list.is-entering")).toHaveCount(0);
  const watch = await page.evaluateHandle(() => {
    const seen = { out: 1, moved: 0, rest: 1, empty: 0 };
    const look = (): void => {
      const rows = [...document.querySelectorAll<HTMLElement>(".ibx-list > .ibx-row:not(.is-group)")];
      if (!rows.length) seen.empty++;
      for (const el of rows) seen.rest = Math.min(seen.rest, Number(getComputedStyle(el).opacity));
      for (const el of document.querySelectorAll(".is-kid.is-out")) {
        const css = getComputedStyle(el);
        seen.out = Math.min(seen.out, Number(css.opacity));
        seen.moved = Math.max(seen.moved, new DOMMatrix(css.transform).e);
      }
      requestAnimationFrame(look);
    };
    look();
    return seen;
  });
  await page.locator('[data-key="k-merge"] [data-group="go"]').click();
  await expect(merge).toHaveCount(0);
  await expect.poll(() => waiting(page)).toBe(all - 3);
  await expect(page.locator(".itm-toast b")).toHaveText("3件");
  await page.keyboard.press("z");
  await expect.poll(() => waiting(page)).toBe(all);
  await expect(merge.locator("em")).toHaveText("3");
  const seen = await watch.jsonValue();
  expect(seen).toMatchObject({ rest: 1, empty: 0 });
  expect(seen.out).toBeLessThan(0.2);
  expect(seen.moved).toBeGreaterThan(20);

  // 下書きは、中身を並べた画面で1通ずつ
  await page.locator('.is-group[data-kind="draft"] .ibx-line').click();
  const cards = page.locator(".ibx-card");
  await expect(cards).toHaveCount(2);
  await expect(cards.first().locator(".itm-draft .tx")).not.toBeEmpty();
  await expect(page.locator(".crumb-now")).toHaveText("返信の下書き");
  await shot(page, "page");
  // 人への返信に、同じ文をまとめて送るボタンは出さない
  await expect(page.locator('.ibx-page [data-group="ask"]')).toHaveCount(0);
  await cards.first().locator('[data-card="go"]').click();
  await expect(cards).toHaveCount(1);
  await expect.poll(() => waiting(page)).toBe(all - 1);
  await cards.first().locator('.itm-th [data-card="open"]').click();
  await expect(page.locator("#item .itm-draft")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cards).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ibx-tab.is-on")).toBeVisible();

  // 全員に伝える
  await merge.locator(".ibx-line").click();
  await page.locator('.ibx-page [data-group="ask"]').click();
  // ほかの返信と同じ入力欄。モデルは出さず、ファイルも全員に届く
  const field = page.locator(".ibx-page textarea[data-askall]"),
    send = page.locator(".ibx-page [data-ak-send]");
  await expect(field).toBeFocused();
  await expect(send).toBeDisabled();
  await expect(page.locator(".ibx-page [data-ak-model]")).toHaveCount(0);
  await page.locator(".ibx-page [data-ak-attach]").click();
  await expect(page.locator(".ibx-page .ak-tray")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ibx-page .ak-tray")).toHaveCount(0);
  await page
    .locator(".ibx-page [data-ak-file]")
    .setInputFiles({ name: "メモ.txt", mimeType: "text/plain", buffer: Buffer.from("memo") });
  await expect(page.locator(".ibx-page .ak-ref")).toContainText("メモ.txt");
  await page.keyboard.type("テストを足してから");
  await shot(page, "ask");
  // Esc で閉じても、書きかけは残る
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await page.locator('.ibx-page [data-group="ask"]').click();
  await expect(field).toHaveValue("テストを足してから");
  await page.keyboard.press("Enter");
  await expect.poll(() => waiting(page)).toBe(all - 4);
  for (const id of ["itm_D01", "itm_D07", "itm_D12"]) {
    const last = (await get(page, id)).messages.findLast((m) => m.author_kind === "user");
    expect(last).toMatchObject({ body: "テストを足してから", attachments: [{ name: "メモ.txt" }] });
  }
  // 取り消すと、伝えた文も欄に戻る。一覧の中でも同じ欄で、空なら外を押すと閉じる
  await expect(page.locator(".itm-toast b")).toHaveText("3件");
  await page.keyboard.press("z");
  await expect.poll(() => waiting(page)).toBe(all - 1);
  await page.locator('[data-key="k-merge"] [data-group="ask"]').click();
  const inList = page.locator(".ibx-list textarea[data-askall]");
  await expect(inList).toHaveValue("テストを足してから");
  await shot(page, "ask-list");
  await inList.fill("");
  await page.locator('[data-key="k-merge"] [data-ak-unref]').click();
  await page.locator(".ibx-bar").click({ position: { x: 380, y: 10 } });
  await expect(inList).toHaveCount(0);
  expect(problems).toEqual([]);
});
