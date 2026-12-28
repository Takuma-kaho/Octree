import type { Page } from "@playwright/test";

// 試作品とアプリで完全に同じ手順を実行するための共有ステップ定義
export type ParityScene = {
  id: string;
  run: (page: Page) => Promise<void>;
};

export type ParityGroup = {
  name: string;
  // グループ開始時の共通前処理（例：初回画面を飛ばして Inbox に入る）
  setup?: (page: Page) => Promise<void>;
  scenes: readonly ParityScene[];
};

// 試作品とアプリで、部品に書いてある値がちがうところ（試作品は短い値、アプリはコード定義書の値）。
// どちらの画面でも当たるセレクタにして、同じ手順を両方に流す
const PROJECT = { memo: "prj_01" } as const;
const either = (attr: string, ...values: string[]): string =>
  `:is(${values.map((v) => `[${attr}="${v}"]`).join(", ")})`;
export const row = (id: string): string => `.ibx-row${either("data-id", id, `itm_${id}`)}`;

// 練習のページの、出てくる動きが終わるまで待つ。何ページも続けて進む場面で使う。
// クリックは部品が止まって見えるまで待つだけなので、動きの終わりぎわに次へ進むと、最後の数ミリ秒だけ切れることがある
const landed = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    const parts = [...document.querySelectorAll(".tr-tx, .tr-card")];
    await Promise.allSettled(parts.flatMap((el) => el.getAnimations()).map((a) => a.finished));
    // 終わったことが、動きの記録にも届くまで
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });

const ALL_DECIDE_ITEMS = [
  "D01",
  "D02",
  "D03",
  "D04",
  "D05",
  "D06",
  "D07",
  "D08",
  "D09",
  "D10",
  "D11",
  "D12",
  "W01",
  "W02",
  "W03"
] as const;

const SETTINGS_PAGES = [
  "general",
  "appearance",
  "providers",
  "threads",
  "automations",
  "rules",
  "projects",
  "apps",
  "data",
  "about"
] as const;

// はじめての練習と準備の画面をスキップし、キー一覧の初回トーストも閉じて Inbox を整える
export async function enterCleanInbox(page: Page): Promise<void> {
  await page.locator(".tr-skipall").click();
  await page.locator("[data-wl-go]").click();
  await page.locator(".ibx-row").first().waitFor({ state: "visible" });
  // 初回のキーボード案内トーストが出ている場合は閉じて比較状態を揃える
  const tipDismiss = page.locator("[data-tip-x]");
  if ((await tipDismiss.count()) > 0) {
    await tipDismiss.click();
  }
}

