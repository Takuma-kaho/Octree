# メッセージ一覧

状態：たたき台
最終更新：2026-12-23

## 1. 目的・方針

### 1-1. 目的

本プロダクトがユーザーとほかのアプリに出す文を、すべて並べる。

### 1-2. 方針

- 文は英語で書き、表示のときに訳す（ファイル仕様書 FL1）。この一覧には英語と日本語を並べる
- 短く書く。何が起きたかと、次にできることだけ
- 取り消せる操作のあとは、取り消しのボタンを出す
- 説明の一文には、しくみの名前（学習する、振り分ける など）ではなく、何が起きるかを書く。「変えたことから覚えます」ではなく「同じ相手を2回変えると、次から自動でその優先度になります」
- 日本語では「ルール」と呼ぶ（設計書の「決まり」）
- 責める言い方をしない。エラーでも、ユーザーがすることを書く
- `{x}` などは、ファイル仕様書 3-2 の型

### 1-3. IDの付け方

| 頭 | 種類 | 出る場所 |
|---|---|---|
| N | OS の知らせ | 画面の外（デスクトップ） |
| C | 確かめ | 小窓、行の中 |
| I | お知らせ | 右上の知らせ |
| W | 注意 | Inbox の上のカード、設定の中 |
| E | エラー | 右上の知らせ、設定の中 |
| A | ほかのアプリ向け | MCP の答え |

## 2. OS の知らせ（N）

| ID | 英語 | 日本語 | 出すとき |
|---|---|---|---|
| N01 | {問い（なければ題）} — {題} | （同じ） | 判断待ちに案件が届いたとき（設定のとおり） |
| N02 | {n} items are waiting | {n} 件が判断を待っています | 朝のまとめ |
| N03 | {x} stopped and needs you | {x} が止まって、判断を待っています | エンジンの確認で作業が止まったとき（知らせない時間でも出す） |
| N04 | Turned off in macOS / Open settings | Mac の設定でオフになっています / 設定を開く | 通知の許可なし |

## 3. 確かめ（C）

| ID | 英語 | 日本語 | 出すとき |
|---|---|---|---|
| C01 | Why didn’t this need you? — Add a reason to hide similar ones too | なぜ要らなかった？ — 書くと、次から似たものも隠します | 非表示にするとき（書かなくてもよい。学習がオフなら、欄には「任意」だけ） |
| C02 | Delete all data? | すべてのデータを削除しますか？ | すべて消すとき（C04 も出す） |
| C03 | An agent is still working. Quit anyway? | エージェントがまだ作業中です。終わりますか？ | 終わる前に聞く設定がオンで、作業中のとき |
| C04 | This can’t be undone. | この操作は元に戻せません。 | 元に戻せないもの（C02・C05〜C07）の題の下 |
| C05 | Delete this automation? | この自動の作業を削除しますか？ | 自動の作業を消すとき |
| C06 | Delete this rule? | このルールを削除しますか？ | 決まりを消すとき |
| C07 | Remove {x}? | {x}を外しますか？ | MCP サーバーを消すとき |
| C08 | Remove {x}? | {x}を外しますか？ | ほかのアプリを外すとき（C04 は出さない） |
| C09 | Disconnect {x}? | {x}の接続を解除しますか？ | つないだアプリを外すとき |
| C10 | Sign out of {x}? | {x}からサインアウトしますか？ | エンジンからサインアウトするとき |

## 4. お知らせ（I）

