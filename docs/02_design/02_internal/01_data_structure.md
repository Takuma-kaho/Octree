# データ構造設計

状態：たたき台
最終更新：2026-12-23

## 1. 目的・方針

### 1-1. 目的

データベース一覧表（`01_external/03_database_er.md`）の表ごとに、項目の名前、型、決まりを決める。

### 1-2. 方針

- データベースは SQLite（Node に入っている `node:sqlite`）。ファイルは1つ（`app.db`）
- 開くときの設定：`journal_mode=WAL`、`busy_timeout=5000`、`foreign_keys=ON`、`synchronous=NORMAL`、`auto_vacuum=INCREMENTAL`（新しく作るとき）
- 表と項目の名前は英語の小文字とアンダースコア
- ID は文字（`itm_…` など）。日時は UTC のミリ秒（整数）
- 値の種類は、コード定義書の値をそのまま文字で入れる。データベースで値を確かめる（CHECK）。エンジンと案件の来たところだけは、増やすたびに表を作り直さなくてよいように、`@shared/codes` で確かめる（22版）
- 消すときは `deleted_at` に日時を入れる。片付けのときに本当に消す
- 形を変えるときは、番号つきの更新の手順（マイグレーション。1つずつファイルにする）で変える。前の版のデータは自動で直す
- 鍵は入れない

## 2. 表の一覧

| 表 | 一覧表 | 主な索引 |
|---|---|---|
| `items` | T01 案件 | 状態と優先度と日時、プロジェクト、コネクター、外部のID |
| `messages` | T02 1通 | 案件と順番 |
| `proposals` | T03 提案 | 案件 |
| `pulls` | スレッドの PR | 案件ごとに1件、リポジトリと枝 |
| `options` | T04 選択肢 | 提案と順番 |
| `decisions` | T05 判断 | 案件と日時 |
| `requests` | T06 エンジンからの確認 | 案件と状態 |
| `outbound` | T07 送るもの | 状態と送る予定の日時、鍵（一意） |
| `artifacts` | T08 成果物 | 案件 |
| `pins` | T09 ピン | 成果物 |
| `ask_chats` | T29 相談のチャット | 案件 |
| `ask_turns` | T10 相談 | 案件と順番（一意）、チャットと順番 |
| `runs` | T11 エージェントの作業 | 案件、状態 |
| `projects` | T12 プロジェクト | 状態と並び順 |
| `project_folders` | T13 フォルダ | プロジェクトと順番 |
| `connectors` | T14 コネクター | 外部サービス |
| `connector_scopes` | T15 範囲 | コネクター |
| `agents` | T16 エージェント | エンジン（一意） |
| `mcp_servers` | T17 MCPサーバー | — |
| `client_apps` | T18 ほかのアプリ | 鍵の目印（一意） |
| `policies` | T28 任せる範囲 | 操作とコネクター、状態 |
| `automations` | T19 自動の作業 | 状態と次に動く日時 |
| `rules` | T20 学習した決まり | 種類と状態 |
| `logs` | T21 記録 | 日時、対象 |
| `settings` | T22 設定 | キー（一意） |
| `sync_state` | T23 取り込みの状態 | コネクター（一意） |
| `search_index` | T24 検索の索引（FTS5） | — |
| `op_receipts` | T25 操作の受け付け | 操作のID（一意） |
| `effect_outbox` | T26 あとでやること | 状態とやってよい日時、操作のID |
| `run_events` | T27 エンジンの記録 | 作業と順番 |

## 3. 表ごとの項目

型の略：`text`（文字）、`int`（整数）、`bool`（0か1）、`json`（JSON の文字）。「必」は空にできない。

### 3-1. `items`

