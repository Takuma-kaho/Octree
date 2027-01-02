// 試作品との既知の差分（アプリ側で意図して直す障害と、試作品にも共通する見回り課題）

export type KnownDifferenceId =
  | "add-provider-dialog"
  | "save-location"
  | "hidden-model-line"
  | "outside-apps-and-arrivals"
  | "settings-input-focus"
  | "account-login-and-replies"
  | "live-voice"
  | "resume-after-limit"
  | "notification-switch"
  | "practice-summary-matches-choice"
  | "sending-level-per-account"
  | "grace-revert-returns-to-decide"
  | "search-halfwidth-kana-dakuten"
  | "recent-follows-what-was-done"
  | "storage-shows-real-sizes"
  | "background-thread-shows-its-mode"
  | "keys-list-has-stop"
  | "project-parts-are-separate"
  | "project-menu-replaces-dialog"
  | "thread-streams-what-it-is-doing"
  | "connections-in-one-list"
  | "add-dialog-shows-found"
  | "licenses-list-what-is-inside"
  | "practice-landscapes"
  | "setup-asks-notifications"
  | "practice-glow"
  | "start-without-project"
  | "attach-file-only"
  | "similar-in-group-menu"
  | "past-as-bubbles"
  | "hover-icons-in-columns"
  | "thread-actions-in-one-bar"
  | "only-says-thinking"
  | "ask-floating-actions"
  | "see-through-notices"
  | "change-within-reach"
  | "news-of-this-version";

export type KnownDifference = {
  id: KnownDifferenceId;
  summary: string;
  prototypeBehavior: string;
  intendedAppBehavior: string;
  affectedScenes: readonly string[];
  // アプリ側で修正が入ったときに、見比べで許容する領域のセレクタ（最小限に絞る）
  allowedSelectors: readonly string[];
  // やめた動き。動きの見比べで、アプリになくてよいもの
  droppedMotions?: readonly string[];
  // 足した動き。名前の始まりで指す（`名前@` なら、その動きを付けたもの全部）
  addedMotions?: readonly string[];
};

// 見た目の決まりごと変えたものは、試作品のほうに同じ決まりを当ててからくらべる（場面ごとに隠すと、ほかのずれまで見えなくなる）
// - 太い線で目立たせず、背景の色だけにする
// - 入力欄は、書いているあいだも枠を光らせない
// - 一覧の左に、まとめを開く矢印の列を空ける。案件とスレッドの本文は広くする
// - 見本だけは、まとめ方を None にして始める。はじめの値（Similar）と違うので、並べ方のボタンに印が付く
export const PROTOTYPE_CSS = `
.itm-turn.is-fail { box-shadow: none; background: color-mix(in srgb, #E0453A 7%, transparent); }
.ak-md blockquote { padding: 8px 12px; border: 0; border-radius: 8px; background: var(--hover); }
.ak-pop .rail > .seg-thumb { right: 9px; left: 9px; width: auto; margin: -8px 0; padding: 8px 0; box-sizing: content-box; border-radius: 9px; background: var(--selected); }
.ak-pop .ms:focus-within { border-bottom-color: var(--faint); }
.ak-comp:focus-within { border-color: var(--hair); box-shadow: 0 1px 2px rgba(0, 0, 0, .05); }
.nt-cmp.is-hero .ak-comp:focus-within { border-color: color-mix(in srgb, var(--fg) 12%, transparent); box-shadow: 0 12px 32px -20px rgba(0, 0, 0, .5); }
.st-cmp .ak-comp:focus-within { border-color: var(--hair); }
.st-inp:focus { border-color: var(--hair); box-shadow: none; }
.st-search:not(:hover):focus-within { background: none; }
.ibx-row { grid-template-columns: 30px 128px minmax(0, 1fr) auto; padding-left: 48px; }
.ibx-unread { left: 22px; }
.itm-doc, .nt-doc { max-width: 820px; }
.itm-p { line-height: 1.68; }
#viewOptions::after { content: ""; position: absolute; top: 4px; right: 4px; width: 6px; height: 6px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 2px var(--bg, var(--card)); }
`;