| ID | 英語 | 日本語 | 取り消し |
|---|---|---|---|
| I01 | Marked done | 完了にしました | あり |
| I02 | Hidden / Hidden · rule learned | 非表示にしました／非表示にしました · 次から似たものも隠します | あり |
| I03 | Sent to {x} | {x} に送りました | あり（送る前のあいだ） |
| I04 | Started in {x} | {x} で始めました | あり |
| I05 | Transcribing reply | 返事を文字にしています | あり |
| I06 | 選択肢ごとの結果（例：Merged、Allowed once. Claude Code resumed、Going with A） | （訳の表のとおり） | あり |
| I07 | Priority: {x} | 優先度：{x} | あり（Inbox から変えたとき） |
| I07b | From now on, {x} arrives as {y} / From now on, items from {x} arrive as {y}（下の行は I07） | {x}さんは、次から「{y}」で届きます／{x} からのものは、次から「{y}」で届きます | あり（同じ相手を2回変えて、ルールができたとき。取り消すとルールも消える） |
| I08 | Moved to {x} | {x} に移しました | なし |
| I09 | Opened in {x} | {x} で開きました | なし |
| I10 | Archived {x} | {x} をアーカイブしました | あり（ボタンは「Put back」＝元に戻す） |
| I11 | Removed {x} | {x} を外しました | あり（プロジェクトからフォルダを外したとき。ボタンは I10 と同じ） |
| I11b | Added {x} | {x} を追加しました | なし（プロジェクトを足す小窓を閉じたあとに、できたとき） |
| I11c | {x} — This folder is already a project / Brought back from the archive | {x} — このフォルダは、もうプロジェクトになっています／アーカイブから戻しました | なし |
| I11d | {題} — Moved back to To decide | {題} — 判断待ちに戻しました | なし（［開く］。非表示の一覧から戻したとき） |
| I12 | {x} connected — Things start coming into Inbox | {x} をつなぎました — Inbox に届きはじめます | なし |
| I13 | {x} reconnected — Things come into Inbox again | {x} をつなぎ直しました — また Inbox に届きます | なし |
| I14 | {x} disconnected — Nothing comes in from it now | {x} の接続を解除しました — もう届きません | なし |
| I15 | Signed in to {x} / Signed out of {x} | {x} にサインインしました／サインアウトしました | なし |
| I16 | {x} added — Every agent can use it / Sign in to finish | {x} を足しました — どのエージェントも使えます／サインインして仕上げてください | なし |
| I17 | Automation added — {x} | 自動の作業を足しました — {x} | なし |
| I18 | Ran it — {x} | 動かしました — {x} | なし |
| I19 | Rule deleted | 決まりを消しました | なし |
| I20 | Exported — {x} | 書き出しました — {x} | なし |
| I21 | Press ? to see keyboard shortcuts | ? でキーの一覧が見られます | 初めて使うときに1回 |
| I22 | {x} — Connected | {x} — つながっています | なし（ほかのアプリがつながったとき） |
| I23 | {相手} — {送る文} — Sending in {t} | {相手} — {送る文} — 送信まで {t} | あり（30秒のあいだ。任せる範囲が「30秒後に送る」のとき） |
| I24 | Continues at {x} / Cancel | {x} に自動で続けます / やめる | 予約中のスレッド |
| I25 | Continues {x} | {x} に続けます | 進行中の一覧 |
| I26 | Sending to {own} and {n} others — {n}s left | {相手} ほか{人数}人 に送ります — あと {秒}秒 | Z で取り消す。CC がなければ人数は省く |
| I27 | Answered {x} | {x} に答えました | 外のアプリへの回答後 |
| I28 | Wants to connect | つなごうとしています | 入力中・小窓や練習の表示中。Open で許可の小窓へ |
| I29 | Waiting for {x}… | {x} を待っています… | 接続の小窓。Cursor は Open Cursor（Cursor を開く）で開始 |
| I30 | Accepted / Declined / Answered maybe | 出席／欠席／未定と返しました | 招待への返事 |
| I31 | Cancelled / The time changed | 中止になりました／時間が変わりました | 予定の更新 |
| I32 | Waiting in your browser… | ブラウザで待っています… | 許可待ち。キャンセルできる |

- 取り消しのボタンは「Z Undo」、開くボタンは「O Open」。通常4秒、I26 は取り消し期限（10秒）で消える。I23 は、送るまでの30秒のあいだ出しておく。ほかの知らせが出たら、そのあとに残りの時間で出し直す。2件以上待っていても出すのは1つで、「1 / 2」を押すと次のものに替わる。ほかの知らせが出ているあいだは、その下に1行だけ出す（画面詳細設計 2-5）
- AIが代わりに返信した案件は、完了の一覧の一言を「Replied for you」（代わりに返信しました）にする

## 5. 注意（W）

| ID | 英語 | 日本語 | 出す場所 |
|---|---|---|---|
| W01 | {x} is disconnected — New issues and reviews won’t come in until you reconnect. ［Reconnect］ | {x} の接続が切れています — つなぎ直すまで、新しい Issue やレビューの依頼は届きません。［つなぎ直す］ | Inbox の上（文はアプリごとに変える。まだ決めていないアプリでは「Nothing new will come in until you reconnect.」） |
| W02 | Reconnect needed | つなぎ直しが必要 | 設定の Apps |
| W03 | Needs sign-in | サインインが必要 | 設定の Apps |
| W04 | v{x} is available | v{x} が出ています | 設定の Providers |
| W05 | {n}% used · Resets at {t} | {n}% 使用 · {t} に戻ります | 設定の Providers（80%を超えたら色を変える） |
| W07 | Paused. The rules below still apply. | 止めています。下の決まりは使います。 | 設定の Rules で学習を止めたとき |