| 項目 | 型 | 必 | 中身 |
|---|---|---|---|
| `id` | text | 必 | `itm_…` |
| `state` | text | 必 | `needs_decision`・`in_progress`・`done`・`hidden` |
| `origin` | text | 必 | `connector`・`agent`・`user`・`other_app` |
| `connector_id` | text | | 外部サービスから来たとき |
| `agent_id` | text | | エンジンの案件のとき |
| `client_app_id` | text | | ほかのアプリから来たとき |
| `automation_id` | text | | 自動の作業で始まったとき |
| `parent_item_id` | text | | 届いた Issue などを頼んだとき、自動の作業が始まったときの元の案件 |
| `external_id` | text | | 外部サービスでのID（スレッドのIDなど） |
| `sender_name` | text | | 相手の名前 |
| `title` | text | 必 | 題 |
| `ai_line` | text | | AIの一言、または結果の一行 |
| `reason` | text | 必 | 呼ばれた理由 |
| `prep` | text | 必 | 用意の状態 |
| `priority` | text | 必 | `urgent`・`high`・`medium`・`low` |
| `priority_source` | text | 必 | `ai`（任せる）・`user`（本人が指定。引き継ぎ後も固定）・`learned` |
| `project_id` | text | | |
| `mode` | text | | 任せ方（エンジンの案件） |
| `work_state` | text | | `working`・`queued`・`stopped`（進行中のとき） |
| `outcome` | text | | 結果の一行のコード |
| `unread` | bool | 必 | |
| `ask_chat_id` | text | | 開いている相談（同じ案件の `ask_chats.id`。新しい相談でまだ聞いていなければ空） |
| `ask_reads` | text | | 相談役が読むもの（相談のパネルの上に出す） |
| `ask_suggestions` | json | | すぐ聞ける質問 |
| `arrived_at` | int | 必 | 届いた日時 |
| `state_changed_at` | int | 必 | |
| `deleted_at` | int | | |

### 3-2. `messages`

| 項目 | 型 | 必 | 中身 |
|---|---|---|---|
| `id` | text | 必 | `msg_…` |
| `item_id` | text | 必 | |
| `seq` | int | 必 | 案件の中の順番 |
| `author_kind` | text | 必 | `person`・`agent`・`user`・`system` |
| `author_name` | text | | |
| `author_address` | text | | 相手のアドレス、チャンネルなど（名前の横に小さく出す） |
| `author_color` | text | | 相手の印の色。はじめて届いたときに、使っていない色から順に決める |
| `engine`・`model` | text | | エンジンが書いたとき |
| `label` | text | | 名前の横の小さな文字（「wants to run a command」など） |
| `headline` | text | | 大きく出す一文（問い） |
| `failed` | bool | 必 | 失敗を知らせる1通か |
| `comments` | json | 必 | 差分の行へのコメントの配列（artifact_id、path、side、line、body）。既定は空配列 |
| `image` | json | | 作業で作る画像（name、src）。描いている間の src は null |
| `attachments` | json | | 付けたもの（種類、名前、files/ からの場所または参照先のID）。相談はチャットのIDと、送信時の質問・添付名・回答の写し（`snapshot`）を持つ |
| `kind` | text | 必 | 1通の種類（コード定義書 4章） |
| `body` | text | | 本文。段落は空行で分ける |
| `quote` | text | | 何についての文か（X の返信先の投稿、Notion のコメントが付いた文）。本文の上に、背景を付けて出す |
| `to` | text | | 下書き・送った返事の宛先 |
| `command` | json | | 実行したコマンド：コマンド、結果の要約、出力、終わり方 |
| `work` | json | | 作業の記録：種類、数 |
| `trust` | text | 必 | 出どころの印：`user`・`local_workspace`・`external_untrusted` |
| `at` | int | 必 | |

### 3-3. `proposals`・`options`

| 表 | 項目 |
|---|---|
| `proposals` | `id`、`item_id`、`question`、`explain`、`state`（`open`・`accepted`・`rejected`・`replaced`）、`created_at` |
| `options` | `id`、`proposal_id`、`seq`、`label`（英語の名前か中身の文）、`next_kind`（次の一手の種類）、`next_state`（決めたあとの状態）、`result_text`（決めたあとの知らせ）、`recommended`（bool）、`recommend_reason`（おすすめの一行）、`recovery`（失敗時の操作と引数）、`event`（json：予定を作る・変える・消す案。カードの中身と、実行に要る `target`）、`move`（Linear の Issue を進める先の、状態のID） |

### 3-4. `decisions`

