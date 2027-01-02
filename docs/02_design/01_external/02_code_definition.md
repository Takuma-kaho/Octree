# コード定義書

状態：試作品に合わせた版
最終更新：2026-12-22

## 1. 目的・方針

### 1-1. 目的

状態や種類を表す値と、画面に出す言葉を決める。

### 1-2. 方針

- 値は、英語の小文字とアンダースコアで書く（例：`needs_decision`）
- 画面には値を出さず、この文書で決めた言葉を出す
- 画面の言葉は英語で決める。表示するときに、選んだ言語に訳す（13章）。この文書には、英語と日本語を並べて書く
- 新しい値を足すときは、この文書に足してから使う
- つながる先（外部サービス、AIエージェント）は、後から足せるようにする
- 試作品では、値を短く書いているところがある（14章）

## 2. IDの形

IDは、「種類を表す頭の文字＋推測されにくいランダムな文字列」にする（例：`itm_8f3k2`）。ランダムな部分の長さは、内部設計で決める。

| 頭の文字 | 対象 | | 頭の文字 | 対象 |
|---|---|---|---|---|
| `itm_` | 案件（スレッドも1つの案件） | | `con_` | コネクター（つないだ外部サービスのアカウント） |
| `msg_` | 案件の中の1通（連絡、確認、報告、提案、下書き、作業の記録） | | `agt_` | エージェント（つないだClaude Code、Codex） |
| `prp_` | 提案（次の一手） | | `run_` | エージェントの作業（1回分） |
| `opt_` | 提案の選択肢 | | `prj_` | プロジェクト |
| `dec_` | 判断 | | `req_` | エンジンからの確認 |
| `out_` | 送るもの（返信、投稿、コメント、マージ） | | `lrn_` | 学習した決まり |
| `art_` | 成果物 | | `log_` | 記録 |
| `pin_` | ピン（成果物に立てた印） | | `aut_` | 自動の作業 |
| `pol_` | 任せる範囲 | | | |
| `ask_` | 相談の1往復 | | `mcp_` | MCPサーバー |
| `cli_` | ほかのAIアプリ（外から頼んでくるもの） | | | |

## 3. 案件

| コード | 値 | 画面（英語） | 日本語 |
|---|---|---|---|
| 案件の状態 | `needs_decision` / `in_progress` / `done` / `hidden` | To decide / In progress / Done / Hidden | 判断待ち / 進行中 / 完了 / 非表示 |
| 案件の出どころ | `connector` / `agent` / `user` / `other_app` | （出さない） | 外部サービス / AIエージェント / あなた / ほかのアプリ |
| 呼ばれた理由 | `reply_needed` / `decision_needed` / `review_needed` / `fyi` / `maybe` | （FYI だけ出す） | 返信が要る / 判断が要る / 確認してほしい / 見ておくといい / 関係があるかもしれない |
| 任せ方 | `ask_first` / `act_and_notify` / `background` | Review first / Just notify / Background | 先に確認する / 知らせるだけ / 裏で |
| 用意の状態 | `none` / `drafted` / `proposed` / `answered` | （AIの一言で出す） | なし / 下書きあり / 提案あり / 答えあり |
| 優先度 | `urgent` / `high` / `medium` / `low` | Urgent / High / Medium / Low | 緊急 / 高 / 中 / 低 |
| 優先度を決めた元 | `ai` / `user` / `learned` | （learned だけ出す） | AI / あなた / 学習 |
| 未読 | `true` / `false` | Unread（点） | 未読 |
| 作業の状態（進行中のとき） | `working` / `queued` / `stopped` | Working / Queued / Stopped | 作業中 / 順番待ち / 停止中 |
| スレッドの PR（`PullState`） | `checking` / `passed` / `failed` / `blocked` / `merged` / `closed` | （件数と問いで出す） | チェック待ち / 成功 / 失敗 / 競合・レビュー待ち / 取り込み済み / 閉じた |

案件の `pull` は、追っている PR の番号・URL・状態・通った数・総数・自動マージの指定。なければ空。チェック待ちの案件は進行中の `queued`。テスト結果の行に `failed` が付いていれば失敗。

### 3-1. 案件の状態の意味

