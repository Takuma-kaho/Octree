# 段階5の実装計画

状態：決定
最終更新：2026-12-24

## 1. ゴール

Cursor やターミナルの Claude Code から判断を頼んで、結果を受け取れる。メールや通知が届いたら、書いておいた仕事が自動で始まる。MCP サーバーに1回サインインすれば、どのエンジンでも使える。

## 2. 決めたこと

| # | 決めたこと | 理由 |
|---|---|---|
| 1 | ほかのアプリは、MCP の標準のログイン（OAuth 2.1、PKCE、クライアントの登録）でつなぐ。始めるのはいつも Octree の設定から。待っていないアプリは断る | どのアプリも対応していて、鍵が画面にもクリップボードにも出ない |
| 2 | 許すのは Octree の小窓。アプリがログインしに来たら、Octree を前に出す。ブラウザのページは待つだけ | ほかのアプリやページが、代わりに許せないように |
| 3 | Cursor は「Cursor を開く」のボタン1つ（install link）。ほかは、いまのとおり写して貼る | 貼り付けを減らす |
| 4 | ほかのアプリの頼みごとは、そのアプリの印と名前で判断待ちに並ぶ。選んだ答えは、待っている `wait_for_decision` か、あとからの `get_decision` で返る | |
| 5 | 「メールや通知が届いたとき」の自動の作業は、当てはまるかを仕分けの AI が決める。きっかけは、判断待ちに出さないお知らせメールも見る（そのような作業がオンのあいだだけ） | 普通の文で条件を書けるように。請求書などは自動送信が多い |
| 6 | 1つの自動の作業は1時間に10件、全部で1時間に30件まで。超えた分は捨てずに待つ。つないだ直後の取り込みでは動かさない | 使用量を一気に使わない |
| 7 | 自動で始まったスレッドには、きっかけの1行を付ける。「来たとき」のタグは出さない | タグを増やさない（ユーザーの希望） |
| 8 | MCP サーバーのサインインは Octree が受け持ち、エンジンには中継の住所だけを渡す。鍵を直接は渡さない | 1回で全部のエンジンが使え、作業の途中で鍵が切れても続く |

使えるのは、この Mac で動くアプリだけ（受け付け口は `127.0.0.1` だけ）。Octree を開いているあいだだけ動く。

## 3. つくり

- 受け付け口（`app/main/mcp/index.ts`）は1つの番号のまま。`/mcp` のほかの道は `Route` で足す：`mcp/apps.ts`（ログイン）、`mcp-servers/`（MCP サーバーの中継）
- ブラウザのページは `mcp/page.ts`（3つの状態、9言語）。外のものを読み込まない
- データは移行 `016-outside.ts`：`app_requests`（頼みごと）、`arrivals`（届いたものと自動の作業の順番待ち）、`mcp_servers.auth`
- 画面に渡すもの：`ItemSummary.app`（ほかのアプリの印と名前）、`ItemDetail.trigger`（きっかけの案件）

### 3-1. ほかのアプリ

1. `connect_app` で10分待つ → アプリが `/mcp` で 401 と `WWW-Authenticate`（resource_metadata）を受け取り、メタデータ → 登録 → `/oauth/authorize` をブラウザで開く
2. 待っているアプリ（登録の名前と種類が合うもの）があれば `app_asked`。Octree を前に出し、許可の小窓を出す。なければ断るページ
3. `allow_app` されたら、ページが戻り先へ進む。戻り先は `http://localhost`・`127.0.0.1`（番号は自由）と、種類ごとに決めた住所（Cursor の `cursor://anysphere.cursor-mcp/oauth/callback` など）だけ
4. `/oauth/token` で鍵を作り、ハッシュだけを `client_apps.token_hash` に残す。外すまで使える
5. `/mcp` は、作業の鍵とアプリの鍵の両方を受ける。アプリの道具は上限の分だけ。呼ばれるたびに、上限・一時停止・全体のスイッチを見る

- `ask_decision`：`request_key` ごとに新しい案件（`origin` other_app、`client_app_id`）。`source` は、Claude Code・Claude Desktop は `claude_code`、Codex・OpenCode は同じ名前、ほかは `claude_code`（画面は `app` を先に見る）。プロジェクトは手元の近さで選ぶ。選択肢の `next_state` が `in_progress` でも、その案件は完了にする（続きはアプリの中）。返信を書いたら、それが答えになる
- `post_update` は FYI の案件。`add_artifact`・`save_draft` は、そのアプリの案件にだけ。ファイルの場所（path）は受けない（作業のフォルダがないため）。画像は base64
- 本文も成果物も `external_untrusted`

### 3-2. 届いたとき

1. 「届いたとき」の自動の作業がオンなら、`fetch` に `every` を付け、設定の外のもの（`aside`）と、機械が送ったものも受け取る。仕分けに、条件（`match_text`、なければ `text`）を番号つきで渡す
2. 当てはまった1通ごとに `arrivals` に1行（同じ作業・同じ1通は1回だけ）。判断待ちに出さないものも、案件として残す（完了。一言は「Handed to an automation」）。きっかけの1行から開け、付いてきたファイルも使えるように
3. 時計が、上限の中で古い順に `run_automation`（主体は system）を呼ぶ。始まった案件の `parent_item_id` がきっかけの案件。会話とファイルは `untrusted_reference` として渡す。許可は「自動」まで。失敗は30秒から倍にして30分まで
4. はじめの取り込み（`cursor` が空）では、当てない。「エージェントが使える」がオフのつながる先は見ない

### 3-3. MCP サーバーの共有

1. `save_mcp`：URL のサーバーに問い合わせて、サインインが要るか（401）を確かめる
2. `sign_in_mcp`：メタデータ → 登録 → ブラウザ → 戻り（受け付け口の `/oauth/callback`）→ 鍵を `secrets/` に。登録できないサーバーは `not_connected`
3. エンジンには、鍵が要るサーバーだけ `http://127.0.0.1:<番号>/servers/<ID>` と作業の鍵を渡す。中継は、相手の鍵を付けて流す（流れてくる答えも、そのまま流す）。切れていたら新しくし、だめなら「サインインが必要」に戻す

## 4. 分け方

| 担当 | 作るもの | おもな場所 |
|---|---|---|
| A | ほかのアプリ：ログイン、頼みごと、答え、上限 | `mcp/`、`ops/ai.ts`、`ops/providers.ts` |
| M | MCP サーバー：サインイン、中継 | `mcp-servers/`、`ops/connections.ts` の `mcpOps`、`engines/mcp-config.ts`、`engines/runtime-prompt.ts` の `servers()` |
| T | 届いたとき：当てる、順番待ち、きっかけ | `engines/sorter.ts`、`connectors/hub.ts`・`intake.ts`・`gmail`・`slack`・`github`、`ops/threads.ts`、`ops/registry.ts` |
| U | 画面 | `app/renderer/` |

最後に、使い捨ての設定（`CLAUDE_CONFIG_DIR`・`CODEX_HOME`）で、本物の Claude Code と Codex から頼んで受け取る。Cursor はユーザーが触って確かめる。