| 項目 | 型 | 必 | 中身 |
|---|---|---|---|
| `id` | text | 必 | `dec_…` |
| `item_id` | text | 必 | |
| `proposal_id` | text | | |
| `option_id` | text | | |
| `kind` | text | 必 | `approve`・`instruct`・`reply`・`done`・`hide` |
| `decided_by` | text | 必 | `user`・`policy`（任せる範囲で進めた）。どちらの場合も1行残す |
| `policy_id` | text | | `policy` のとき、使った行 |
| `reply_text` | text | | 返信の文、隠した理由 |
| `reply_route` | text | | `same_thread`・`new_thread_with_summary` |
| `undone_at` | int | | 取り消した日時 |
| `commit_at` | int | 必 | 取り消せなくなる日時（人が決めたときは＋4秒、`grace` のときは待ち時間のあと、`direct` は決めた日時） |
| `at` | int | 必 | |

### 3-5. `requests`

`id`、`item_id`、`run_id`、`kind`（確認の種類）、`detail`（json：コマンド、ファイル、住所など。許可待ちの表示には `temporary_high` を付ける）、`engine_options`（json：エンジンが出した選択肢）、`state`、`answer`、`answered_by`、`expires_at`、`created_at`

#### スレッドの PR（29版で追加）

- `options.pull_action` は `create`（作る）・`auto`（通ったらマージ）・`update`（更新）・`fix`（直す）。それ以外は空
- `pulls` は `id`（案件ID）、`connector_id`、`repo`、`number`、`url`、`branch`、`base`（取り込み先）、`head`（先頭のコミット）、`state`、`auto_merge`、`passed`、`total`、`pushed_at`、`checked_at`、`proposal_id`（最後の問い）、`details`（チェックの結果と失敗の理由）。案件と一緒に消す
- PR 作成の応答がなくても照合できるように、送ったリポジトリ・枝・版を `run_events` の `pull_push` に残し、PR を保存したら外す

### 3-6. `outbound`

| 項目 | 型 | 必 | 中身 |
|---|---|---|---|
| `id` | text | 必 | `out_…` |
| `item_id` | text | 必 | |
| `decision_id` | text | 必 | |
| `run_id` | text | | 作業から生まれたとき（止める操作で一括取り消しに使う） |
| `connector_id` | text | 必 | |
| `kind` | text | 必 | 返信、投稿、コメント、マージ など |
| `level` | text | 必 | どの段階で進めたか：`human_first`・`grace`・`direct` |
| `trust` | text | 必 | もとになった文の出どころの印 |
| `to` | text | | |
| `payload` | json | 必 | 送る中身 |
| `state` | text | 必 | `waiting`・`sending`・`sent`・`failed`・`cancelled` |
| `send_after` | int | 必 | 送ってよい日時（取り消せる時間のあと） |
| `idempotency_key` | text | 必 | 一意。同じ送信を2回しない |
| `external_id` | text | | 送ったあとの外部のID |
| `error` | text | | |
| `sent_at` | int | | |

### 3-7. `artifacts`・`pins`・`ask_chats`・`ask_turns`

| 表 | 項目 |
|---|---|
| `artifacts` | `id`、`item_id`、`message_id`、`trust`（出どころの印）、`kind`（成果物の種類）、`name`、`data`（json：小さな中身）、`file_path`（files/ からの場所）、`pages`（json：ページの名前） |
| `pins` | `id`、`artifact_id`、`item_id`、`chat_id`（最初の質問までは空）、`n`（表示の番号）、`page`、`path`（部品の場所）、`fx`・`fy`（部品の中の位置 0〜1）、`x`・`y`（部品がないときの位置 %）、`sent`（bool）、`created_at` |
| `ask_chats` | `id`、`item_id`、`engine`、`session_id`（エンジンの中の会話）、`told`（json：もう伝えた1通と成果物の id と、中身の目印。はじめは null）、`created_at` |
| `ask_turns` | `id`、`item_id`、`chat_id`、`seq`（案件の中の順番）、`question`、`refs`（json：ピン、画像、ファイル、成果物）、`answer`、`state`（`answering`・`done`・`stopped`）、`engine`、`model`、`effort`、`speed`、`format`、`session_id`、`failure`、`compaction`（要約の状態）、`at` |

1つの案件にいくつでもチャットを持てる。質問とピンの `chat_id` は同じ案件の `ask_chats.id` を指す。26版では旧版の相談を案件と `deleted_at` ごとに分け、消した印のない相談を開く。残っているピンもそこに入れる。

### 3-8. `runs`