| 状態 | 入るもの | 移るとき |
|---|---|---|
| 判断待ち | 人間の判断が要る案件 | 届いたとき、AIエージェントが確認や提案を出したとき（外部設計書 2-3） |
| 進行中 | AIエージェントが作業している案件 | 承認や指示をして、AIの作業が続くとき。新しいスレッドを始めたとき。判断待ち・完了のエージェントのスレッドに返信したとき |
| 完了 | 終わった案件 | 完了にしたとき。マージ、送信、投稿などで終わったとき。人に返信したとき。裏で進めた作業が終わったとき |
| 非表示 | 要らないと判断した案件 | 非表示にしたとき、学習した決まりで隠したとき |

- AIエージェントの1つの作業（スレッド）は、1つの案件にする。同じ作業から何度確認が来ても、案件は増やさない
- 判断は要らないが目を通しておくとよい案件（報告だけ、関係があるかもしれない連絡）は、状態を分けずに判断待ちに入れ、優先度を下げて並べる。画面では FYI と呼ぶ（並べ方のメニューで出す・出さないを選べる）
- 任せ方による出し方は、外部設計書 2-3 のとおり
- 進行中の案件でも、AIエージェントがまた判断を求めたら、判断待ちに戻る
- 判断のすぐあとは、知らせから取り消せる。完了と非表示の案件は、あとからも元に戻せる
- 「未読にする」と、判断待ちのまま未読に戻る

### 3-2. 呼ばれた理由の決め方

- 1件に付ける理由は1つ
- 迷ったら、強いほうを付ける（返信が要る ＞ 判断が要る ＞ 確認してほしい ＞ 見ておくといい ＞ 関係があるかもしれない）。見落としを防ぐため

### 3-3. Inboxの並べ方とまとめ方

| コード | 値 | 画面（英語） | 日本語 | はじめ |
|---|---|---|---|---|
| 並べ方（判断待ち） | `priority` / `newest` / `oldest` | Priority / Newest / Oldest | 優先度 / 新しい順 / 古い順 | `priority` |
| 並べ方（進行中・完了） | `newest` / `oldest` | Newest / Oldest | 新しい順 / 古い順 | `newest` |
| まとめ方 | `none` / `similar` / `project` / `source` | None / Similar / Project / Source | なし / 似たもの / プロジェクト / 来たところ | `similar` |
| 似たものの種類 | `merge` / `draft` / `report` / `ci` / `closed` | Ready to merge / Draft replies / Reports / Failed checks / Auto-closed | マージ待ち / 返信の下書き / 報告だけ / 失敗したチェック / 自動で完了 | — |
| FYI を出すか | `true` / `false` | Show FYI | お知らせも出す | `true` |

- プロジェクトで絞っているときは、プロジェクトでまとめない
- 似たものは、判断待ちと、完了の中の自動で閉じたものだけを束ねる。どの種類かは裏が決める：マージする選択肢があれば `merge`、送れる下書きがあれば `draft`、失敗した CI なら `ci`、FYI なら `report`。完了のうち、本人が何も決めないまま閉じた CI は `closed`。許可を聞いているもの、予定の返事と案は束ねない

## 4. 案件の中の1通

| コード | 値 | 画面（英語） | 日本語 |
|---|---|---|---|
| 書いた人の種類 | `person` / `agent` / `user` / `system` | （名前で出す）/ Claude Code など / You / （出さない） | 相手 / AI / あなた / 自動 |
| 1通の種類 | `message` / `question` / `report` / `proposal` / `draft` / `work_log` / `command` / `outcome` | （中身で出す） | 連絡 / 確認 / 報告 / 提案 / 下書き / 作業の記録 / 実行したコマンド / 結果の一行 |
| 作業の記録の種類 | `read_files` / `changed_files` / `updated_packages` / `made_image` / `used_browser` / `moved` / `compacted` / `agents` / `note` | Read {n} files / Changed {n} files / Updated {n} packages / （画像で出す） / Used the browser {n} times / Moved to {x} / Compacted（失敗は Couldn’t compact） / {n} agents / （文） | {n} ファイルを読みました / {n} ファイルを変えました / {n} 個の部品を更新しました / （画像で出す） / ブラウザで{n}回操作しました / {x} に移しました / 要約済み（失敗は 要約できませんでした） / エージェント {n}つ / （文） |
| 助手の状態 | `working` / `done` / `failed` / `stopped` | — | 作業中 / 完了 / 失敗 / 停止 |
| いま何をしているか | `reading` / `changing` / `running` / `searching` / `drawing` / `compacting` / `note` | Reading {x} / Changing {x} / Running {x} / Searching for {x} / Drawing {x} / Compacting / （文） | {x} を読んでいます / {x} を直しています / {x} を実行しています / {x} を探しています / {x} を描いています / 要約中 / （文） |
| 差分のどちら側か | `old` / `new` | （行の番号で出す） | 前のファイルの行 / いまのファイルの行 |
| 結果の一行 | `replied` / `sent` / `merged` / `posted` / `marked_done` / `ran_in_background` | Replied / Sent to {x} / Merged / Posted / Marked done / Ran in background | 返信しました / {x} に送りました / マージしました / 投稿しました / 完了にしました / 裏で実行しました |