export const KNOWN_DIFFERENCES: readonly KnownDifference[] = [
  {
    id: "outside-apps-and-arrivals",
    summary: "外のアプリの接続と依頼、メールや通知で始まる作業",
    prototypeBehavior: "Cursor も設定を写す。似たものが来たときのタグを表示",
    intendedAppBehavior:
      "Cursor はボタンで開く。許可を直接聞き、依頼にアプリの印を出す。届いたメールや通知はタグの代わりにきっかけを1行で出す",
    affectedScenes: ["settings-page-automations", "new-thread-menu-repeat"],
    allowedSelectors: [".st-autorows .st-ds", ".nt-rep-menu [data-ntrepf='similar']"]
  },
  {
    id: "settings-input-focus",
    summary: "設定の入力欄は枠を光らせない",
    prototypeBehavior: "入力を始めると枠に影が付く",
    intendedAppBehavior: "入力中も同じ枠を使う",
    affectedScenes: ["settings-dialog-app-key", "settings-dialog-rule"],
    allowedSelectors: [],
    droppedMotions: ["→box-shadow@st-inp"]
  },
  {
    id: "account-login-and-replies",
    summary: "アプリの接続と対象の検索、Gmail のアーカイブ、返信先と取り消し期限を表示",
    prototypeBehavior: "接続は見本だけで、返信の知らせは4秒",
    intendedAppBehavior:
      "Slack は2段、GitHub はログイン状態別。対象が9件以上なら検索。CC を選び、人への送信は10秒待つ",
    affectedScenes: [
      "settings-page-apps",
      "settings-apps-second-account-sending",
      "settings-dialog-app-key",
      "settings-dialog-add-app",
      "settings-dialog-add-mcp"
    ],
    allowedSelectors: [
      // アーカイブの行の分だけ、下が動く
      ".st-md-detail .st-dsec:nth-of-type(n+3)",
      ".st-drow:has([data-st-sw^='archive-'])"
    ]
  },
  {
    id: "live-voice",
    summary: "話した文とマイクの状態をその場で出す",
    prototypeBehavior: "止めると決まった文が入る",
    intendedAppBehavior: "途中の文を表示し、人宛ての返事は欄に残す",
    // 既存の録音の場面は練習だけなので、見比べから外す部分はない
    affectedScenes: [],
    allowedSelectors: []
  },
  {
    id: "practice-landscapes",
    summary: "はじめての練習と準備の画面の景色を、細かいドットの風景に替える",
    prototypeBehavior: "1本の木の一生を、大小の四角で描く",
    intendedAppBehavior: "ページごとに違う風景を1枚ずつ出す（UIデザイン規範 2-5）",
    affectedScenes: [
      "tour-01-open",
      "tour-02-decide-choice1",
      "tour-02-decide-choice2",
      "tour-03-stop-working",
      "tour-03-stop-stopped",
      "tour-03-stop-resumed",
      "tour-04-hide",
      "tour-05-why",
      "tour-06-send",
      "tour-07-talk-idle",
      "tour-07-talk-said",
      "tour-08-pri-closed",
      "tour-08-pri-menu",
      "tour-09-top",
      "tour-10-ask-idle",
      "tour-10-ask-answered",
      "tour-11-end-choice1",
      "tour-end-choice2",
      "welcome"
    ],
    allowedSelectors: [".tr-scene", ".wl-scene"],
    // カードは1枚のまま、大きさと中身だけが変わる
    droppedMotions: ["tr-in@tr-card"],
    addedMotions: ["tr-size@tr-card", "tr-in@"]
  },
  {
    id: "setup-asks-notifications",
    summary: "準備の画面で、通知をオンにできる",
    prototypeBehavior: "エンジン・アプリ・フォルダだけ",
    intendedAppBehavior: "いちばん下に通知の行を足す。カードが伸びて、中の位置も動く",
    affectedScenes: ["welcome"],
    allowedSelectors: [".wl-in"]
  },
  {
    id: "practice-glow",
    summary: "練習の光をボタンの外まで描く",
    prototypeBehavior: "横に開く部分の端で光が切れる",
    intendedAppBehavior: "光の分だけ描画範囲を広げる",
    affectedScenes: ["tour-04-hide", "tour-10-ask-idle"],
    allowedSelectors: [".tr-pill:has(.itm-more .is-hit)"]
  },
  {
    id: "resume-after-limit",
    summary: "使用量の回復後に続ける設定を追加",
    prototypeBehavior: "作業の表示方法だけを選ぶ",
    intendedAppBehavior: "再開の設定と、予約時刻・取り消しを出す",
    affectedScenes: ["settings-page-threads"],
    allowedSelectors: [".st-doc .st-sec:nth-child(2)"]
  },
  {
    id: "notification-switch",
    summary: "通知全体を切り替える",
    prototypeBehavior: "通知するものからオフを選ぶ",
    intendedAppBehavior: "通知のスイッチがオンのときだけ詳細を出す",
    affectedScenes: ["settings-page-general"],
    allowedSelectors: [".st-doc .st-sec:nth-child(n+2)"]
  },
  {
    id: "start-without-project",
    summary: "新しいスレッドのプロジェクトのメニューに「プロジェクトなし」と「新しいプロジェクト」がある",
    prototypeBehavior: "プロジェクトか「自動」しか選べない",
    intendedAppBehavior: "「プロジェクトなし」を選ぶと、本プロダクトのフォルダの中で作業する",
    affectedScenes: ["new-thread-menu-proj"],
    // 行が増えて、影も下に動く
    allowedSelectors: [".nt-opts .ak-menu", ".nt-hero"]
  },
  {
    id: "licenses-list-what-is-inside",
    summary: "ライセンスの一覧に、アプリに入れた部品を出す",
    prototypeBehavior: "組み立てる道具とロゴだけを出す",
    intendedAppBehavior: "エンジンとつなぐ部品も出す",
    affectedScenes: ["settings-dialog-licenses"],
    // 箱が伸びて、箱の影も動く
    allowedSelectors: [".st-dlg-scrim"]
  },
  {
    id: "news-of-this-version",
    summary: "What’s new と版の番号は、配る版に合わせる",
    prototypeBehavior: "0.1.0 の中身のまま",
    intendedAppBehavior: "配る版で変わったことを出す",
    affectedScenes: ["settings-page-about", "settings-dialog-news", "settings-dialog-licenses"],
    // 小窓の後ろに、版の番号の行が見えている
    allowedSelectors: [".st-dlg-scrim", ".st-ds"]
  },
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
    id: "recent-follows-what-was-done",
    summary: "サイドバーの Recent が、相談や返信をした案件に合わせて変わる",
    prototypeBehavior: "Recent は決まった5件のまま。何をしても並びが変わらない",
    intendedAppBehavior:
      "画面設計書 S01 のとおり、したことのある案件を新しい順に出す。開いただけでは変えない",
    affectedScenes: ["item-D01-ask-answer", "thread-sent-finished"],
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
    id: "project-parts-are-separate",
    summary: "プロジェクトの名前・色とアイコン・フォルダを、別々の部品で変える",
    prototypeBehavior: "設定の Projects の「編集」が、全部を1つの小窓で出す。長い場所は後ろが切れる",
    intendedAppBehavior:
      "「⋯」のメニューから、変えるものを選ぶ。フォルダの場所は、前を省略して最後の名前を残す",
    affectedScenes: ["settings-page-projects"],
    allowedSelectors: ['[data-st-row^="proj-"] .ctl', '[data-st-row^="proj-"] .st-ds']
  },
  {
    id: "project-menu-replaces-dialog",
    summary: "設定の Projects の行から開くのは、小窓ではなくメニュー",
    prototypeBehavior: "「編集」で、名前・色・アイコン・フォルダの小窓が開く",
    intendedAppBehavior: "「⋯」で、変えるものを選ぶメニューが開く",
    affectedScenes: ["settings-dialog-project-edit"],
    // 開いたものの影が、まわりの行にもかかる
    allowedSelectors: [".st-scroll", ".pe-layer > *"]
  },
  {
    id: "thread-streams-what-it-is-doing",
    summary: "作業中は、いま何をしているかを、記録の下に考え中と同じ部品で流す",
    prototypeBehavior: "エンジンの最新の一文の左で、緑の点が点滅する。いま何をしているかは出ない",
    intendedAppBehavior:
      "文はふつうに出し（点の分だけ左へ寄る）、いちばん下に「{x} を直しています」などを流す",
    affectedScenes: ["thread-P01", "thread-sent-finished", "act-thread-reply"],
    allowedSelectors: [".nt-now", ".nt-think"],
    droppedMotions: ["nt-pulse@nt-pulse"]
  },
  {
    id: "add-provider-dialog",
    summary: "まだ入っていないエンジンは、「Add provider」の小窓から選ぶ",
    prototypeBehavior: "入っていない OpenCode も左の一覧に並び、「Add provider」はその行を選ぶだけ",
    intendedAppBehavior:
      "左の一覧は入っているものだけ。「Add provider」は、対応しているエンジンのタイルを並べる",
    affectedScenes: ["settings-page-providers"],
    allowedSelectors: [".st-md-list:has([data-st-addprov])"]
  },
  {
    id: "save-location",
    summary: "新しいプロジェクトの保存先を、設定で選べる",
    prototypeBehavior: "いつも ~/Developer に作り、変えられない",
    intendedAppBehavior: "設定の Projects に「Save location」を足し、下の一覧がその分だけ下がる",
    affectedScenes: ["settings-page-projects"],
    allowedSelectors: [".st-doc"]
  },
  {
    id: "similar-in-group-menu",
    summary: "まとめ方に「似たもの」を足す",
    prototypeBehavior: "None・Project・Source の3つ",
    intendedAppBehavior: "None の次に Similar を足す（はじめの値。見本のデータだけは None で始める）",
    affectedScenes: ["inbox-sort-menu"],
    // 項目が1つ増えて幅が広がり、影が後ろの一覧にもかかる
    allowedSelectors: [".ibx-view", ".chrome", ".shell"]
  },
  {
    id: "hover-icons-in-columns",
    summary: "行に乗せたときの印を、優先度と時刻と同じ縦の列に置く",
    prototypeBehavior: "3つの印を詰めて並べ、題の幅も変わる。完了は ✓",
    intendedAppBehavior:
      "旗は優先度の棒、右はしの印は時刻の右はしにそろえる。題の幅は変わらない。完了は案件の画面と同じ ✓✓",
    affectedScenes: ["inbox-row-hover", "inbox-hide-reason-dialog"],
    allowedSelectors: [".ibx-hover", ".ibx-end", ".ibx-row:hover .ibx-line"]
  },
  {
    id: "hover-icons-in-columns",
    summary: "優先度のメニューは旗の下に出るので、旗と一緒にずれる。学習の説明は出さない",
    prototypeBehavior: "旗が時刻の左に詰めて並ぶ。メニューの下に「変えたことから覚えます」と出す",
    intendedAppBehavior: "旗は優先度の棒の位置。メニューの影は後ろの行にもかかる。選ぶものだけを出す",
    affectedScenes: ["inbox-priority-menu"],
    allowedSelectors: [".pri-menu", ".ibx-list"]
  },
  {
    id: "only-says-thinking",
    summary: "何をしているか分からないあいだは、Thinking だけを出す",
    prototypeBehavior: "「Reading your request」「Checking the details」など、していないことも順に出す",
    intendedAppBehavior: "点と光はそのままで、文は Thinking だけ（tests/e2e/thinking.spec.ts で確かめる）",
    affectedScenes: [
      "thread-sent-finished",
      "act-thread-reply",
      "item-D01-ask-answer",
      "act-ask",
      "act-ask-again"
    ],
    allowedSelectors: [".nt-think", ".ak-think"],
    droppedMotions: ["→transform@t-think-text", "→filter@t-think-text", "→opacity@t-think-text"]
  },
  {
    id: "ask-floating-actions",
    summary: "相談の見出しの帯をなくし、丸いボタンだけを浮かせる",
    prototypeBehavior: "「Ask」の見出しの帯に、新しい会話と閉じるのボタンが並ぶ",
    intendedAppBehavior:
      "左に新しいチャットと履歴、右に返信に付けると閉じる。会話は上に行くほどうすくなる（tests/e2e/ask-chats.spec.ts で確かめる）",
    affectedScenes: [
      "item-D01-ask-answer",
      "item-D01-pane-ask",
      "item-D11-ask",
      "item-D11-comment-pins",
      "act-ask",
      "act-ask-again"
    ],
    allowedSelectors: [".itm-ask"]
  },
  {
    id: "see-through-notices",
    summary: "知らせは、どれも同じ透ける箱にする",
    prototypeBehavior: "白（ダークは濃い灰）の、透けない箱",
    intendedAppBehavior:
      "後ろの色がうっすら見える箱。大きさ・場所・文は同じ（tests/e2e/notices.spec.ts で確かめる）",
    affectedScenes: ["inbox-hide-reason-applied"],
    allowedSelectors: [".itm-toast", ".st-toast"]
  },
  {
    id: "thread-actions-in-one-bar",
    summary: "スレッドの下は、判断待ちの下と同じ帯にまとめ、進行中のまま完了にもできる",
    prototypeBehavior: "Reply… と ■ が、別々の丸いボタンで並ぶ。完了のボタンはない",
    intendedAppBehavior:
      "1つの帯の左に Reply とマイクと Ask、右に ■ か ▶ と ✓✓。完了のスレッドは Reply とマイクと Ask だけ（tests/e2e/quiet.spec.ts で確かめる）",
    affectedScenes: [
      "thread-P01",
      "thread-P03",
      "thread-C05",
      "thread-sent-finished",
      "tour-03-stop-working",
      "tour-03-stop-stopped",
      "tour-03-stop-resumed"
    ],
    allowedSelectors: [".nt-dock", ".tr-dock"]
  },
  {
    id: "past-as-bubbles",
    summary: "過去のやり取りはボタン1つで全部開き、自分の入力は吹き出しにする",
    prototypeBehavior: "過去は1回を1行に並べ、長い答えは3行でたたむ。スレッドは頼んだ文から全部並べる",
    intendedAppBehavior:
      "ふだんは最新の1回だけを、たたまずに出し、その上に頼んだ文を吹き出しで出す（tests/e2e/thread-side.spec.ts）。開くと吹き出しでつながる（tests/e2e/past.spec.ts で確かめる）。本文の外（上の帯・下の操作・成果物・相談）は同じ",
    affectedScenes: [
      ...["D01", "D02", "D03", "D04", "D05", "D06", "D07", "D08", "D09", "D10", "D11", "D12"].map(
        (id) => `item-${id}`
      ),
      ...["W01", "W02", "W03"].map((id) => `item-${id}`),
      "item-D01-artifact-beside",
      "item-D01-ask-answer",
      "item-D11-comment-pins",
      "item-D01-reply-model-picker",
      "item-D04-sending-menu",
      "item-D01-more-menu",
      "thread-P01",
      "thread-P03",
      "thread-C01",
      "thread-C05",
      "thread-sent-finished"
    ],
    allowedSelectors: [".itm-doc", ".nt-doc"]
  },
  {
    id: "change-within-reach",
    summary: "コードの変更を、題の下の「+42 −8」からも開け、右上の ⋯ と差分の上からエディタで開ける",
    prototypeBehavior:
      "差分はカードからだけ開き、カードの題はいつも「Code changes」。⋯ は案件だけにあり、「Open in Claude Code」は何も開かない",
    intendedAppBehavior:
      "題の下に増減を出し、差分の見出しと ⋯ に「Open in …」を足す。⋯ はスレッドにも置く。PR があれば、カードと差分の題は「Pull request #128」（tests/e2e/thread-side.spec.ts）",
    affectedScenes: [
      "item-D01",
      "item-D01-artifact-beside",
      "item-D01-ask-answer",
      "item-D01-more-menu",
      "thread-P01",
      "thread-P03",
      "thread-C01",
      "thread-C05",
      "thread-sent-finished"
    ],
    allowedSelectors: [".itm-meta", ".pane-h", ".itm-art.is-openable .itm-art-h", ".itm-mm", "#chromeInbox"]
  },
  {
    id: "attach-file-only",
    summary: "＋ のトレイは File の1行だけにする",
    prototypeBehavior: "Image と File の2行が並ぶ",
    intendedAppBehavior:
      "画像も File から選ぶ。貼りつけ（⌘V）は今までどおり。後ろの見出しは、はみ出すので隠す",
    affectedScenes: ["new-thread-menu-attach"],
    allowedSelectors: ["#newThreadView .ak-tray", "#newThreadView .nt-hero h1"]
  },
  {
    id: "hidden-model-line",
    summary: "非表示にしたモデルの行に、説明の文を出さない",
    prototypeBehavior: "名前の下に「Hidden from the model list」と出る",
    intendedAppBehavior: "名前を薄くして、スイッチだけで見せる。行の高さは変わらない",
    affectedScenes: ["settings-page-providers"],
    allowedSelectors: [".st-dsec:has(.is-model)", ".st-dsec:has(.is-model) ~ .st-dsec"]
  },
  {
    id: "connections-in-one-list",
    summary: "つながる先を Apps の1つにまとめ、外から使う設定は Providers の一覧の下に置く",
    prototypeBehavior: "Apps・MCP servers・Other apps の3つのページに分かれている",
    intendedAppBehavior:
      "Apps の一覧に MCP サーバーも見出し付きで並べ、Add の小窓から足す。外から使う設定は Providers の「Use Octree from outside」",
    affectedScenes: [
      "settings-page-providers",
      "settings-page-apps",
      "settings-apps-second-account-sending",
      "settings-dialog-app-key",
      "settings-dialog-add-mcp"
    ],
    // 小窓の後ろにも、変わった一覧が透けて見える
    allowedSelectors: [".st-md-foot", ".st-md-list:has([data-st-app])"]
  },
  {
    id: "add-dialog-shows-found",
    summary: "足す小窓に、エージェントの設定で見つかった MCP サーバーも並べる",
    prototypeBehavior:
      "追加の小窓に Discord のタイルがあり、MCP servers のページに「Found in your agents」として並ぶ",
    intendedAppBehavior:
      "Discord を外し、アプリの絵の一覧の下に「Found on this Mac」。その分だけ小窓が伸びる",
    affectedScenes: ["settings-dialog-add-app"],
    // 伸びた小窓の影が、まわりにもかかる
    allowedSelectors: [".st-main", ".st-dlg"]
  }
];

