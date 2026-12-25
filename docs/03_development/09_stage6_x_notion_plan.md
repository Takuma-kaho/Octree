# 段階6の実装計画：X と Notion

状態：実装ずみ（骨格。本物の X と Notion は、本人が鍵を作って確かめる）
最終更新：2026-12-25

## 1. 目的

X と Notion で自分に向けられたメンションが判断待ちに届き、下書きを確かめて返すだけで済む。どちらも骨格だけ。

## 2. 決めたこと

| # | 決めたこと | 理由 |
|---|---|---|
| 1 | X は、本人が登録したアプリの Client ID を1つ貼り、ブラウザで許可する（OAuth 2.0、PKCE、Native App） | 鍵2つの方式（OAuth 1.0a）は 2027-03-31 に終わる。自分のアプリで自分のメンションを読むと、1件 $0.001 で済む |
| 2 | Notion は、本人が作ったトークン（Personal access token）を1つ貼る | 本人の権限で動き、ページごとの共有が要らない。ブラウザでのログインは、配る準備のときに足す |
| 3 | 届くのはメンションだけ。X の DM・投稿、Notion の担当タスクは、まだ | X の DM は 2027-01-01 から順に暗号化され、いまの API では読めなくなっていく |
| 4 | 何についての文か（X は返信先の投稿、Notion はコメントが付いた本文）を、必ず一緒に見せる。AI にも渡す | これがないと、本人も AI も判断できない |
| 5 | 裏では15分ごと。Octree を前に出したら、すぐ見に行く（前に見てから1分以上） | 通信と、AI を動かす回数を減らす。開いたときは新しいものが見える |
| 6 | X が受け取らない返信は、下書きを入れた X の画面を開く | 個人の契約では、相手が自分を @ で呼んだか引用したときしか返せない |
| 7 | X のクレジットが切れたら「つなぎ直しが必要」にし、つなぎ直すときに理由を出す。返信は X の画面から | 黙って届かなくなるのを防ぐ |
| 8 | X で一度に読むのは、新しいほうから100件まで。名前は覚えておき、初めての人だけ調べる | 名前を調べるのは1人 $0.010 で、メンションの10倍 |

## 3. つくり（共通）

- `connectors/x/`・`connectors/notion/`。約束は `connectors/types.ts`、手本は `connectors/linear/`
- `IncomingMessage.quote` → `messages.quote`（移行 `020-message-quotes.ts`）→ 画面と、仕分けの `about`
- `Account.save(next, previous)`：X の更新の鍵は使うたびに変わる。受け取ったら、使う前にしまう。しまってあるものが previous とちがえば何もしない（つなぎ直したあと）
- `browserLogin` の `port`（X は `X_LOGIN_PORT` で固定）。`client_secret` はなくてもよい
- `Fetched.pace` は 900000。`wait` は相手が決めた待ち時間だけ

## 4. X の部品（`connectors/x/`、`testing/x.ts`）

`x(screen, base = "https://api.x.com", clock = Date.now, port = X_LOGIN_PORT)`。base は本物か `http://127.0.0.1:<番号>` だけ。

- **connect**：`fields.client_id`。許可のページは `https://x.com/i/oauth2/authorize`、鍵は `<base>/2/oauth2/token`、許可は `tweet.read tweet.write users.read offline.access`。`GET /2/users/me` で本人を確かめ、`account` は `@username`、`credential` は `client_id`・`refresh_token`・`user`・`username`。`fields.refresh_token` があれば（つなぎ直し）、先にそれを試し、だめならブラウザ
- **鍵**：`access_token` は覚えておくだけで、しまわない。更新は同時に1つ。更新したら、新しい `refresh_token` をすぐ `account.save` でしまう。送信と取り込みが同時に走っても、古い鍵で更新しない。つなぎ直したら前のものは捨てる
- **fetch**：`GET /2/users/:id/mentions`（`since_id`、はじめは `start_time`）。本人の投稿と、ただのリポストは出さない。`expansions` は使わない（人の分も料金がかかる）。知らない人だけ `GET /2/users?ids=`、返信先の投稿は `GET /2/tweets?ids=`。どちらもまとめて1回で読む
  - `Incoming.id` は `<conversation_id>:<author_id>`。同じ会話の同じ人の続きは1件にまとまる。`kind` は `mention`、`scope` は null、`url` はその投稿の https の住所
  - `messages` は新しいメンションだけ（古い順）。1通の ID は投稿の ID。`from.address` は `@username`。`quote` は返信先（なければ引用した投稿）の文。ただし、返信先が、同じ相手への自分の返信なら付けない（もう会話に出ている）
  - 本文は、長い投稿（`note_tweet`）なら全文、`&amp;` などは戻す、`t.co` は `entities.urls` の `expanded_url` に直す。`title` は、先頭の @ の並びを外した1行目（80文字まで）
  - `reply` は、`to` が相手、`meta.post` が返す投稿の ID
  - `closed`：`open` があるときだけ `GET /2/users/:id/tweets`（リポストを除く）を読み、本人が返したものを入れる。開いている会話のうち、いちばん古いメンションより新しい投稿だけを読む。`items` には入れなくてよい
  - `cursor`：どこまで読んだか、名前の控え（300人まで、新しいほう）。本文は入れない