// 1. はじめての練習（全11ページ＋決めるページの2択両方）と、はじめて開いたときの画面
export const FIRST_RUN_GROUP: ParityGroup = {
  name: "初回フロー（練習の全ページ・2択両方・ようこそ）",
  scenes: [
    {
      id: "tour-01-open",
      run: async (page) => {
        await page.locator(".tr-card.is-open").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-02-decide-choice1",
      run: async (page) => {
        await page.locator('.tr-card button[data-tr="next"]').click();
        await page.locator(".tr-card.is-decide").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-02-decide-choice2",
      run: async (page) => {
        await page.keyboard.press("2");
        await page.locator('.tr-card [data-tr="opt"][data-i="1"].is-on').waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-03-stop-working",
      run: async (page) => {
        // まず選択肢 1 で進めて全ページを通る
        await page.locator('.tr-card [data-tr="opt"][data-i="0"]').click();
        await page.locator(".tr-card.is-stop").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-03-stop-stopped",
      run: async (page) => {
        await page.locator('.tr-card [data-tr="halt"]').click();
        await page.locator(".tr-st .is-stop").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-03-stop-resumed",
      run: async (page) => {
        await page.locator('.tr-card [data-tr="halt"]').click();
        await page.locator('.tr-card button[data-tr="next"]').waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-04-hide",
      run: async (page) => {
        await page.locator('.tr-card button[data-tr="next"]').click();
        await page.locator(".tr-card.is-hide").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-05-why",
      run: async (page) => {
        await page.keyboard.press("x");
        await page.locator(".tr-card.is-why").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-06-send",
      run: async (page) => {
        await page.locator('.tr-card button[data-tr="next"]').click();
        await page.locator(".tr-card.is-send").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-07-talk-idle",
      run: async (page) => {
        await page.locator('.tr-card button[data-tr="next"]').click();
        await page.locator(".tr-card.is-talk").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-07-talk-said",
      run: async (page) => {
        await page.locator('.tr-card [data-tr="mic"]').click();
        await page.locator(".voice-bar").waitFor({ state: "visible" });
        await page.locator('.tr-card [data-tr="mic"]').click();
        await page.locator(".tr-said").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-08-pri-closed",
      run: async (page) => {
        await page.locator('.tr-card button[data-tr="next"]').click();
        await page.locator(".tr-card.is-pri").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-08-pri-menu",
      run: async (page) => {
        await page.locator('.tr-card [data-tr="pri"]').click();
        await page.locator(".tr-prih .ak-menu").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-09-top",
      run: async (page) => {
        await page.locator('.tr-prih [data-setpri="urgent"]').click();
        await page.locator(".tr-card.is-top").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-10-ask-idle",
      run: async (page) => {
        await page.locator('.tr-card button[data-tr="next"]').click();
        await page.locator(".tr-card.is-ask").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-10-ask-answered",
      run: async (page) => {
        await page.locator('.tr-card [data-tr="ask"]').click();
        await page.locator(".tr-ask").waitFor({ state: "visible" });
      }
    },
    {
      id: "tour-11-end-choice1",
      run: async (page) => {
        await page.locator('.tr-card button[data-tr="next"]').click();
        await page.locator(".tr-card.is-end").waitFor({ state: "visible" });
      }
    },
    {
      // 決めるページで選択肢 2 を選んだ経路のまとめ（既知差分 practice-summary-matches-choice の対象）
      id: "tour-end-choice2",
      run: async (page) => {
        await landed(page);
        await page.locator('.tr-card [data-tr="again"]').click();
        await landed(page);
        await page.locator('.tr-card button[data-tr="next"]').click();
        await landed(page);
        await page.locator('.tr-card [data-tr="opt"][data-i="1"]').click();
        await page.locator(".tr-card.is-stop").waitFor({ state: "visible" });
        await landed(page);
        await page.locator('.tr-card [data-tr="halt"]').click();
        await landed(page);
        await page.locator('.tr-card [data-tr="halt"]').click();
        await landed(page);
        await page.locator('.tr-card button[data-tr="next"]').click();
        await landed(page);
        await page.keyboard.press("x");
        await landed(page);
        await page.locator('.tr-card button[data-tr="next"]').click();
        await landed(page);
        await page.locator('.tr-card button[data-tr="next"]').click();
        await landed(page);
        await page.locator('.tr-card [data-tr="skip1"]').click();
        await landed(page);
        await page.locator('.tr-card [data-tr="pri"]').click();
        await landed(page);
        await page.locator('.tr-prih [data-setpri="urgent"]').click();
        await landed(page);
        await page.locator('.tr-card button[data-tr="next"]').click();
        await landed(page);
        await page.locator('.tr-card [data-tr="ask"]').click();
        await landed(page);
        await page.locator('.tr-card button[data-tr="next"]').click();
        await page.locator(".tr-card.is-end").waitFor({ state: "visible" });
      }
    },
    {
      id: "welcome",
      run: async (page) => {
        await page.locator('.tr-card [data-tr="finish"]').click();
        await page.locator("#welcome:not([hidden]) .wl-in").waitFor({ state: "visible" });
      }
    }
  ]
};

// 2. Inbox（タブ・並べ方・まとめ方・絞り込み・ホバー・優先度・理由つき非表示・知らせの帯）
export const INBOX_GROUP: ParityGroup = {
  name: "Inbox（タブ・並べ方・まとめ方・絞り込み・ホバー・メニュー・非表示・知らせ）",
  setup: enterCleanInbox,
  scenes: [
    {
      id: "inbox-to-decide-and-notice",
      run: async (page) => {
        await page.locator(".ibx-notice").waitFor({ state: "visible" });
      }
    },
    {
      id: "inbox-in-progress",
      run: async (page) => {
        await page.locator('.ibx-tab[data-tab="progress"]').click();
        await page.locator(row("P01")).waitFor({ state: "visible" });
      }
    },
    {
      id: "inbox-progress-sort-oldest",
      run: async (page) => {
        await page.locator("#viewOptions").click();
        await page.locator(either("data-vsort", "old", "oldest")).click();
        await page.locator("#viewOptions").click();
      }
    },
    {
      id: "inbox-done",
      run: async (page) => {
        await page.locator('.ibx-tab[data-tab="done"]').click();
        await page.locator(row("C01")).waitFor({ state: "visible" });
      }
    },
    {
      id: "inbox-sort-menu",
      run: async (page) => {
        await page.locator('.ibx-tab[data-tab="decide"]').click();
        await page.locator("#viewOptions").click();
        await page.locator(".ibx-view").waitFor({ state: "visible" });
      }
    },
    {
      id: "inbox-sort-newest",
      run: async (page) => {
        await page.locator(either("data-vsort", "new", "newest")).click();
        await page.keyboard.press("Escape");
        await page.mouse.move(640, 798); // メニューの幅が違うので、閉じたあとに乗る場所も違う
      }
    },
    {
      id: "inbox-sort-oldest",
      run: async (page) => {
        await page.locator("#viewOptions").click();
        await page.locator(either("data-vsort", "old", "oldest")).click();
        await page.keyboard.press("Escape");
        await page.mouse.move(640, 798); // メニューの幅が違うので、閉じたあとに乗る場所も違う
      }
    },
    {
      id: "inbox-group-project",
      run: async (page) => {
        await page.locator("#viewOptions").click();
        await page.locator(either("data-vsort", "pri", "priority")).click();
        await page.locator('[data-vgroup="project"]').click();
        await page.keyboard.press("Escape");
        await page.locator(".ibx-group").first().waitFor({ state: "visible" });
        await page.mouse.move(640, 798); // メニューの幅が違うので、閉じたあとに乗る場所も違う
      }
    },
    {
      id: "inbox-group-source",
      run: async (page) => {
        await page.locator("#viewOptions").click();
        await page.locator('[data-vgroup="source"]').click();
        await page.keyboard.press("Escape");
        await page.mouse.move(640, 798); // メニューの幅が違うので、閉じたあとに乗る場所も違う
      }
    },
    {
      id: "inbox-hide-fyi",
      run: async (page) => {
        await page.locator("#viewOptions").click();
        await page.locator('[data-vgroup="none"]').click();
        await page.locator("[data-vfyi]").click();
        await page.keyboard.press("Escape");
        await page.mouse.move(640, 798); // メニューの幅が違うので、閉じたあとに乗る場所も違う
      }
    },
    {
      id: "inbox-project-filter",
      run: async (page) => {
        await page.locator("#viewOptions").click();
        await page.locator("[data-vreset]").click();
        // アプリのはじめの値は「似たもの」。束ねない並びでくらべる
        await page.locator('[data-vgroup="none"]').click();
        await page.keyboard.press("Escape");
        await page.locator(`[data-nav="project"]${either("data-id", "memo", PROJECT.memo)}`).click();
      }
    },
    {
      id: "inbox-source-filter",
      run: async (page) => {
        await page.locator('[data-nav="inbox"]').click();
        await page.locator(`.ibx-chip${either("data-src", "cc", "claude_code")}`).click();
      }
    },
    {
      id: "inbox-row-hover",
      run: async (page) => {
        await page.locator('.ibx-chip[data-src="all"]').click();
        await page.locator(row("D01")).hover();
      }
    },
    {
      id: "inbox-priority-menu",
      run: async (page) => {
        await page.locator(`${row("D01")} [data-act="pri"]`).click();
        await page.locator(".ibx-prilayer .ak-menu").waitFor({ state: "visible" });
      }
    },
    {
      id: "inbox-hide-reason-dialog",
      run: async (page) => {
        await page.keyboard.press("Escape");
        await page.locator(row("D08")).hover();
        await page.locator(`${row("D08")} [data-act="hide"]`).click();
        await page.locator("[data-iwhyin]").fill("通知は不要");
      }
    },
    {
      id: "inbox-hide-reason-applied",
      run: async (page) => {
        await page.locator("[data-iwhyok]").click();
        await page.locator(".itm-toast").waitFor({ state: "visible" });
      }
    },
    {
      id: "inbox-notice-dismissed",
      run: async (page) => {
        await page.locator("[data-iundo]").click();
        await page.locator('[data-dismiss="con_04"]').click();
      }
    }
  ]
};

// 3. 案件全件（D01〜D12・W01〜W03）と各操作（相談・成果物・ピン・返信モデル・送信レベル・その他メニュー）
export const ITEMS_GROUP: ParityGroup = {
  name: "案件（D01〜D12・W01〜W03・相談・成果物・ピン・返信・送信レベル・その他）",
  setup: enterCleanInbox,
  scenes: [
    ...ALL_DECIDE_ITEMS.map((id): ParityScene => ({
      id: `item-${id}`,
      run: async (page) => {
        // 案件が開いていたら Inbox に戻ってから対象を開く
        if (await page.locator("#item").isVisible()) {
          await page.locator("#navBack").click();
          await page.locator("#inbox").waitFor({ state: "visible" });
        }
        await page.locator(row(id)).click();
        await page.locator("#item").waitFor({ state: "visible" });
        // 押したところに下の選択肢が来ると、乗せた色が付くかどうかが描く順で変わる
        await page.mouse.move(640, 798);
      }
    })),
    {
      id: "item-D01-artifact-beside",
      run: async (page) => {
        await page.locator("#navBack").click();
        await page.locator(row("D01")).click();
        await page.locator('#item [data-pane="0"]').click();
        await page.locator(".itm-pane .pane-canvas").waitFor({ state: "visible" });
        // 差分の行に乗ると、アプリだけコメントの ＋ が出る
        await page.mouse.move(640, 798);
      }
    },
    {
      id: "item-D01-artifact-fullscreen",
      run: async (page) => {
        await page.locator("[data-togglefull]").click();
        await page.locator("#item.is-full").waitFor({ state: "visible" });
      }
    },
    {
      id: "item-D01-ask-answer",
      run: async (page) => {
        await page.locator("[data-closepane]").click();
        await page.keyboard.press("a");
        await page.locator("[data-ak-chip]").first().click();
        // 答えのストリーミングが最後まで完了するのを待つ
        await page.locator(".ak-ai .ak-acts").first().waitFor({ state: "visible", timeout: 15_000 });
      }
    },
    {
      id: "item-D11-comment-pins",
      run: async (page) => {
        await page.locator("#navBack").click();
        await page.locator(row("D11")).click();
        await page.locator('#item [data-pane="0"]').click();
        await page.locator('.pane-foot [data-comment="1"]').click();
        // 予約フォームの入力欄とボタンにピンを2本立てる
        await page
          .locator(".pane-canvas .pv-form .fld")
          .first()
          .click({ position: { x: 40, y: 18 } });
        await page.locator(".pane-canvas .pv-form .btn").click({ position: { x: 60, y: 16 } });
        await page.locator(".pane-pin").nth(1).waitFor({ state: "visible" });
      }
    },
    {
      id: "item-D01-reply-model-picker",
      run: async (page) => {
        await page.locator("#navBack").click();
        await page.locator(row("D01")).click();
        await page.locator("#item [data-reply]").click();
        await page.locator(".itm-replywrap [data-ak-model]").click();
        await page.locator(".itm-replywrap .ak-pop").waitFor({ state: "visible" });
      }
    },
    {
      id: "item-D04-sending-menu",
      run: async (page) => {
        await page.locator("#navBack").click();
        await page.locator(row("D04")).click();
        await page.locator(".snd-chip").click();
        await page.locator(".snd-menu").waitFor({ state: "visible" });
      }
    },
    {
      id: "item-D01-more-menu",
      run: async (page) => {
        await page.locator("#navBack").click();
        await page.locator(row("D01")).click();
        await page.locator("#itemMore").click();
        await page.locator(".itm-mm").waitFor({ state: "visible" });
      }
    }
  ]
};

// 4. スレッド（P01・P03・C01・C05・New thread の全メニュー・送信後の作業ログ完了）
export const THREADS_GROUP: ParityGroup = {
  name: "スレッド（P01・P03・C01・C05・New thread 全メニュー・送信完了ログ）",
  setup: enterCleanInbox,
  scenes: [
    {
      id: "thread-P01",
      run: async (page) => {
        await page.locator('.ibx-tab[data-tab="progress"]').click();
        await page.locator(row("P01")).click();
        await page.locator("#newThreadView .nt-doc").waitFor({ state: "visible" });
      }
    },
    {
      id: "thread-P03",
      run: async (page) => {
        await page.locator("#navBack").click();
        await page.locator(row("P03")).click();
        await page.locator("#newThreadView .nt-doc").waitFor({ state: "visible" });
      }
    },
    {
      id: "thread-C01",
      run: async (page) => {
        await page.locator("#navBack").click();
        await page.locator('.ibx-tab[data-tab="done"]').click();
        await page.locator(row("C01")).click();
        await page.locator("#newThreadView .nt-doc").waitFor({ state: "visible" });
      }
    },
    {
      id: "thread-C05",
      run: async (page) => {
        await page.locator("#navBack").click();
        await page.locator(row("C05")).click();
        await page.locator("#newThreadView .nt-doc").waitFor({ state: "visible" });
      }
    },
    {
      id: "new-thread-idle",
      run: async (page) => {
        // 試作品は、前に見たスレッドのモデルから始まる（アプリは設定のモデル）。同じモデルのものを見てから開く
        await page.locator("#navBack").click();
        await page.locator('.ibx-tab[data-tab="progress"]').click();
        await page.locator(row("P01")).click();
        await page.locator("#newThreadView .nt-doc").waitFor({ state: "visible" });
        await page.locator("#newThreadTop").click();
        await page.locator(".nt-hero").waitFor({ state: "visible" });
      }
    },
    {
      id: "new-thread-menu-model",
      run: async (page) => {
        await page.locator("#newThreadView [data-ak-model]").click();
        await page.locator("#newThreadView .ak-pop").waitFor({ state: "visible" });
      }
    },
    {
      id: "new-thread-menu-attach",
      run: async (page) => {
        await page.locator("#newThreadView [data-ak-attach]").click();
        await page.locator("#newThreadView .ak-tray").waitFor({ state: "visible" });
      }
    },
    {
      id: "new-thread-menu-proj",
      run: async (page) => {
        await page.locator('#newThreadView [data-ntmenu="proj"]').click();
        await page.locator("#newThreadView .ak-menu").waitFor({ state: "visible" });
      }
    },
    {
      id: "new-thread-menu-folder",
      run: async (page) => {
        // フォルダがあるプロジェクト（memo）を選んでフォルダメニューを開く
        await page.locator(either("data-ntset", "proj|memo", `proj|${PROJECT.memo}`)).click();
        await page.locator('#newThreadView [data-ntmenu="folder"]').click();
        await page.locator("#newThreadView .ak-menu").waitFor({ state: "visible" });
      }
    },
    {
      id: "new-thread-menu-pri",
      run: async (page) => {
        await page.locator('#newThreadView [data-ntmenu="pri"]').click();
        await page.locator("#newThreadView .ak-menu").waitFor({ state: "visible" });
      }
    },
    {
      id: "new-thread-menu-mode",
      run: async (page) => {
        await page.locator('#newThreadView [data-ntmenu="mode"]').click();
        await page.locator("#newThreadView .ak-menu").waitFor({ state: "visible" });
      }
    },
    {
      id: "new-thread-menu-repeat",
      run: async (page) => {
        await page.locator("[data-ntrep]").click();
        await page.locator(".nt-rep-menu").waitFor({ state: "visible" });
      }
    },
    {
      id: "thread-sent-finished",
      run: async (page) => {
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
        await page.locator("[data-ntin]").fill("メモの検索を速くして");
        await page.locator("#newThreadView [data-ak-send]").click();
        // WORK_LOG の最後の一文まで流れ切るのを待つ
        await page
          .locator(".nt-now", { hasText: "変えたところを確かめています。終わったら、まとめて知らせます。" })
          .waitFor({ state: "visible", timeout: 25_000 });
      }
    }
  ]
};

// 5. 設定（全10ページ＋新規自動作業＋全7ダイアログ）
export const SETTINGS_GROUP: ParityGroup = {
  name: "設定（全10ページ・新規自動作業・全ダイアログ）",
  setup: async (page) => {
    await enterCleanInbox(page);
    await page.locator('[data-nav="settings"]').click();
    await page.locator("#settings .st-modal").waitFor({ state: "visible" });
  },
  scenes: [
    ...SETTINGS_PAGES.map((pg): ParityScene => ({
      id: `settings-page-${pg}`,
      run: async (page) => {
        await page.locator(`.st-toc [data-st-page="${pg}"]`).click();
        await page.locator(".st-doc").waitFor({ state: "visible" });
      }
    })),
    {
      id: "settings-automations-new",
      run: async (page) => {
        await page.locator('.st-toc [data-st-page="automations"]').click();
        await page.locator("[data-st-newauto]").click();
        await page.locator("[data-st-autoin]").waitFor({ state: "visible" });
      }
    },
    {
      id: "settings-dialog-add-app",
      run: async (page) => {
        await page.locator("[data-st-autocancel]").click();
        await page.locator('.st-toc [data-st-page="apps"]').click();
        await page.locator('[data-st-dlg="addApp"]').click();
        await page.locator(".st-dlg").waitFor({ state: "visible" });
      }
    },
    {
      id: "settings-dialog-app-key",
      run: async (page) => {
        await page.locator('[data-st-connect="gmail"]').click();
        await page.locator(".st-dlg.is-key").waitFor({ state: "visible" });
      }
    },
    {
      id: "settings-dialog-add-mcp",
      run: async (page) => {
        await page.locator(".st-dlg-h [data-st-dlgclose]").click();
        await page.locator('[data-st-dlg="addApp"]').click();
        await page.locator('[data-st-dlg="addMcp"]').click();
        await page.locator(".st-dlg").waitFor({ state: "visible" });
      }
    },
    {
      id: "settings-dialog-rule",
      run: async (page) => {
        await page.locator(".st-dlg-h [data-st-dlgclose]").click();
        await page.locator('.st-toc [data-st-page="rules"]').click();
        await page.locator("[data-st-newrule]").click();
        await page.locator("[data-st-rulein]").waitFor({ state: "visible" });
      }
    },
    {
      id: "settings-dialog-news",
      run: async (page) => {
        await page.locator(".st-dlg-h [data-st-dlgclose]").click();
        await page.locator('.st-toc [data-st-page="about"]').click();
        await page.locator('[data-st-dlg="news"]').click();
        await page.locator(".st-dlg").waitFor({ state: "visible" });
      }
    },
    {
      id: "settings-dialog-licenses",
      run: async (page) => {
        await page.locator(".st-dlg-h [data-st-dlgclose]").click();
        await page.locator('[data-st-dlg="licenses"]').click();
        await page.locator(".st-dlg").waitFor({ state: "visible" });
      }
    },
    {
      id: "settings-dialog-project-edit",
      run: async (page) => {
        await page.locator(".st-dlg-h [data-st-dlgclose]").click();
        await page.locator('.st-toc [data-st-page="projects"]').click();
        // アプリでは、小窓の代わりに、変えるものを選ぶメニュー
        await page.locator(`[data-st-editproj="memo"], [data-st-proj="${PROJECT.memo}"]`).click();
        await page.locator(".pe-layer > *").first().waitFor({ state: "visible" });
      }
    }
  ]
};

// 6. 検索（空・「請求」・「写真」・ヒットなし・半角カナ濁点）とキーボード一覧
export const SEARCH_AND_KEYS_GROUP: ParityGroup = {
  name: "検索（空・請求・写真・ヒットなし・半角カナ）とキーボード一覧",
  setup: enterCleanInbox,
  scenes: [
    {
      id: "search-empty",
      run: async (page) => {
        await page.locator("#searchOpen").click();
        await page.locator("#search:not([hidden])").waitFor({ state: "visible" });
      }
    },
    {
      id: "search-seikyu",
      run: async (page) => {
        await page.locator("#searchInput").fill("請求");
        await page.locator("#searchBody .sr-row").first().waitFor({ state: "visible" });
      }
    },
    {
      id: "search-shashin",
      run: async (page) => {
        await page.locator("#searchInput").fill("写真");
        await page.locator("#searchBody .sr-row").first().waitFor({ state: "visible" });
      }
    },
    {
      id: "search-no-result",
      run: async (page) => {
        await page.locator("#searchInput").fill("該当なしテストxyz");
        await page.locator(".search-empty").waitFor({ state: "visible" });
      }
    },
    {
      // 既知差分 search-halfwidth-kana-dakuten の対象（アプリ修正後も通るように記録済み）
      id: "search-halfwidth-kana",
      run: async (page) => {
        await page.locator("#searchInput").fill("ｱﾌﾟﾘ");
      }
    },
    {
      id: "keys-inbox",
      run: async (page) => {
        await page.keyboard.press("Escape");
        await page.locator("#search").waitFor({ state: "hidden" });
        await page.locator("#keysOpen").click();
        await page.locator("#keys .box").waitFor({ state: "visible" });
      }
    },
    {
      id: "keys-item",
      run: async (page) => {
        await page.keyboard.press("Escape");
        await page.locator(row("D01")).click();
        await page.locator("#keysOpen").click();
        await page.locator("#keys .box").waitFor({ state: "visible" });
      }
    }
  ]
};

export const ALL_PARITY_GROUPS: readonly ParityGroup[] = [
  FIRST_RUN_GROUP,
  INBOX_GROUP,
  ITEMS_GROUP,
  THREADS_GROUP,
  SETTINGS_GROUP,
  SEARCH_AND_KEYS_GROUP
];
