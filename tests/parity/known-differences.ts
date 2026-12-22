// 試作品との既知の差分（アプリ側で意図して直す障害と、試作品にも共通する見回り課題）

export type KnownDifferenceId =
  | "practice-summary-matches-choice"
  | "sending-level-per-account"
  | "grace-revert-returns-to-decide"
  | "search-halfwidth-kana-dakuten";

export type KnownDifference = {
  id: KnownDifferenceId;
  summary: string;
  prototypeBehavior: string;
  intendedAppBehavior: string;
  affectedScenes: readonly string[];
  // アプリ側で修正が入ったときに、見比べで許容する領域のセレクタ（最小限に絞る）
  allowedSelectors: readonly string[];
};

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
    allowedSelectors: ["#searchBody"]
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
  },
  {
    sweep: "button",
    scope: "settings-app-key-dialog",
    detail: '押しても変化なし: .st-link[data-st-keylink=""] label="アプリパスワードを作る"',
    sameInPrototype: true,
    reason:
      "prototype/src/screens/settings.js:443 の `[data-st-keylink]` ボタンにクリック処理が結ばれておらず、押しても何も起きない"
  }
];

export function knownDifferencesForScene(sceneId: string): readonly KnownDifference[] {
  return KNOWN_DIFFERENCES.filter((d) => d.affectedScenes.includes(sceneId));
}
