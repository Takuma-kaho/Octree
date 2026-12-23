// 試作品との既知の差分（アプリ側で意図して直す障害と、試作品にも共通する見回り課題）

export type KnownDifferenceId =
  | "practice-summary-matches-choice"
  | "sending-level-per-account"
  | "grace-revert-returns-to-decide"
  | "search-halfwidth-kana-dakuten"
  | "recent-follows-what-was-opened"
  | "storage-shows-real-sizes"
  | "background-thread-shows-its-mode"
  | "keys-list-has-stop"
  | "disconnect-wording";

export type KnownDifference = {
  id: KnownDifferenceId;
  summary: string;
  prototypeBehavior: string;
  intendedAppBehavior: string;
  affectedScenes: readonly string[];
  // アプリ側で修正が入ったときに、見比べで許容する領域のセレクタ（最小限に絞る）
  allowedSelectors: readonly string[];
};

const ITEMS = [
  ...Array.from({ length: 12 }, (_, i) => `D${String(i + 1).padStart(2, "0")}`),
  "W01",
  "W02",
  "W03"
];

export const KNOWN_DIFFERENCES: readonly KnownDifference[] = [
  {
    id: "practice-summary-matches-choice",
    summary: "はじめての練習のまとめが、決めるページで選んだ選択肢に合う",
    prototypeBehavior: "「先にテストを足して」を選んでも、最後のまとめが常に「マージを承認した」になる",
    intendedAppBehavior: "選んだ選択肢に応じてまとめの文が変わる（例：先にテストを頼んだ）",
    affectedScenes: ["tour-end-choice2"],
    allowedSelectors: [".tr-did"]
  },
  {
    id: "sending-level-per-account",
    summary: "送信レベル（任せる範囲）は、つないだアカウントごとに独立して効く",
    prototypeBehavior:
      "同じサービス（例：Gmail）の別アカウントでも、同じ相手への送信レベルが共有されてしまう",
    intendedAppBehavior: "送信レベルは案件が届いた1つのアカウントだけに保存・表示される",
    affectedScenes: ["settings-apps-second-account-sending"],
    allowedSelectors: [".st-md-detail"]
  },
  {
    id: "grace-revert-returns-to-decide",
    summary: "30秒待っている間に「先に聞く」へ戻すと、送られずに判断待ちへ戻る",
    prototypeBehavior: "待機中に設定を「先に聞く」へ戻しても30秒の送信待ちが止まらず送信されてしまう",
    intendedAppBehavior: "待機中の送信を取りやめ、下書きつきで To decide に戻す",
    affectedScenes: ["sending-grace-revert"],
    allowedSelectors: [".toast-layer", ".ibx-list"]
  },
  {
    id: "search-halfwidth-kana-dakuten",
    summary: "検索で半角カナの濁点・半濁点（例：「ｱﾌﾟﾘ」）が「アプリ」に当たる",
    prototypeBehavior:
      "1文字ずつ分解してから NFKC するため、「ﾌ」と「ﾟ」が分かれてしまい「アプリ」に当たらない",
    intendedAppBehavior: "文字列全体を正規化してから照合し、「ｱﾌﾟﾘ」でも「アプリ」の案件が見つかる",
    affectedScenes: ["search-halfwidth-kana"],
    // 見つかった分だけ箱が伸び、箱の影も動く
    allowedSelectors: ["#search"]
  },
  {
    id: "recent-follows-what-was-opened",
    summary: "サイドバーの Recent が、開いた案件に合わせて変わる",
    prototypeBehavior: "Recent は決まった5件のまま。案件を開いても並びが変わらない",
    intendedAppBehavior: "画面設計書 S01 のとおり、最近開いた案件を新しい順に出す",
    affectedScenes: [
      ...ITEMS.map((id) => `item-${id}`),
      "item-D01-artifact-beside",
      "item-D01-artifact-fullscreen",
      "item-D01-ask-answer",
      "item-D11-comment-pins",
      "item-D01-reply-model-picker",
      "item-D04-sending-menu",
      "item-D01-more-menu",
      "thread-P01",
      "thread-P03",
      "thread-C01",
      "thread-C05",
      "new-thread-idle",
      ...["model", "attach", "proj", "folder", "pri", "mode", "repeat"].map((m) => `new-thread-menu-${m}`),
      "thread-sent-finished",
      "keys-item"
    ],
    allowedSelectors: ["#sideRecent"]
  },
  {
    id: "storage-shows-real-sizes",
    summary: "設定の Data に、このパソコンで使っている本当の大きさを出す",
    prototypeBehavior: "「Items 31 MB · Logs 15 MB · Settings 2 MB」と、決まった数字を出す",
    intendedAppBehavior: "get_storage の値を出す",
    affectedScenes: ["settings-page-data"],
    allowedSelectors: ['[data-st-row="storage"]', ".st-card:has(.st-bar) > .st-row:first-child"]
  },
  {
    id: "background-thread-shows-its-mode",
    summary: "裏で動かした自動の作業（itm_C05）の任せ方に「裏で」と出す",
    prototypeBehavior: "任せ方を持っていないので、はじめの値の「先に確認する」が出る",
    intendedAppBehavior: "デモデータ仕様書 3章のとおり「裏で」を出す",
    affectedScenes: ["thread-C05"],
    allowedSelectors: ['[data-ntmenu="mode"]']
  },
  {
    id: "keys-list-has-stop",
    summary: "キーの一覧（Inbox）に、進行中の作業を止める・続ける S を載せる",
    prototypeBehavior: "止める・続けるキーがなく、一覧にもない",
    intendedAppBehavior: "選んでいる進行中の行に S が効くので、Inbox のキーの最後（6つ目）に出す",
    affectedScenes: ["keys-inbox"],
    allowedSelectors: ["#keys h6:nth-of-type(1) + .kg > div:nth-child(6)"]
  },
  {
    id: "disconnect-wording",
    summary: "つないだアプリの Disconnect の日本語を、確認の小窓の題と同じ「接続を解除」にする",
    prototypeBehavior: "「接続を切る」と出す（確認の小窓はない）",
    intendedAppBehavior: "ボタン → 確認（Gmailの接続を解除しますか？）→ 知らせを、同じ言葉でつなぐ",
    // 小窓の後ろにも、同じページが見えている
    affectedScenes: ["settings-page-apps", "settings-dialog-add-app", "settings-dialog-app-key"],
    allowedSelectors: ["[data-st-off]"]
  }
];

