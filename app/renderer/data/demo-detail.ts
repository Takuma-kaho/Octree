// 案件を開いたときの中身（docs/02_design/01_external/13_demo_data.md の 4章）
// opts: [ボタンの名前, 決めたあとの知らせ, 決めたあとの状態]
// ask: 相談（右のサイドチャット）で、相談役が読むものと、答えの例
//   read: 相談役が読むもの（「、」区切り。右のパネルの上に並ぶ）
//   answers: [聞いた文に含まれる言葉（正規表現）, 答え（HTML。表・数式・コード・出典・絵も書ける）]
//   絵：<div class="ak-gen" data-title data-fields="A|+B" data-button>（+ は変わった欄）

import type { ItemState } from "./demo";

// ---------- 成果物 ----------
// 案の画面の絵（screens/artifacts.ts の mockShot）
export type MockKind = "list" | "cards" | "tabs";
export type DiffLine = [sign: " " | "+" | "-", text: string];
export interface Hunk {
  at: [before: number, after: number];
  head: string;
  // 出していない残りの行数
  more?: number;
  lines: DiffLine[];
}
export type DiffFile = [name: string, added: number, removed: number, hunk?: Hunk];
export interface CodeArt {
  type: "code";
  total: string;
  pr?: { repo: string; num: number; head: string; base: string };
  files: DiffFile[];
}
export interface CompareArt {
  type: "compare";
  options: [key: string, name: string, kind: MockKind, recommended?: boolean][];
}
export interface ChoicesArt {
  type: "choices";
  options: [key: string, name: string, desc: string, recommended?: boolean][];
}
export interface FormArt {
  type: "form";
  fields: string[];
  button: string;
}
export interface PhotosArt {
  type: "photos";
  caption: string;
}
export interface PostArt {
  type: "post";
  text: string;
  image: string;
}
export interface BarsArt {
  type: "bars";
  title: string;
  note: string;
  labels: string[];
  values: number[];
  base?: number;
}
export interface PlanArt {
  type: "plan";
  total: string;
  steps: [name: string, estimate: string, days: number][];
}
// 右のパネルで大きく開けるもの
export type OpenableArt = CodeArt | CompareArt | FormArt | PhotosArt | PostArt;
export type Art =
  | OpenableArt
  | ChoicesArt
  | BarsArt
  | PlanArt
  | { type: "command"; line: string }
  | { type: "error"; line: string; note: string }
  | { type: "checks"; title?: string; sum?: string; rows: [name: string, result: string][] }
  | { type: "progress"; title: string; done: number; left: number; note: string }
  | { type: "invoice"; month: string; rows: [name: string, price: string][]; total: string };

// ---------- やり取りの1回。あなた・相手・エンジンのどれか ----------
interface TurnBase {
  you?: undefined;
  person?: undefined;
  agent?: undefined;
  sub?: string;
  text?: string;
  time?: string;
  // 大きく出す問い
  q?: string;
  p?: string[];
  art?: Art[];
  fail?: boolean;
  paused?: boolean;
}
export interface YouTurn extends Omit<TurnBase, "you"> {
  you: true;
  text: string;
  time: string;
}
export interface PersonTurn extends Omit<TurnBase, "person"> {
  person: string;
  initial: string;
  color: string;
  text: string;
}
export interface AgentTurn extends Omit<TurnBase, "agent"> {
  agent: true;
}
export type Turn = YouTurn | PersonTurn | AgentTurn;

// 知らせが空のものは、決めずに返信の欄を開く
export type Choice = [label: string, status: string, next: ItemState];
export interface AskData {
  read: string;
  chips: string[];
  answers: [pattern: string, html: string][];
  promote: string;
  // 結論を、返信の欄ではなく下書きに入れる
  toDraft?: boolean;
}
export interface Detail {
  reason: "decision" | "reply" | "review" | "fyi" | "maybe";
  mode?: "act_notify";
  engine?: boolean;
  learned?: boolean;
  earlier?: Turn[];
  turns: Turn[];
  draft?: { to: string; send: string; text: string };
  rule?: string;
  opts: [Choice, ...Choice[]];
  ask?: AskData;
}