`id`、`item_id`、`agent_id`、`started_by`（`user`・`automation`・`run`・`client_app`）、`parent_id`（始めた作業かアプリのID）、`model`、`effort`、`speed`、`permission`（始めた作業やアプリの上限より強くできない）、`trust`（読んだものの中で、いちばん信用の低い印）、`folder_id`、`copy_path`（別のコピーの場所。片づけ後は `rebuild/` で始まる印。作成元と枝はGitのコピー管理領域の `octree-source` に保存）、`scratch_path`（プロジェクトなしの作業場所）、`session_id`（エンジンの中の会話のID）、`state`（`queued`・`working`・`waiting_user`・`stopped`・`succeeded`・`failed`・`cancelled`）、`started_at`、`stopped_at`、`ended_at`

- `resume_at` は停止中の再開予約時刻。案件の一覧と変更通知にも載せる。`timer_resumed_at` は予約から再開した時刻。10分以内にまた止まったら、予約をくり返さない。
- `base` は、作業が触る前と最後に読んだときのフォルダを対にした Git の tree のID（初回の開始時は作業前だけ）。Git で記録できなければ空。作業場所が変わったことは `run_events` の `folder` に残す場所のハッシュで見分ける。
- `doing` は現在の作業（JSON の kind と text）。並行する作業のうち、対象が分かるものを優先し、最後に開始・更新したものを示す。エンジンから文が届いたらその文を示す。作業中以外は null を返す。
- 作業ごとの受け付け口の鍵は、メモリの中だけに持ち、ここには書かない

### 3-9. プロジェクトとつながる先

| 表 | 項目 |
|---|---|
| `projects` | `id`、`name`、`color`、`icon`、`state`（`active`・`archived`）、`sort` |
| `project_folders` | `id`、`project_id`、`path`、`seq`、`created_by_app`（bool）、`github_repo` |
| `connectors` | `id`、`service`、`account_label`、`state`、`enabled`（bool）、`feed`、`agents_allowed`（bool）、`checked_at`、`connect_method`（`cli_login`・`browser_login`・`app_password`・`api_key`）、`secret_ref`（`secrets/` のファイルの名前）、`notice_dismissed_at`（Inbox の上の知らせを閉じた日時。状態が変わったら空にする） |
| `connector_scopes` | `connector_id`、`scope`、`selected`（bool） |
| `agents` | `id`、`engine`、`version`、`latest_version`、`state`、`plan_label`、`hidden_models`（json）、`default_permission`（`ask`・`edits`・`auto`・`full`。はじめは `auto`）、`checked_at` |
| `mcp_servers` | `id`、`name`、`url`、`command`（json）、`local`（bool）、`state`、`enabled`（bool）、`found_in`、`secret_ref` |
| `client_apps` | `id`、`kind`（`claude_code`・`codex`・`opencode`・`cursor`・`claude_desktop`・`other`）、`name`、`token_hash`（許したときに入れる）、`level`（`view`・`suggest`・`work`）、`enabled`（bool）、`key_expires_at`（待つ期限。許したら空にする）、`asked_at`（ログインしに来た日時）、`connected_at`、`last_used_at`、`deleted_at` |
| `policies` | `id`、`op`（`send`・`reply`・`decide`）、`kind`（返信、投稿、マージなど。空ならすべて）、`connector_id`、`target`（json：相手、チャンネル、リポジトリ）、`project_id`、`level`（`human_first`・`grace`・`direct`）、`covers_untrusted`（bool：相手と種類を名指しで任せたもの）、`state`、`created_at` |

### 3-10. 自動の作業・決まり・記録・設定