export type KnownSweepIssue = {
  sweep: "width" | "language" | "button";
  scope: string;
  detail: string;
  sameInPrototype: boolean;
  reason: string;
};

// 見回りで見つかったうち、試作品にも同じ問題がある項目を記録する（許容を緩めて隠さない）
export const KNOWN_SWEEP_ISSUES: readonly KnownSweepIssue[] = [
  {
    sweep: "button",
    scope: "item-D01-code-pane",
    detail: '押しても変化なし: .dif-more[data-difmore=""] label="ほか 22 行"',
    sameInPrototype: true,
    reason:
      'prototype/src/screens/item.js:1328 が `if (t.closest("[data-difmore]")) return;` のまま未実装で、省略行を展開できない'
  },
  {
    sweep: "button",
    scope: "item-D01-code-pane",
    detail: '押しても変化なし: .dif-more[data-difmore=""] label="ほか 4 行"',
    sameInPrototype: true,
    reason:
      'prototype/src/screens/item.js:1328 が `if (t.closest("[data-difmore]")) return;` のまま未実装で、省略行を展開できない'
  }
];

export function knownDifferencesForScene(sceneId: string): readonly KnownDifference[] {
  return KNOWN_DIFFERENCES.filter((d) => d.affectedScenes.includes(sceneId));
}