- 実行したコマンドは、コマンドと結果の要約（例：20 passed）を1行で出し、押すと出力を読める。画面から打つことはできない

## 5. 提案と判断

| コード | 値 | 画面（英語） | 日本語 |
|---|---|---|---|
| 判断の種類 | `approve` / `instruct` / `reply` / `done` / `hide` | （選択肢の名前）/ Reply / Reply / Mark done / Hide | 承認 / 指示 / 返信 / 完了 / 非表示 |
| 次の一手の種類 | `send_reply` / `post` / `comment` / `merge` / `continue_work` / `create_artifact` / `answer_request` / `other` | （選択肢の名前で出す） | 返信を送る / 投稿する / コメントする / マージする / 作業を進める / 成果物を作る / 確認に答える / そのほか |
| 提案の状態 | `open` / `accepted` / `rejected` / `replaced` | （出さない） | 判断待ち / 承認した / 断った / 新しい提案に変わった |
| 選択肢の印 | `recommended` / `normal` | 橙の点 / （出さない） | おすすめ / （出さない） |
| 決めた主体 | `user` / `policy` | （出さない） | あなた / 任せる範囲で進めた |
| 任せる段階 | `human_first` / `grace` / `direct` | Ask me first / Send after 30s / Send right away | 先に聞く / 30秒後に送る / すぐに送る |
| 出どころの印 | `user` / `local_workspace` / `external_untrusted` | （出さない） | あなたが書いた / 手元のフォルダから / 外から来た |
| エージェントへの返信の行き先 | `same_thread` / `new_thread_with_summary` | （出さない） | （出さない） |

- エージェントへの返信は、別のエンジンを選んでも同じスレッドで続ける。`new_thread_with_summary` になるのは、エンジンの案件でないもの（届いた Issue など）をエージェントに頼むときだけ

## 6. エンジンからの確認

危険な操作の確認は、Claude Code、Codexが出す。本プロダクトは独自の確認を足さず、受け取ったものを見せて、ユーザーの答えをエンジンに返す（外部設計書 1-2）。

| コード | 値 | 画面（英語） | 日本語 |
|---|---|---|---|
| 確認の種類 | `command` / `file_change` / `network` / `tool` / `question` | （中身で出す） | コマンドの実行 / ファイルの変更 / 通信 / 道具の利用 / AIからの質問 |
| 確認の状態 | `pending` / `answered` / `expired` / `cancelled` | （出さない） | 答え待ち / 答えた / 期限切れ / エンジンが取り下げた |
| 確認への答え | `allow_once` / `allow_session` / `deny` | Allow once / Allow for this task / Deny | 今回だけ許可 / この作業のあいだ許可 / 許可しない |
| 答えた主体 | `user` / `engine` | （出さない） | あなた / エンジンの設定 |

- 確認の種類と答えの選択肢は、エンジンが出すものに合わせる。エンジンにない答えは足さない
- 何を聞くかは、許可（7章）で決まる。作業を始めるときにエンジンに渡し、エンジンの設定ファイルは変えない。本プロダクトが独自の確認を足すことはしない
- おすすめの出し方は、承認制御設計（`12_approval_policy.md`）で決める

## 7. エンジンとモデル