// 何が起きるか分かるように書き直した文。試作品にも同じ文を入れてから見比べる（文のほかの違いは、これまでどおり見つける）
// [前の英語, いまの英語, 前の日本語, いまの日本語]
export const COPY_CHANGES: readonly [enWas: string, en: string, jaWas: string, ja: string][] = [
  ["New project", "New project", "新しいプロジェクト", "プロジェクトを追加"],
  [
    "New issues and reviews won’t come in until you reconnect.",
    "New issues and reviews won’t come in until you reconnect.",
    "つなぎ直すまで、新しい Issue やレビューの依頼は届きません。",
    "再接続するまで、新しい Issue やレビューの依頼は届きません。"
  ],
  ["Reconnect", "Reconnect", "つなぎ直す", "再接続"],
  ["Create an app password", "Create an app password", "アプリパスワードを作る", "アプリパスワードを作成"],
  ["Connections", "Connections", "つながる先", "連携"],
  [
    "From Connections. Its own settings stay as they are.",
    "From Connections. Its own settings stay as they are.",
    "つながる先から渡します。そのエンジン側の設定はそのままです。",
    "連携から渡します。そのエンジン側の設定はそのままです。"
  ],
  ["Reconnect needed", "Reconnect needed", "つなぎ直しが必要", "再接続が必要"],
  ["Connected", "Connected", "つながっています", "接続済み"],
  [
    "Signed out. Nothing comes in until you reconnect.",
    "Signed out. Nothing comes in until you reconnect.",
    "サインアウトしています。つなぎ直すまで何も入りません。",
    "サインアウトしています。再接続するまで何も入りません。"
  ],
  ["{x} connected", "{x} connected", "{x} をつなぎました", "{x} に接続しました"],
  ["{x} reconnected", "{x} reconnected", "{x} をつなぎ直しました", "{x} に再接続しました"],
  ["How to reach it", "How to reach it", "つなぎ方", "接続方法"],
  [
    "Logos of the apps and engines you connect.",
    "Logos of the apps and engines you connect.",
    "つなぐアプリとエンジンのロゴに使います。",
    "接続するアプリとエンジンのロゴに使います。"
  ],
  ["Connect {x}", "Connect {x}", "{x} をつなぐ", "{x} に接続"],
  [
    "Couldn’t sign in to {x}. Check the key and try again.",
    "Couldn’t sign in to {x}. Check the key and try again.",
    "{x} につなげませんでした。キーを確かめて、もう一度試してください。",
    "{x} に接続できませんでした。キーを確かめて、もう一度試してください。"
  ],
  ["Connect", "Connect", "つなぐ", "接続"],
  [
    "A connection needs attention",
    "A connection needs attention",
    "確認が必要なつながりがあります",
    "確認が必要な接続があります"
  ],
  ["From your connections", "From your connections", "つながっているアプリから", "連携しているアプリから"],
  ["Optional", "Add a reason to hide similar ones too", "任意", "書くと、次から似たものも隠します"],
  [
    "Threads running at the same time won’t step on each other",
    "Threads running at the same time won’t step on each other",
    "同時に動くスレッドどうしがぶつかりません",
    "同時に動かしても、変更が混ざりません"
  ],
  [
    "Reports that don’t need a decision",
    "Reports that don’t need a decision",
    "決めなくていい報告など",
    "判断がいらない報告も、一覧に出します"
  ],
  [
    "Why didn’t this need you?",
    "Why didn’t this need you?",
    "なぜあなたの判断が要らなかった？",
    "なぜ要らなかった？"
  ],
  ["rule learned", "rule learned", "決まりを覚えました", "次から似たものも隠します"],
  ["learned", "learned", "学習済み", "前の変更から自動設定"],
  [
    "↺ Recommended: Allow once. You usually allow package installs once (learned).",
    "↺ Recommended: Allow once. You usually allow package installs once (learned).",
    "↺ おすすめ：今回だけ許可。部品のインストールは、いつも今回だけ許可しています（学習済み）。",
    "↺ おすすめ：今回だけ許可。部品のインストールは、いつも今回だけ許可しているからです。"
  ],
  ["Waits in To decide", "Waits in To decide", "判断待ちに入ります", "毎回、判断待ちであなたが決めます"],
  [
    "You can undo until then",
    "You can undo until then",
    "それまでは取り消せます",
    "30秒のあいだは取り消せます"
  ],
  ["Only shows up in Done", "Only shows up in Done", "完了にだけ残ります", "聞かずに送って、完了に残します"],
  [
    "Set from what you write",
    "Set from what you write",
    "書いた内容から決めます",
    "書いた内容を見て、優先度を決めます"
  ],
  [
    "Sort it from what you write",
    "Sort it from what you write",
    "書いた内容から振り分けます",
    "書いた内容を見て、プロジェクトを選びます"
  ],
  [
    "Waits for your OK in To decide",
    "Waits for your OK in To decide",
    "判断待ちであなたの OK を待ちます",
    "終える前に、判断待ちで OK を待ちます"
  ],
  [
    "Finishes, then leaves a summary",
    "Finishes, then leaves a summary",
    "最後までやって、まとめを残します",
    "最後までやって、まとめを判断待ちに出します"
  ],
  [
    "Finishes quietly. Shows up in Done",
    "Finishes quietly. Shows up in Done",
    "静かに終えて、完了に入ります",
    "最後までやって、知らせずに完了に入れます"
  ],
  ["Rules", "Rules", "決まり", "ルール"],
  ["New rule", "New rule", "新しい決まり", "新しいルール"],
  ["Edit rule", "Edit rule", "決まりを編集", "ルールを編集"],
  ["Rule", "Rule", "決まり", "ルール"],
  ["Rule deleted", "Rule deleted", "決まりを消しました", "ルールを削除しました"],
  ["You wrote this", "You wrote this", "自分で書いた決まり", "自分で書いたルール"],
  [
    "Learn from what I do",
    "Learn from what I do",
    "わたしの操作から学ぶ",
    "操作をもとに、ルールを自動で作る"
  ],
  [
    "New rules are added from what you hide, how you change priority, and what you decide.",
    "New rules are added from what you hide, how you change priority, and what you decide.",
    "非表示にしたもの・優先度の変え方・決めたことから、決まりが増えます。",
    "隠した理由を書く、似たものの優先度を2回変える、同じ確認に5回同じ答えを出す。どれかで、ルールが1つ増えます。"
  ],
  [
    "Paused. The rules below still apply.",
    "Paused. The rules below still apply.",
    "止めています。下の決まりは効いたままです。",
    "新しいルールは増えません。下のルールは、そのまま使います。"
  ],
  ["Kept out of To decide", "Kept out of To decide", "判断待ちに出さない", "届いても、判断待ちに出しません"],
  ["Moved up or down", "Moved up or down", "上げ下げする", "届いたときに、自動で決めます"],
  [
    "What the AI suggests first",
    "What the AI suggests first",
    "AI が最初にすすめるもの",
    "AI が最初にすすめるものを決めます"
  ],
  ["Applied {n} times", "Applied {n} times", "{n} 回効きました", "{n} 回使いました"],
  ["Applied 1 time", "Applied 1 time", "1 回効きました", "1 回使いました"],
  ["Not applied yet", "Not applied yet", "まだ効いていません", "まだ使っていません"],
  ["As it happens", "As it happens", "その場で", "作業中に"],
  ["Disconnect", "Disconnect", "接続を切る", "接続を解除"],
  ["{x} disconnected", "{x} disconnected", "{x} の接続を切りました", "{x} の接続を解除しました"],
  ["Storage", "Storage", "保存", "使っている容量"],
  [
    "Items, decisions, rules, and settings as one file.",
    "Items, decisions, rules, and settings as one file.",
    "案件・判断・決まり・設定を1つのファイルにします。",
    "案件・判断・ルール・設定を1つのファイルにします。"
  ],
  ["Delete all data", "Delete all data", "データをすべて消す", "すべてのデータを削除"],
  [
    "Removes items, decisions, and learned rules from this computer.",
    "Removes items, decisions, and learned rules from this computer.",
    "このコンピュータから、案件・判断・学習した決まりを消します。",
    "このコンピュータから、案件・判断・ルールを削除します。"
  ],
  ["Delete…", "Delete", "消す…", "削除"],
  ["Export…", "Export", "書き出す…", "書き出し"],
  ["Add folder…", "Add folder", "フォルダを追加…", "フォルダを追加"],
  [
    "A reason you give when hiding something becomes a rule.",
    "A reason you give when hiding something becomes a rule.",
    "非表示にするときに書いた理由が、決まりになります。",
    "非表示にするときに書いた理由が、ルールになります。"
  ],
  [
    "Change it twice for the same person, and it learns the rule.",
    "Change it twice for the same person, and it learns the rule.",
    "同じ相手で2回変えると、決まりとして覚えます。",
    "同じ相手で2回変えると、次から自動でその優先度になります。"
  ]
];
// 見本のルールの文。日本語と英語が混ざっていたのを直した
const RULE_CHANGES: readonly [was: string, now: string][] = [
  ["佐藤 美咲さんのメールは High にする", "佐藤 美咲さんは「高」で届く"],
  ["3回 High に上げた", "3回「高」に変えた"],
  ["部品を入れる確認には「Allow once」をすすめる", "部品を入れる確認には「今回だけ許可」をすすめる"],
  ["5回中5回 Allow once", "5回中5回「今回だけ許可」"]
];
// 試作品のソース1つに、書き直した文と、見本のプロジェクトの新しい印（フォルダ）を入れる
export function withNewCopy(code: string): string {
  return COPY_CHANGES.reduce(
    (text, [enWas, en, jaWas, ja]) =>
      text
        .replace(`["${enWas}", "${jaWas}"`, () => `["${en}", "${ja}"`)
        .replaceAll(`>${enWas}<`, () => `>${en}<`)
        .replaceAll(`placeholder="${enWas}"`, () => `placeholder="${en}"`),
    RULE_CHANGES.reduce(
      (text, [was, now]) => text.replace(`"${was}"`, () => `"${now}"`),
      code
        .replace(/^( {2}\w+: \{ name: "[^"]+", color: "#\w{6}")/gm, '$1, icon: "folder"')
        // 印とボタンの文だけをそろえ、位置は見比べる
        .replace(
          'projMark = (p, cls = "dot")',
          'projMark = (p = { icon: "folder", color: "var(--muted)" }, cls = "dot")'
        )
        .replace("data-st-export>${IC.out}Export…", "data-st-export>${IC.out}Export")
        // なくした2つのページ
        .replace(', ["mcp", "MCP servers", IC.mcp], ["other", "Other apps", IC.inbox]', "")
    )
  );
}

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