const you = (text: string, time: string): YouTurn => ({ you: true, text, time });

export const DETAILS: Record<string, Detail> = {
  D03: {
    reason: "decision",
    engine: true,
    turns: [
      {
        agent: true,
        sub: "wants to run a command",
        q: "npm install sharp を実行していい？",
        p: ["写真を軽くするための部品です。"],
        art: [{ type: "command", line: "npm install sharp" }],
        paused: true
      }
    ],
    rule: "Recommended: Allow once. You usually allow package installs once (learned).",
    opts: [
      ["Allow once", "Allowed once. Claude Code resumed", "progress"],
      ["Allow for this task", "Allowed for this task", "progress"],
      ["Deny", "Denied. Claude Code will find another way", "progress"]
    ],
    ask: {
      read: "エンジンからの確認、実行しようとしているコマンド、学習した決まり",
      chips: ["この部品は安全？", "入れないとどうなる？"],
      answers: [
        [
          "安全",
          "sharp は画像を縮めるための、よく使われる部品です。入れると、プロジェクトが約30MB大きくなります。"
        ],
        [
          "入れない",
          "写真を軽くする作業ができません。別のやり方（Macの標準の道具を使う）もありますが、遅くなります。"
        ]
      ],
      promote: "今回だけ許す。終わったら、増えた容量を教えて。"
    }
  },
  D09: {
    reason: "decision",
    turns: [
      {
        agent: true,
        sub: "stopped",
        fail: true,
        q: "テストが10分たっても終わらず、作業が止まりました",
        p: ["ダークモードの作業とは別の作業です。1つのテストが、ずっと待ち続けているようです。"],
        art: [{ type: "error", line: "✕ sync/offline.test.ts › waits for reconnect", note: "timeout 600s" }]
      }
    ],
    opts: [
      ["Skip that test and retry", "Retrying without that test", "progress"],
      ["I’ll look myself", "Moved to In progress", "progress"]
    ],
    ask: {
      read: "止まった作業の記録、止まったテストの名前",
      chips: ["なぜ止まった？", "飛ばしても大丈夫？"],
      answers: [
        ["なぜ|止ま", "オフラインから戻るのを待つテストで、戻る合図が来ないまま待ち続けていました。"],
        [
          "飛ば|大丈夫",
          "このテストは今回の作業と関係ありません。飛ばしても、今回の変更の確かめには影響しません。"
        ]
      ],
      promote: "そのテストは飛ばしてやり直して。止まった理由は、別の作業として調べておいて。"
    }
  },
  D01: {
    reason: "decision",
    earlier: [
      you("iPhoneとMacで同期がずれる件を直して", "3h ago"),
      {
        agent: true,
        q: "原因は保存の順番でした。オフラインから戻ったときも同じことが起きます。一緒に直す？",
        time: "2h ago"
      },
      you("うん、一緒に直して", "2h ago"),
      {
        agent: true,
        sub: "work log",
        text: "保存の順番を直した → オフラインの戻りを直した → テストを24件流した",
        time: "1h ago"
      }
    ],
    turns: [
      {
        agent: true,
        q: "iPhoneとMacの同期のずれを直しました。マージする？",
        p: ["保存の順番が入れ替わることがあったので、順番を必ず守るようにしました。"],
        art: [
          {
            type: "code",
            total: "3 files · +42 −8",
            pr: { repo: "memo-app", num: 128, head: "fix/sync-order", base: "main" },
            // [名前, 増えた行, 減った行, 中身]。中身は差分の一部（残りは「ほか n 行」）
            files: [
              [
                "src/sync/queue.ts",
                31,
                6,
                {
                  at: [12, 12],
                  head: " export class SyncQueue {",
                  more: 22,
                  lines: [
                    [" ", "  private pending = new Map<string, Note>();"],
                    ["-", "  private running = 0;"],
                    ["+", "  private tail: Promise<void> = Promise.resolve();"],
                    [" ", ""],
                    ["-", "  push(note: Note) {"],
                    ["-", "    this.pending.set(note.id, note);"],
                    ["-", "    void this.flush(note.id);"],
                    ["+", "  // 前の書き込みが終わってから、次を始める"],
                    ["+", "  enqueue(task: () => Promise<void>) {"],
                    ["+", "    this.tail = this.tail.then(task, task);"],
                    ["+", "    return this.tail;"],
                    ["+", "  }"],
                    ["+", ""],
                    ["+", "  push(note: Note) {"],
                    ["+", "    this.pending.set(note.id, note);"],
                    ["+", "    return this.enqueue(() => this.flush(note.id));"],
                    [" ", "  }"]
                  ]
                }
              ],
              [
                "src/sync/merge.ts",
                9,
                2,
                {
                  at: [40, 40],
                  head: " export function merge(local: Note, remote: Note) {",
                  more: 4,
                  lines: [
                    ["-", "  if (remote.updatedAt > local.updatedAt) return remote;"],
                    ["+", "  // 時計のずれに負けないよう、版の番号でくらべる"],
                    ["+", "  if (remote.version !== local.version) {"],
                    ["+", "    return remote.version > local.version ? remote : local;"],
                    ["+", "  }"],
                    [" ", "  return local;"]
                  ]
                }
              ],
              [
                "tests/sync.test.ts",
                2,
                0,
                {
                  at: [88, 88],
                  head: ' describe("sync", () => {',
                  lines: [
                    [" ", '  it("同じメモを2台で同時に直す", twoDevices);'],
                    ["+", '  it("保存の順番を守る", keepsOrder);'],
                    ["+", '  it("オフラインから戻ったとき", afterOffline);'],
                    [" ", "});"]
                  ]
                }
              ]
            ]
          },
          {
            type: "checks",
            title: "Sync tests",
            sum: "24 / 24 passed",
            rows: [
              ["保存の順番を守る", "0.4s"],
              ["オフラインから戻ったとき", "1.2s"],
              ["同じメモを2台で同時に直す", "0.8s"]
            ]
          }
        ]
      }
    ],
    opts: [
      ["Merge it", "Merged", "done"],
      ["Add tests first", "Asked for more tests", "progress"]
    ],
    ask: {
      read: "Claude Code の報告、コードの変更（3ファイル）、テストの結果24件",
      chips: ["何が変わった？", "危ないところは？", "テストは足りてる？"],
      answers: [
        [
          "変わ",
          `<p>書き込みを1列に並べて、前の書き込みが終わるまで次を待つようにしました。変更は <code>queue.ts</code> がほとんどです。</p><pre><span class="lang">ts</span><span class="tk-c">// 前の書き込みが終わってから、次を始める</span>
<span class="tk-k">await</span> queue.<span class="tk-f">enqueue</span>(() =&gt; store.<span class="tk-f">write</span>(note));</pre>`
        ],
        [
          "危な|リスク",
          "書き込みが少しだけ遅くなります（1回あたり約10ms）。メモを大量に読み込むときだけ気づくかもしれません。"
        ],
        ["テスト|足り", "オフラインから戻る場面は3件あります。電池が切れかけのときの場面は、まだありません。"]
      ],
      promote: "マージして。書き込みの遅さは、来週ベンチマークを取って報告して。"
    }
  },
  D04: {
    reason: "reply",
    turns: [
      {
        person: "佐藤 美咲",
        initial: "佐",
        color: "#C98A5B",
        sub: "misaki@minato-cafe.jp",
        text: "春の新メニューの写真を撮ったので、トップの写真を差し替えてもらえますか？",
        art: [{ type: "photos", caption: "Current · New" }]
      }
    ],
    draft: {
      to: "佐藤 美咲",
      send: "Send to 佐藤",
      text: "佐藤さん、写真ありがとうございます。今日中に差し替えて、確認用のリンクをお送りします。"
    },
    learned: true,
    opts: [
      ["Send email", "Sent to 佐藤 美咲", "done"],
      ["Write it myself", "", "decide"]
    ],
    ask: {
      read: "佐藤さんのメール、添付の写真2枚、これまでのやり取り（11月の見積もり）",
      chips: ["写真の大きさは大丈夫？", "前回なにを頼まれた？", "下書きを短く"],
      answers: [
        [
          "大きさ|サイズ",
          "新しい写真は縦長です。トップの枠は横長なので、上下を切ることになります。料理が切れない位置で切れます。"
        ],
        ["前回|頼まれ", "11月は「メニューの値段を税込みで」と頼まれています。写真の指定はありませんでした。"],
        ["短く", "「写真ありがとうございます。今日中に差し替えて、リンクを送ります。」ではどうでしょう。"]
      ],
      promote:
        "写真ありがとうございます。今日中に差し替えて、リンクを送ります。縦長なので、料理が切れない位置で上下を整えますね。",
      toDraft: true
    }
  },
  D05: {
    reason: "reply",
    turns: [
      {
        person: "田中 健",
        initial: "田",
        color: "#5B8AC9",
        sub: "#release",
        text: "金曜のリリース、予定どおりいけそう？",
        art: [
          {
            type: "progress",
            title: "Work left before release",
            done: 8,
            left: 2,
            note: "Left 2 · both today"
          }
        ]
      }
    ],
    draft: { to: "#release", send: "Send", text: "いけそう。残り2件で、どちらも今日中に終わる見込み。" },
    opts: [
      ["Reply in #release", "Sent to #release", "done"],
      ["Write it myself", "", "decide"]
    ],
    ask: {
      read: "田中さんのメッセージ、リリースまでの作業の一覧",
      chips: ["残りの2件は何？", "遅れそうなものは？"],
      answers: [
        [
          "残り|2件",
          "ダークモードの色の修正と、iPadの画面対応です。どちらも作業中で、今日中に終わる見込みです。"
        ],
        ["遅れ", "iPadの画面対応が少しだけ遅れぎみです。それでも木曜には終わります。"]
      ],
      promote: "いけそう。残りはダークモードの色とiPad対応の2件で、どちらも今日中に終わる見込み。",
      toDraft: true
    }
  },
  D02: {
    reason: "decision",
    earlier: [you("設定画面をもっと明るくして", "1h ago")],
    turns: [
      {
        agent: true,
        q: "設定画面、どの案にする？",
        p: ["A は一覧、B はカード、C はタブで分けます。おすすめは A。"],
        art: [
          {
            type: "compare",
            options: [
              ["A", "一覧", "list", true],
              ["B", "カード", "cards"],
              ["C", "タブ", "tabs"]
            ]
          }
        ]
      }
    ],
    opts: [
      ["Use A", "Going with A", "progress"],
      ["Use B", "Going with B", "progress"],
      ["Use C", "Going with C", "progress"]
    ],
    ask: {
      read: "Codex の提案、3つの案の画像、前のやり取り（あなたの指示「もっと明るく」）",
      chips: ["違いをくわしく", "前提は合ってる？", "あなたならどれ？"],
      answers: [
        [
          "違い|くわしく|比較",
          "項目の数で向き不向きが変わります。<table><tr><th></th><th>A</th><th>B</th><th>C</th></tr><tr><td>いまの8項目</td><td>◯</td><td>◎</td><td>◯</td></tr><tr><td>20項目に増えたら</td><td>◎</td><td>△</td><td>◯</td></tr><tr><td>見た目の軽さ</td><td>◯</td><td>◎</td><td>◯</td></tr></table>"
        ],
        [
          "前提|合って",
          "前提は「来月、通知と同期の設定が12項目増える」です（設計メモより）。増えないなら B も十分ありです。"
        ],
        [
          "あなた|どれ|おすすめ",
          "A です。増える前提なら、あとから作り直さずに済みます。よく使う3項目を上に固定すれば、B の軽さにも近づけます。"
        ]
      ],
      promote: "A でいく。よく使う3項目は、いちばん上に固定して。"
    }
  },
  D11: {
    reason: "decision",
    turns: [
      {
        agent: true,
        q: "予約フォームの試作品ができました。この形で進める？",
        p: ["電話番号は必須にしています。"],
        art: [
          {
            type: "form",
            fields: ["Name", "Date and time", "Party size", "Phone (required)"],
            button: "Reserve"
          }
        ]
      }
    ],
    opts: [
      ["Ship it", "Going with this form", "progress"],
      ["Make phone optional", "Asked to make phone optional", "progress"]
    ],
    ask: {
      read: "予約フォームの試作品、喫茶ミナトの営業時間と席の数",
      chips: ["電話番号を必須にした理由は？", "途中でやめる人は増える？", "直したらどう見える？"],
      answers: [
        ["電話|理由", "当日に遅れる・来ないときの連絡のためです。メールより早く届きます。"],
        [
          "やめる|増え",
          `<p>増えやすいです。過去の予約では、途中でやめた人の <b>4割</b>が電話番号の欄で止まっています<span class="cite">1</span>。</p>
<table><tr><th></th><th>必須（いま）</th><th>任意にする</th></tr><tr><td>途中でやめる人</td><td>18%</td><td>≈ 11%</td></tr><tr><td>当日の連絡</td><td>電話 ✓</td><td>メール・SMS</td></tr><tr><td>入力の手間</td><td>4項目</td><td>3項目</td></tr></table>
<p>最後まで予約できる割合は、だいたいこう見積もれます<span class="cite">2</span>。</p>
<div class="math"><math display="block"><mi>p</mi><mo>=</mo><mfrac><msub><mi>n</mi><mtext>done</mtext></msub><msub><mi>n</mi><mtext>start</mtext></msub></mfrac><mo>≈</mo><mn>1</mn><mo>−</mo><mn>0.18</mn><mo>×</mo><mo>(</mo><mn>1</mn><mo>−</mo><mn>0.4</mn><mo>)</mo><mo>≈</mo><mn>0.89</mn></math></div>
<p>確認メールに「遅れるときは ☎ 03-0000-0000 へ」と入れれば、お店の要望も満たせます 👍</p>
<div class="ak-sources"><span>1 過去の予約（12月〜2月）</span><span>2 試作品の計測</span></div>`
        ],
        [
          "どう見え|見た目|直したら",
          `<p>こうなります。電話番号の欄が任意になって、代わりにメールが必須になります。</p><div class="ak-gen" data-title="ご予約" data-fields="Name|Date and time|Party size|+Email (required)|Phone (optional)" data-button="Reserve"></div>`
        ]
      ],
      promote: "電話番号は任意にして、メールを必須にして。"
    }
  },
  // 文章で A・B・C を聞く例（絵のない選択肢）
  D12: {
    reason: "decision",
    earlier: [you("共有機能の要望が増えてきたから、作り方を考えて", "3h ago")],
    turns: [
      {
        agent: true,
        q: "共有機能、どういう方向性にしますか？",
        p: ["3つの進め方を考えました。おすすめは A。まず自分たちで使って、要るものを見極められます。"],
        art: [
          {
            type: "choices",
            options: [
              ["A", "リンクで共有する", "URLを知っている人だけ見られる。1週間でできる", true],
              ["B", "アカウント同士で共有する", "ログインと権限から作る。3週間かかる"],
              ["C", "書き出して渡す", "PDFやテキストで書き出す。2日でできるが、更新は手で"]
            ]
          }
        ]
      }
    ],
    opts: [
      ["Go with A", "Going with A", "progress"],
      ["Go with B", "Going with B", "progress"],
      ["Go with C", "Going with C", "progress"]
    ],
    ask: {
      read: "Codex の提案、共有機能の要望（12件）",
      chips: ["違いをくわしく", "あなたならどれ？"],
      answers: [
        [
          "違い|くわしく",
          `<p>手間と、あとから広げやすいかで違います。</p><table><tr><th></th><th>A リンク</th><th>B アカウント</th><th>C 書き出し</th></tr><tr><td>かかる日数</td><td>1週間</td><td>3週間</td><td>2日</td></tr><tr><td>相手の手間</td><td>なし</td><td>登録が要る</td><td>なし</td></tr><tr><td>あとで広げる</td><td>◯</td><td>◎</td><td>△</td></tr></table>`
        ],
        ["あなた|どれ|おすすめ", "A です。1週間で使い始められて、あとから B に広げられます。"]
      ],
      promote: "A でいく。リンクの有効期限は30日にして。"
    }
  },
  D06: {
    reason: "decision",
    turns: [
      {
        agent: true,
        q: "メニューページの作り直し、この計画で進める？",
        p: ["3段階で進めます。"],
        art: [
          {
            type: "plan",
            total: "about 5 days",
            steps: [
              ["写真と文の差し替え", "1 day", 1],
              ["スマホでの見やすさ", "2 days", 2],
              ["季節メニューの切り替え", "2 days", 2]
            ]
          }
        ]
      }
    ],
    opts: [
      ["Go with this plan", "Started the plan", "progress"],
      ["Reshoot photos first", "Asked to reshoot first", "progress"]
    ]
  },
  D07: {
    reason: "decision",
    turns: [
      {
        agent: true,
        q: "今週の更新のお知らせ、Xに投稿する？",
        p: ["同期の修正と、ダークモードの改善をまとめました。"],
        art: [
          {
            type: "post",
            text: "今週の更新：iPhoneとMacの同期がずれる問題を直しました。ダークモードも見やすくなっています。",
            image: "Memo · this week"
          }
        ]
      }
    ],
    opts: [
      ["Post", "Posted on X", "done"],
      ["Edit text", "", "decide"]
    ]
  },
  D10: {
    reason: "decision",
    turns: [
      {
        agent: true,
        sub: "suggestion",
        q: "喫茶ミナトの先月分の請求書を、まだ送っていません。作って下書きにする？",
        art: [
          {
            type: "invoice",
            month: "November",
            rows: [
              ["制作費", "¥80,000"],
              ["更新作業 ×3", "¥15,000"]
            ],
            total: "¥95,000"
          }
        ]
      }
    ],
    opts: [
      ["Create draft", "Invoice drafted", "progress"],
      ["Change amount", "", "decide"]
    ]
  },
  D08: {
    reason: "review",
    turns: [
      {
        person: "kenji-o",
        initial: "K",
        color: "#6B7280",
        sub: "issue #128",
        text: "メモが1万件を超えたあたりから、検索に3秒くらいかかります。"
      },
      { agent: true, q: "原因を調べて、Issueにコメントしておく？" }
    ],
    opts: [
      ["Have Codex look and comment", "Codex is on it", "progress"],
      ["I’ll look myself", "", "decide"]
    ]
  },
  W01: {
    reason: "fyi",
    mode: "act_notify",
    turns: [
      {
        agent: true,
        sub: "report",
        p: [
          "日付の表示、タグの並び順、ゴミ箱を空にする、の3件です。どれも先週の変更のあとから失敗していました。",
          "日付の表示：タイムゾーンを考えずに日付を作っていたので、夜11時より後に作ったメモが、次の日の日付になっていました。端末のタイムゾーンで日付を作るように直しました。",
          "タグの並び順：並べ替えで大文字と小文字を区別していて、「Apple」が「banana」より前に来ていました。区別しないで並べるようにしました。",
          "ゴミ箱を空にする：消し終わるのを待たずに次へ進んでいたので、テストのほうが先に終わっていました。消し終わるまで待つようにしました。",
          "3件とも今回の作業とは関係のない古いテストで、ほかのテストへの影響はありません。"
        ],
        art: [
          {
            type: "checks",
            rows: [
              ["日付の表示", "fixed"],
              ["タグの並び順", "fixed"],
              ["ゴミ箱を空にする", "fixed"]
            ]
          }
        ]
      }
    ],
    opts: [["Got it", "Marked done", "done"]]
  },
  W02: {
    reason: "maybe",
    turns: [
      {
        person: "hiro_dev",
        initial: "h",
        color: "#52525B",
        sub: "@hiro_dev",
        text: "毎日使ってます。共有機能ほしい！"
      },
      { agent: true, p: ["要望として残しておけます。"] }
    ],
    opts: [
      ["Save as a request", "Saved as a request", "done"],
      ["Reply", "", "decide"]
    ]
  },
  W03: {
    reason: "fyi",
    mode: "act_notify",
    turns: [
      {
        agent: true,
        sub: "report",
        p: ["先週の投稿、反応がいつもの2倍でした。"],
        art: [
          {
            type: "bars",
            title: "Reactions",
            note: "last 4 weeks",
            labels: ["11/23", "11/30", "12/7", "12/14"],
            values: [34, 40, 31, 78],
            base: 35
          }
        ]
      }
    ],
    opts: [["Got it", "Marked done", "done"]]
  }
};