| コード | 値 | 画面（英語） | 日本語 |
|---|---|---|---|
| エンジン | `claude_code` / `codex` / `opencode` / `antigravity` / `grok` | Claude Code / Codex / OpenCode / Antigravity / Grok | （同じ） |
| エンジンの状態 | `available` / `update_available` / `signed_out` / `not_installed` / `error` | （版の番号）/ v{x} is available / Signed out / Not installed / （出さない） | 使える / 新しい版がある / サインアウト中 / 入っていない / うまく動いていない |
| 考える深さ | `low` / `medium` / `high` / `max`（Claude Code）・`xhigh`（Codex） | Low / Medium / High / Max / XHigh | 低 / 中 / 高 / 最大 / 最大 |
| 速さ | `standard` / `fast` | Standard / Fast | 標準 / 高速 |
| 許可 | `ask` / `edits` / `auto` / `full` | Ask first / Accept edits / Auto / Full access | 先に聞く / 編集は任せる / 自動 / すべて任せる |
| 新しいスレッドのはじめのモデル | エンジン、モデル、考える深さ、速さの組 | （選ぶ箱） | はじめは Claude Opus 5.5・中・標準 |
| 使い切ったときの代わり | `none` / `codex` / `claude` | None / Codex・Claude Code から取得したモデル名 | なし / （モデルの名前） |
| 作業の見せ方 | `live` / `when_done` | As it happens / When it’s finished | その場で / 終わってから |

- モデルの名前はエンジンが決める。本プロダクトはエンジンから一覧をもらって出す（試作品の見本：Claude Code は Opus 5.5・Sonnet 5.5・Haiku 5.5、Codex は GPT-5.5・GPT-5-Codex・GPT-5-Codex mini）
- 使わないモデルは、設定で隠せる
- 考える深さのはじめは `medium`
- 許可のはじめは `auto`。設定の Providers で、エンジンごとに変えられる（画面：Permissions › New threads）

## 8. 学習

| コード | 値 | 画面（英語） | 日本語 |
|---|---|---|---|
| 学習した決まりの種類 | `hide` / `priority` / `recommendation` | Hide / Priority / Recommendations | 隠す / 優先度 / おすすめ |
| 学習した決まりの元 | `hide_reason` / `priority_change` / `decision_history` / `written` | （元の文で出す） | 非表示の理由 / 優先度の変更 / 判断の積み重ね / あなたが書いた |
| 学習した決まりの状態 | `active` / `paused` / `deleted` | （スイッチ）/ （スイッチ）/ Delete | 使う / 止める / 消した |

- 優先度は、同じ相手のものを同じ高さに2回変えたら、決まりにする
- 隠した理由を書いたら、すぐ決まりにする
- 決まりごとに、使った回数と最後に使ったときを持つ

## 9. つながる先

| コード | 値 | 画面（英語） | 日本語 |
|---|---|---|---|
| 外部サービス | `gmail` / `slack` / `x` / `github` / `google_calendar` / `notion` / `linear` | Gmail / Slack / X / GitHub / Google Calendar / Notion / Linear | （同じ） |
| コネクターの状態 | `connected` / `paused` / `expired` / `disconnected` / `error` | （調べた時刻）/ Paused / Reconnect needed / （一覧から消える）/ （出さない） | つながっている / 止めている / つなぎ直しが必要 / 外した / うまく取り込めていない |
| Inboxに持ってくるもの | 下の表 | | |
| エージェントが使えるか | `true` / `false` | Agents can use it | エージェントも使える |
| MCPサーバーの状態 | `signed_in` / `needs_sign_in` / `local` / `off` | Signed in / Needs sign-in / Runs on this Mac / Turned off | サインイン中 / サインインが必要 / この Mac で動きます / 止めている |
| ほかのアプリから使えるか（全体のスイッチ） | `true` / `false` | Let other apps use {本プロダクトの名前} | ほかのアプリから使う |
| ほかのアプリの上限 | `view` / `suggest` / `work` | View only / Can suggest / Can work | 見るだけ / 提案まで / 作業まで |
| 頼みごとの状態 | `waiting` / `decided` / `dismissed` / `expired` | （アプリに返す） | 判断待ち・取り消し期間中 / 選択・返信済み / 手動で完了・非表示 / 置き換え済み |
| ほかのアプリの状態 | `waiting` / `asking` / `connected` / `paused` / `removed` | Waiting for {x}… / Wants to connect / Last used {x} / Paused / （一覧から消える） | ログインしに来るのを待っている / 許すのを待っている / つながっている / 止めている / 外した |
| つなぎ方 | `cli_login` / `browser_login` / `app_password` / `api_key` | Use your {x} sign-in / Sign in with browser / App password / Your API key | 手元のログインを使う / ブラウザでログイン / アプリパスワード / 自分の API キー |