| 表 | 項目 |
|---|---|
| `arrivals` | `id`（開始操作のID）、`automation_id`・`message_id`（組で一意）、`item_id`（元の案件）、`at`（到着日時）、`started_at`（未開始は空、開始後は上限の集計に使う）、`attempts`、`retry_at` |
| `automations` | `id`、`text`、`trigger`（`schedule`・`similar`）、`repeat`（コード定義書 10章）、`days`（json：曜日）、`date`（`1`〜`28`・`last`）、`every`（時間）、`time`（30分刻み）、`match`（json：似たものの条件）、`mode`、`model`・`effort`・`speed`・`permission`（`runs` と同じ）、`files`（json：付けたもの）、`project_id`、`no_project`（明示したプロジェクトなし）、`enabled`（bool）、`last_run_at`、`next_run_at`、`first_item_id` |
| `rules` | `id`、`kind`、`source`、`text`（人が読む文）、`condition`（json：機械が読む条件）、`effect`（json：隠す、優先度、おすすめ）、`state`、`hits`、`last_hit_at`、`origin_item_id`、`created_at` |
| `logs` | `id`、`actor`、`op`、`target_kind`、`target_id`、`diff`（json：要るものだけ）、`at` |
| `settings` | `key`、`value`（json）、`updated_at` |
| `sync_state` | `connector_id`、`cursor`（どこまで取り込んだか）、`state`、`retry_at`、`last_error`（コードのみ）、`attempts`（連続失敗回数）、`wait_until`（相手の指定期限） |
| `search_index` | FTS5（`trigram`。日本語は言葉の切れ目がないため、3文字ずつで索引を作る）。大文字・全角・半角カナ・カタカナの違いをそろえた文で（濁点の付いた半角カナは、2文字を1文字に合わせてから）作る。`item_id`、`title`、`body`、`sender`、`project`。2文字までの言葉は `LIKE` で探す |
| `op_receipts` | `op_id`（一意）、`op`、`actor`、`caller_id`、`input_hash`、`accepted_at`、`status`、`result`（json）、`error` |
| `effect_outbox` | `id`、`op_id`、`run_id`（作業に結びつくとき）、`kind`（`send_outbound`・`answer_request`・`prompt_engine` など）、`payload`（json）、`status`（`pending`・`running`・`succeeded`・`failed`・`cancelled`）、`attempts`、`available_at`、`lease_owner`、`lease_expires_at`、`last_error`、`created_at`、`completed_at` |
| `run_events` | `seq`（増える番号）、`run_id`、`event_type`、`payload`（json）、`at` |

## 4. 決まり

| 決まり | 中身 |
|---|---|
| 1回の判断で変えるもの | `decisions` を足し、`items`・`proposals`・`requests`・`outbound` を1回の書き込みで変える |
| 出どころの印 | 弱い順に `external_untrusted` ＜ `local_workspace` ＜ `user`。いくつかのものから作ったら、いちばん弱い印を引き継ぐ。印を強くする操作は作らない |
| 任せる範囲 | 当たる行がなければ `human_first`。相手を決めた行は `connector_id` を必ず持ち、ほかのアカウントには当てない。いくつも当たったら、相手 → 種類 → プロジェクト → コネクターの順に、細かく決めたものを使う。同じ細かさなら、きつい方 |
| 止める | `runs.state` と `items.work_state` を `stopped` にし、その作業・案件の送信待ちを判断ごと取り消す。エンジンへの返答と差分コメントは再開まで保留する。1回の書き込みで行う |
| 取り消し | `decisions.undone_at` を入れ、変えたものを元に戻す。`outbound` と、まだ始まっていない `effect_outbox` は `cancelled` にする |
| ピンの番号 | チャットと成果物ごとに1から付ける。送った番号は固定し、消したときは同じ組の未送信分だけを詰める。参照にはピンのIDを使う |
| 設定の値 | 中の値はコード定義書 13章の値。画面の短い書き方は使わない。`settings` には変えたものだけを残し、ほかは読むときに、今のはじめの値で補う（あとから設定が増えても、前のデータのまま開ける） |
| 片付け | `deleted_at` から30日たったもの、完了を残す期間を過ぎた案件を消す。`files/` も消す |

### 外部サービスの会話

- `connectors.secret_ref` は暗号化した鍵の参照、`archive_since` は連動開始時刻。範囲は `connector_scopes.remote_id` で照合する。
- `conversations` は案件ごとに元のURL・件名・返信先・外したCC・アーカイブ状態と再試行・任せられる下書きを持つ。`messages(item_id, external_id)` は一意。
- `outbound.destination` は判断時の返信先、CC、会話ID、件名、返信用情報。書き出しには含めない。

## 5. ファイルの上限と未決定事項

| # | 決めること |
|---|---|
| 1 | 決定済み。添付・成果物は1ファイルにつき 10 MiB（base64 復号後）。画像は PNG・JPEG・WebP の中身を確認する |
| 2 | 記録（`logs`）を残す期間 |

## 6. 段階1の保存項目