## 6. エラー（E）

| ID | 英語 | 日本語 | 次にできること |
|---|---|---|---|
| E01 | Couldn’t send to {x} | {x} に送れませんでした | ［Try again］。X は［Reply on X］（下書きを入れた X の画面を開く） |
| E02 | {x} isn’t signed in | {x} にサインインしていません | 設定の Providers を開く |
| E03 | {x} plan ran out — Resets at {t} | {x} の使える量を使い切りました — {t} に戻ります | 代わりのモデルで始める |
| E04 | Not found yet — Run the command, then check again | まだ見つかりません — コマンドを動かしてから、もう一度確かめてください | ［Check again］ |
| E05 | Couldn’t create the folder | フォルダを作れませんでした | 名前を変えて、もう一度押す |
| E06 | Couldn’t reach {x} | {x} につながりません | あとで自動でやり直す |
| E07 | No results for “{x}” | 「{x}」は見つかりませんでした | 検索の言葉を変える |
| E08 | Couldn’t sign in to {x}. Check the key and try again. | {x} につなげませんでした。キーを確かめて、もう一度試してください。 | キー・アプリパスワードを入れ直す |
| E09 | That didn’t work. Try again. | うまくいきませんでした。もう一度試してください。 | もう一度試す（ほかのどれにも当たらないとき） |
| E10 | Too late to undo | もう取り消せません | 案件を開いて見直す |
| E12 | GitHub isn’t connected yet / GitHub is disconnected | GitHub は、まだつないでいません／GitHub の接続が切れています | ［GitHub をつなぐ］［つなぎ直す］で、GitHub の接続を始める |
| E13 | Use an https:// or git@ URL without a name or password | 名前とパスワードの入っていない、https:// か git@ のURLを使ってください | 住所を直す |
| E14 | Didn’t catch that | 聞き取れませんでした | もう一度話す |
| E15 | Microphone is off | マイクがオフになっています | Open Settings（設定を開く）でマイクを許可する |
| E16 | Voice needs macOS 26 | 音声入力は macOS 26 以降で使えます | 欄に打ち込む |
| E17 | Couldn’t connect | つなげませんでした | アプリの接続に失敗 |
| E18 | Limit reached. Try again later. | 上限に達しました。しばらくしてからもう一度試してください。 | 時間をおいてつなぐ |
| E19 | Turn on the Google Calendar API | Google Calendar API をオンにしてください | Google を開いて有効にする |
| E11 | Files can be up to 10 MB | ファイルは 10 MB までです | 小さいファイルを選ぶ |

- 断られた操作の理由は、右上（設定の中なら設定の右上）の知らせに、案件の題と一緒に出す。画面はそのまま。プロジェクトを足す小窓では、欄の下に出す
- E03 の「戻る時刻」は、使い切った枠の時刻を「 · 」でつなぐ

## 7. ほかのアプリ向け（A）

MCP の答えに入れる文。ほかのアプリのAIが読むので、英語だけで書く。

| ID | 文 | 出すとき |
|---|---|---|
| A01 | Missing or invalid key. Ask the user to connect this app in Settings › Providers › Use Octree from outside. | 鍵がない、無効、期限切れ（`not_allowed`） |
| A02 | A question and at least two options are required. | 問いか選択肢が足りない（`invalid_request`） |
| A03 | No request with this id. | ID が違う（`not_found`） |
| A04 | Artifact is too large. Send a link instead. | 成果物が大きすぎる（`too_large`） |
| A05 | Still waiting. Call wait_for_decision again or check later. | 時間内に決まらなかった |
| A06 | The user dismissed this request. | ユーザーが要らないとした |
| A07 | This needs a higher access level. Use ask_decision to ask the user instead. | 上限を超える操作（`over_limit`） |
| A08 | Only the user can do this. | 人だけの操作（`human_only`） |
| A09 | The user has paused this app. | 止められている（`paused`） |
| A10 | Waiting for the user to decide. Item: {id} | 案件になった（`waiting_for_user`。エラーではない） |
| A11 | Too many requests. Try again in {n} seconds. | 呼び出しが多すぎる（`busy`） |

## 8. 未決定

| # | 決めること |
|---|---|
| 1 | アプリごとの W01 の文（Gmail、Slack など） |
| 2 | E03 のときに、代わりのモデルで自動で始めるか、聞くか |