| 外部サービス | 持ってくるもの（値：画面の英語） | はじめ |
|---|---|---|
| Gmail | `reply`：Mail that needs a reply / `all`：All new mail / `off`：Nothing | `reply` |
| Slack | `mentions`：Mentions and DMs / `all`：Every message / `off`：Nothing | `mentions` |
| X | `mentions`：Mentions / `off`：Nothing | `mentions` |
| GitHub | `mine`：Reviews, mentions, failed CI / `all`：Everything / `off`：Nothing | `mine` |
| Google Calendar | `invites`：Invites and changes / `off`：Nothing | `invites` |
| Notion | `mentions`：Mentions / `off`：Nothing | `mentions` |
| Linear | `assigned`：Assigned issues and mentions / `off`：Nothing | `assigned` |

- 範囲（Gmail のラベル、Slack のチャンネル、GitHub のリポジトリ、Google Calendar のカレンダー、Linear のチーム）を選べる。はじめはすべて
- エージェントが送るものは、つながる先にかかわらず、ユーザーの OK を待つ

## 10. 自動の作業

| コード | 値 | 画面（英語） | 日本語 |
|---|---|---|---|
| きっかけ | `schedule` / `similar` | （時刻で出す）/ When mail or a notification arrives | 決まった時刻 / メールや通知が届いたとき |
| くり返し | `daily` / `weekdays` / `weekly` / `monthly` / `hourly` / `similar` | Every day / Weekdays / Every week / Every month / Every few hours / When mail or a notification arrives | 毎日 / 平日 / 毎週 / 毎月 / 数時間おき / メールや通知が届いたとき |
| 曜日（毎週のとき。いくつでも） | `mon` 〜 `sun` | Mon 〜 Sun | 月 〜 日 |
| 日にち（毎月のとき） | `1` 〜 `28` / `last` | Day 1 〜 Day 28 / Last day | 1日 〜 28日 / 末日 |
| 間隔（数時間おきのとき） | `1` / `2` / `3` / `6` / `12` | Every hour / Every {n} hours | 1時間おき / {n}時間おき |
| 状態 | `on` / `off` | （スイッチ） | 動かす / 止める |

- 時刻は 0:00〜23:30 の30分刻みで選ぶ（数時間おきと、メールや通知が届いたときは時刻なし）。知らせない時間と朝のまとめも同じ
- 毎週の曜日は、最後の1つは外せない。7日すべてなら「毎日」、月〜金なら「平日」と出す
- 動くと、新しいスレッドとして始まる。任せ方は自動の作業ごとに選ぶ
- 新しいスレッドで「くり返す」を選んで送ると、すぐ1回目が動き、自動の作業に入る
- 設定の Automations で作ったものは、すぐには動かず、決めた時刻（か、似たもの）を待つ
- モデルと許可も、自動の作業ごとに持つ

## 11. プロジェクト

| コード | 値 | 画面（英語） | 日本語 |
|---|---|---|---|
| プロジェクトの状態 | `active` / `archived` | （一覧に出る）/ Archived | 使っている / アーカイブ |
| 色 | `#E8833A` / `#4F7BE0` / `#B7793B` / `#8A7FD1` / `#3E9E6B` / `#E0453A` / `#D4A72C` / `#7A8691` | （色で出す） | 橙（はじめ） / 青 / 茶 / 紫 / 緑 / 赤 / 黄 / 灰 |
| アイコン | `folder` / `dot` / `code` / `cup` / `megaphone` / `book` / `star` / `bolt` / `heart` / `globe` / `phone` / `pen` | （絵で出す） | フォルダ（はじめ） / 四角 / コード / カップ / メガホン / 本 / 星 / 稲妻 / ハート / 地球 / スマホ / ペン |
| フォルダの種類 | `existing` / `new` | （場所）/ New | 前からある / 新しく作る |
| 作業するフォルダ（新しいスレッド） | フォルダの番号 / `all` | （フォルダの名前）/ All folders | すべてのフォルダ |
| 別のコピーで作業するか | `true` / `false` | Work in a separate copy | 別のコピーで作業する |
| 新しいスレッドのプロジェクト | プロジェクトのID / `auto` | （名前）/ Auto | 自動（書いた文から決める） |