- 版は SQLite の `user_version`。既存ファイルは更新前に `VACUUM INTO` で WAL の内容を含めて同じフォルダにコピーし、更新全体を1回のトランザクションで行う。コピーが完成してから、このデータベースの古い更新前コピーを消し、最新の1つだけを残す。
- `items.source` は一覧の印、`current_from_seq` は経緯をたたむ境目（1始まり）、`opened_order` は「最近」の順（頼む・返信・決める・完了・止める／続ける・相談をした順。開いただけでは変えない）。画面の選択位置は画面で持つ。下書きは `messages` の `draft` に置き、`send_label` と編集前の `original_body` を持つ。外部に送る選択肢のアカウントは `options.connector_id`。
- 28版で `runs.base` を追加。コードの変更（`code_change`）は、ファイルごとの `hunk` を `hunks` の配列に移し、離れた変更箇所をすべて持てるようにする。行で比べられないファイルは空配列。表示を省いた行数（`more`）はファイルごとに持つ。
- `runs.waiting_for` は待つ理由。`ask_turns.engine`・`format` は回答の表示用。`rules.origin` は元の文。`automations.engine` は使うエンジン。`agents` に enabled、account、models、efforts、usage、install_command を持つ。`mcp_servers.found_in` は未追加なら検出元の配列。
- `undo_changes` は取り消しのID、item_id、op_id、期限 until、元の値 previous（JSON）、undone_at。判断には判断IDを使う。30秒待ちの取り消しは `undo_id` に outbound_id も指定できる。人が決めた外部送信は10秒、任せた送信は待ち時間だけ取り消せる。
- 優先度の決まりの `condition` は、送り主なら `{sender}`、仕事の中身なら `{topic, items: [案件ID…]}`。使った案件のIDは編集・削除後も残す。`effect.priority` は書き直すまでの高さ。`trust` は、選ばれなかったものも含めて、読ませた案件のうち最も低い信頼度。27版では送り主の代わりにアプリ名で覚えた決まりと、その回数を外す（同じ名前の人のものは残す）。
- `learning_counts` は分類と条件の組をJSONにした key と count。優先度は相手と高さ、未編集の連続送信はアカウント・相手・種類で分ける。
- `op_receipts` は `op_id` を指定した変更だけに残す。`caller_id` と主体、操作名、検査後の引数の SHA-256（`input_hash`）を照合する。3版より前の受け付け記録は引数を照合できないため、結果を消して同じIDでの再実行を断る。操作のログの op は操作名、送信結果はコード定義書15章の値。引数や結果はログに入れない。
- デモ専用の `demo_deliveries` は送信先の受領記録の代わり。送信の鍵と外部IDだけを、送信結果の記録とは別に確定する。`effect_outbox` の `demo_arrival` は本人の判断から12秒後に1度だけ届くメール。見立てを通すのはこの固定の例文だけ。実サービスへの送信や鍵の発行は行わない。
- `policies.target_address` は設定時に同じアカウントで確認できた本人のアドレスまたはチャンネル。表示名に対して1つに定まらない場合、元の相手と一致しない場合は自動返信しない。2版より前の名指し許可は再設定が必要。設定値の列もキーごとの CHECK で確認する。

- 段階1では、未配信の作業記録を `demo_messages`、相談の回答を `demo_answers` に配信予定時刻とともに持つ。受信時に条件の合った作業は `demo_matches` に置き、開始と同時に消す。作成を模擬したフォルダは `demo_folders` に置く。`automations` と `client_apps` の `sort` は新しいものを先頭に追加するために使う。接続鍵は再送しないので `connect_app` の受領記録には結果を残さない。
- 添付ファイルの参照は `file:<案件ID>/<成果物ID>.<拡張子>`。未実行の自動の作業は案件IDの代わりに自動の作業のIDで保存し、実行ごとに新しい案件にコピーする。画面は `app://octree/files/` 以下で開く。画像以外はダウンロード専用。
- 全消去の片付けが終わるまで `pending_reset` に1行残す。7版で本人の「パス:行番号」付きの1通を新しい側のコメントに移し、元のラベルと本文を空にする。6版で投稿の画像を参照文字列から `{name, src}` に移す。相談を同じ条件で再開するため `ask_turns.effort` と `speed` を残す（旧版は medium・standard）。`demo_matches.attempts` と `retry_at` は再試行回数と次に試せる日時、`automations.time_zone` は次回日時の計算に使った地域。