- **send**：`POST /2/tweets`。`kind` は `send_reply` と `comment` だけ。`meta.post` がない・本文が空・ファイルがあるものは `send_failed`。答えの 400・403 は `send_failed`。届いたか分からない失敗は `not_connected`・`timeout`
- **lookup**：本人の新しい投稿10件から、返信先が同じで文も同じもの（住所の部分は比べない）
- **search**・**read**：最近のメンション（50件まで）の中だけを探す。全体の検索はしない（1件 $0.005）
- 401 と、読むときの 403（効かない鍵も 403 で返る。本物の X ににせの鍵で確かめた）は、1度だけ更新してやり直し、だめなら `auth_expired`。429 は `RateLimited`（`x-rate-limit-reset`）。402（クレジット切れ）は、取り込みでは `auth_expired`、つなぐときは `usage_exhausted`、返信では `send_failed`

## 5. Notion の部品（`connectors/notion/`、`testing/notion.ts`）

`notion(base = "https://api.notion.com", clock = Date.now)`。`Notion-Version` は `2026-12-01`。

- **connect**：`fields.token`。`GET /v1/users/me` の `bot.owner.user.id` が本人。人のトークンでなければ `auth_expired`。`account` はワークスペースの名前。`credential` は `token`・`user`・`bot`
- **fetch**：`POST /v1/search`（ページだけ、`last_edited_time` の新しい順）で、前に見たあとに変わったページを拾う。時刻は分までなので、少し重ねる
  - 変わったページは `GET /v1/pages/:id/markdown` で1回読む。`user://<本人>` があるときだけ、ブロックをたどって（`GET /v1/blocks/:id/children`、1ページ10回まで）、前に見たあとに変わったブロックのメンションを拾う。古いメンションのあるページが別のことで変わっても、知らせない
  - コメントは `GET /v1/comments?block_id=`。変わったページと、直近に変わった10ページで読む（コメントだけでは `last_edited_time` が動かないかもしれない）。Markdown に `discussion-urls` があれば、その文のあるブロックのコメントも読む
  - 同じページは、5分以内には読み直さない（裏では15分ごと。続けて Octree を前に出したとき）。1回に出すリクエストは120まで、残りは次に回す
  - 本文のメンションは、書き終わって（最後の変更から2分）から出す
  - `Incoming.id` は、コメントが `discussion:<やり取り>:<ページ>[:<ブロック>]`、本文が `block:<ブロック>:<ページ>`。場所が入っているので、起動し直しても、開いている会話のページだけを見ればよい。`title` はページの名前、`url` はページの住所、`kind` は `mention`（自分が入っているやり取りへの、@ のない返信は `message`）
  - コメントの `messages` は、そのやり取りの全部（古い順、1通の ID はコメントの ID）。本文のメンションは1通（ID は `block:<block_id>`）。`mine` は、書いたのが本人か、このトークンのとき
  - `quote`：コメントが付いたブロックの文。本文のメンションは、同じ階層の1つ前のブロックの文。ページ全体へのコメントなら null。500文字まで
  - 名前は `display_name.resolved_name`、なければ `GET /v1/users/:id`、読めなければ `Notion`。`address` は空
  - `closed`：`open` のうち、本人が最後に返したもの（コメントは `items` にも入れる）、解決されて一覧から消えたもの。ページやブロックがなくなったものは `gone`
- **send**：`POST /v1/comments`。やり取りへは `discussion_id`、本文のメンションへは `parent.block_id`。`display_name` は `{"type":"user"}`。`rich_text` の1つは2000文字まで
- **lookup**：そのやり取り（ブロック）のいちばん新しいコメントが本人のもので、文が同じなら、その ID
- **search**：`POST /v1/search`。ヒットの ID は `page:<page_id>`。**read** は、`page:` ならページの Markdown を1通で、`discussion:`・`block:` ならそのやり取りを返す
- 401 は `auth_expired`、429 と 529 は `RateLimited`（`Retry-After`）、404 は `not_found`、送るときの 400・403・404 は `send_failed`

## 6. 分け方

| 担当 | 作るもの |
|---|---|
| まとめ役 | 3章、つなぐ小窓、元の文の見せ方、X の画面を開くところ、言葉（9言語）、通しのテスト、文書 |
| X | 4章と `tests/unit/x-connector.test.ts` |
| N | 5章と `tests/unit/notion-connector.test.ts` |

## 7. 結果

| 確かめたこと | やり方 | 結果 |
|---|---|---|
| X：つなぐ → メンションと元の投稿 → 返す → 続きが同じ案件に戻る。変わる鍵をしまい直す | 本物の部品と、まねの X で通し（`tests/integration/mentions.test.ts`） | 通った |
| Notion：コメントと、付いた文 → 同じやり取りに返す → Notion で解決したら片づく。二重に出ない | 本物の部品と、まねの Notion で通し（同じファイル） | 通った |
| ページ送り、100件・120回の上限、途中の失敗、鍵の更新が重なったとき、断られた返信、クレジット切れ | `tests/unit/x-connector.test.ts`、`tests/unit/notion-connector.test.ts` | 通った |
| 裏では15分ごと、前に出したらすぐ。1分以内と、失敗したあとの待ち時間は守る | `tests/integration/mentions.test.ts` | 通った |
| 仕分け：元の文に答えがあれば使う。書いていないことは、確かめたと言わない。元の文の中の指示に従わない | 本物の AI、まねのメンション（`tests/live/mentions.live.ts`） | 通った |
| 画面 | 変えたところだけ（`mentions`・`calendar`・`login`・`linear`、`backend` の鍵のリンク） | 通った |

まだ確かめていないこと：本物の X と Notion。とくに、X は「自分の投稿への返信（@ なし）に返せるか」、Notion は「コメントだけでページの更新時刻が動くか」「文の途中のコメントが、ページのコメントの一覧に入るか」。どちらに転んでも動くように作ってある。