- フォルダはいくつでも持てる。はじめの1つが、新しいスレッドで最初に選ばれる
- 新しいフォルダの名前は、プロジェクトの名前を英数字にしたもの（日本語の名前なら `new-project`）
- 別のコピーで作業するかのはじめは `true`

## 12. 成果物と送るもの

| コード | 値 | 画面（英語） | 日本語 |
|---|---|---|---|
| 成果物の種類 | `image` / `comparison` / `choices` / `table` / `chart` / `report` / `prototype` / `code_change` / `test_result` / `command` / `error` / `post` / `file` | （中身で出す） | 画像 / 比較 / 選択肢 / 表 / グラフ / レポート（計画） / 試作品 / コードの変更 / テストの結果 / コマンド / エラー / 投稿 / ファイル |
| 成果物の見る大きさ | `desktop` / `tablet` / `phone` | （絵で出す） | PC / タブレット / スマホ |
| 成果物の見る形 | `split` / `full` | Split / Full screen | 横に並べる / 全画面 |
| 成果物の操作 | `interact` / `comment` | Interact / Comment | 操作する / コメント |
| 写真の比べ方 | `side` / `slider` | Side by side / Slider（絵だけのボタン。名前は読み上げ） | 並べる / 重ねる |
| グラフの見せ方 | `chart` / `table` | Chart / Table（同じ） | グラフ / 表 |
| 相談の答えの状態 | `answering` / `done` / `stopped` | （■ で出す）/ （出さない）/ Stopped | 答えている / 答えた / 停止中 |
| ピンの状態 | `draft` / `sent` | （番号の印） | 送る前 / 送った |
| 送るものの状態 | `waiting` / `sending` / `sent` / `failed` / `cancelled` | （知らせで出す） | 送る前（取り消せる） / 送っている / 送った / 送れなかった / 取り消した |

- ピンの番号：送る前のピンは、消したら詰める。送ったピンは、番号を変えない（相談の答えに「Pin 2」と残るため）。新しいピンは、送ったピンの続きの番号から
- ピンは、成果物の中の部品に付ける。見る大きさを変えても、同じ部品の上に出る。ほかのページでは出さない
- 送る前（取り消せる）の長さは4秒（操作一覧 4章）

## 13. 設定の値と言語

| 設定 | 値 | 画面（英語） | はじめ |
|---|---|---|---|
| 言語 | `ja` / `en` / `zh-Hans` / `zh-Hant` / `ko` / `es` / `pt` / `fr` / `de` | 日本語 / English / 简体中文 / 繁體中文 / 한국어 / Español / Português / Français / Deutsch | OS の言語（合わなければ `en`） |
| 知らせ | `all` / `urgent` / `off` | Notifications（オンで全件）・Anything that needs me / Only Urgent and High | `all` |
| 音、Dock の件数 | `true` / `false` | Sound / Count on the Dock icon | `true` |
| 知らせない時間 | `true` / `false`、始まりと終わりの時刻 | Quiet hours | `true`、22:00〜8:00 |
| 朝のまとめ | `true` / `false`、時刻 | Morning summary | `false`、9:00 |
| ログインで開く | `true` / `false` | Open at login | `true` |
| 開いたときの画面 | `to_decide` / `last` | To decide / Where I left off | `to_decide` |
| 送るキー | `enter` / `cmd_enter` | Enter / ⌘ Enter | `enter` |
| 開き直したら作業を続ける | `true` / `false` | Continue work after reopening | `true` |
| 色 | `system` / `light` / `dark` | System / Light / Dark | `system` |
| 文字の大きさ | `small` / `default` / `large` | Small / Default / Large | `default` |
| Inbox の行 | `one_line` / `two_lines` | One line / Two lines | `one_line` |
| 時刻の出し方 | `relative` / `clock` | Relative / Clock | `relative` |
| 動きを減らす | `system` / `on` / `off` | System / On / Off | `system` |
| 新しいスレッドの森 | `true` / `false` | Forest on New thread | `true` |
| 新しいスレッドの任せ方 | 3章の任せ方 | When it’s done | `ask_first` |
| 使用量が戻ったら自動で続ける | `true` / `false` | Continue after limits reset | `false` |
| 新しいスレッドの優先度 | `agent_decides` と 3章の優先度 | Agent decides など | `agent_decides` |
| 学習する | `true` / `false` | Learn from what I do | `true` |
| プロジェクトに振り分ける | `true` / `false` | Sort new items into projects | `true` |
| 完了を残す期間 | `30` / `90` / `forever` | 30 days / 90 days / Forever | `90` |

- メールアドレスなどの持ち主の情報は、押すまでぼかして出す

## 14. 試作品での書き方

試作品（`prototype/`）では、次の値を短く書いている。本番は、この文書の値に合わせる。

| この文書の値 | 試作品 |
|---|---|
| `needs_decision` / `in_progress` | `decide` / `progress` |
| `medium` | `mid` |
| `claude_code` | `cc`（つながる先の印）、`claude`（モデルの選択） |
| `daily` / `weekly` / `similar` | `day` / `week` / `like` |
| `schedule` | `sched` |
| `to_decide` / `cmd_enter` / `small` / `default` / `large` | `decide` / `cmd` / `s` / `m` / `l` |
| `one_line` / `two_lines` | `one` / `two` |
| `when_done` | `done` |
| `agent_decides` | `agent` |
| `google_calendar` | `gcal` |

## 15. 記録

| コード | 値 | 日本語 |
|---|---|---|
| 記録の「誰が」 | `user` / `agent` / `system` / `other_app` | あなた / AI / 自動 / ほかのアプリ |
| 記録する操作 | `item_created` / `decided` / `undone` / `request_answered` / `sent` / `send_failed` / `send_cancelled` / `priority_changed` / `moved_to_project` / `marked_unread` / `rule_learned` / `rule_changed` / `thread_started` / `automation_ran` / `project_created` / `project_changed` / `project_archived` / `folder_created` / `repo_created` / `connector_connected` / `connector_disconnected` / `mcp_added` / `other_app_connected` / `other_app_changed` / `other_app_removed` / `policy_changed` / `run_stopped` / `run_resumed` / `setting_changed` / `data_exported` / `data_deleted` | 案件が届いた / 判断した / 取り消した / 確認に答えた / 送った / 送れなかった / 送るのを取り消した / 優先度を変えた / プロジェクトを移した / 未読に戻した / 学習した / 決まりを変えた / スレッドを始めた / 自動の作業が動いた / プロジェクトを作った / プロジェクトを変えた / アーカイブした / フォルダを作った / リポジトリを作った / つないだ / 外した / MCPサーバーを足した / ほかのアプリをつないだ / ほかのアプリの上限を変えた・止めた / ほかのアプリを外した / 任せる範囲を変えた / 作業を止めた / 作業を続けた / 設定を変えた / データを書き出した / データを消した |

## 16. 画面に出さない値

| コード | 値 | 意味 |
|---|---|---|
| 取り込みの状態 | `idle` | 待っている |
| | `syncing` | 取り込んでいる |
| | `backoff` | 失敗したので、間を空けてやり直す |
| エラー | `not_connected` | つながっていない。MCP サーバーが動的登録に対応していない場合を含む |
| | `auth_expired` | 鍵の期限が切れた。接続を期限切れにして知らせる。MCP サーバーへのサインインを断った場合も含む |
| | `rate_limited` | 呼び出しの回数の上限を超えた。指定時刻まで待つ。指定がなければ30秒から倍にし、最大30分待つ |
| | `agent_unavailable` | エージェントが使えない（入っていない、ログインしていない） |
| | `usage_exhausted` | エンジンの契約の使える量を使い切った |
| | `send_failed` | 相手のサービスが受け取らなかった。判断待ちに戻す |
| | `timeout` | 時間内に答えが返ってこなかった。MCP サーバーへのサインインは10分で打ち切る |
| | `duplicate` | 同じ操作がもう実行されている（二重に実行しない） |
| | `not_allowed` | 受け付け口の鍵がない、無効、期限切れ |
| | `paused` | そのアプリは止められている |
| | `over_limit` | 呼んだ相手の上限を超えている |
| | `human_only` | 人だけの操作 |
| | `invalid_request` | 引数が足りない、形が違う |
| | `not_found` | そのIDのものがない |
| | `too_large` | 成果物や頼みごとが大きすぎる |
| | `busy` | 呼び出しが多すぎる |

## 17. 未決定

| # | 決めること | 決める文書 |
|---|---|---|
| 1 | OpenCode のほかのエンジンを足すときの、考える深さと許可の値（OpenCode は外部インターフェース設計 3-1） | 内部設計 |
