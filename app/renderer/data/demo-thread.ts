// スレッドのデモ（S03）。docs/02_design/01_external/13_demo_data.md の 5・6章

import type { ProviderKey } from "../shell/agent-ui";
import type { PriKey, SourceKey } from "./demo";

// 作業の記録の1つ：本文、小さい灰色の一行、実行したコマンド
export type WorkEntry =
  [kind: "p" | "s", text: string] | [kind: "cmd", text: string, result: string, output: string[]];

// 箱の下に出すプロンプトの例。プロジェクトを選ぶと、そのプロジェクトの例に変わる（Auto のときは1つずつ）
export const SUGGESTIONS: Record<string, string[]> = {
  memo: ["メモの検索を速くして", "書きかけのメモを自動で保存して", "メモにタグを付けられるようにして"],
  cafe: [
    "トップの写真を冬のメニューに替えて",
    "年末年始の営業日をお知らせに書いて",
    "予約フォームの入力を減らして"
  ],
  post: ["今週の更新をXの投稿にまとめて", "来月のニュースレターの案を3つ出して", "反応がよかった投稿を調べて"]
};

// Agent decides のとき、書いた文から優先度を決める（デモなので言葉で見るだけ）
export function guessPriority(text: string): PriKey {
  if (/至急|急ぎ|今すぐ|止ま|壊れ|落ち|動かない|エラー/.test(text)) return "urgent";
  if (/今日|早め|リリース|締め切り|お客|返事|直して/.test(text)) return "high";
  if (/いつか|余裕|ついで|調べて|案を/.test(text)) return "low";
  return "mid";
}

// Auto のとき、書いた文からプロジェクトを決める（デモなので言葉で見るだけ）
export function guessProject(text: string): string {
  if (/メニュー|予約|お店|営業|写真|喫茶/.test(text)) return "cafe";
  if (/投稿|ニュースレター|発信|X/.test(text)) return "post";
  return "memo";
}

// 送ったあとに流れる作業の記録（p は本文、s は小さい灰色の一行）
export const WORK_LOG: WorkEntry[] = [
  ["p", "頼まれたことを読んで、関係するところを探しています。"],
  ["s", "Read 6 files"],
  ["p", "直すところが分かりました。まず小さく変えて、動きを確かめます。"],
  ["s", "Changed 2 files"],
  // 実行したコマンド：押すと、出力を読める（読むだけ。打つのは「Claude Code で開く」から本物のターミナルで）
  [
    "cmd",
    "npm test",
    "20 passed",
    [
      "> memo-app@0.4.0 test",
      "> vitest run",
      "",
      " ✓ src/search.test.ts (8)",
      " ✓ src/sync.test.ts (12)",
      "",
      " Test Files  2 passed (2)",
      "      Tests  20 passed (20)",
      "   Duration  1.84s"
    ]
  ],
  ["p", "変えたところを確かめています。終わったら、まとめて知らせます。"]
];

// In progress・Done の行を開いたときの中身（Inbox の P01〜P04・C01〜C05）
// you：頼んだこと / head：エンジンの名前 / p・s・cmd：作業の記録（WORK_LOG と同じ） / from：相手からのメッセージ
// sent：あなたが送った返事 / done：終わったときの一行 / wait：順番待ちの理由。min は何分前か
export type HistoryEntry =
  | { k: "you"; text: string; min?: number; auto?: boolean }
  | { k: "head"; p: ProviderKey; min?: number }
  | { k: "p"; text: string }
  | { k: "s"; text: string }
  | { k: "cmd"; text: string; res: string; out: string[]; bad?: boolean }
  | { k: "from"; who: string; src: SourceKey; text: string; min?: number }
  | { k: "sent"; to: string; text: string; min?: number }
  | { k: "done"; text: string; min?: number }
  | { k: "wait"; text: string };
export const HISTORY: Record<string, HistoryEntry[]> = {
  P01: [
    { k: "you", text: "ダークモードで、文字が読みにくいところを直して", min: 15 },
    { k: "head", p: "claude", min: 15 },
    { k: "p", text: "暗い背景で薄くなっている文字を探して、色を直しています。" },
    { k: "s", text: "Read 14 files" },
    { k: "s", text: "Changed 3 files" },
    {
      k: "cmd",
      text: "npm run lint",
      res: "No problems",
      out: ["> memo-app@0.4.0 lint", "> eslint src", "", "✓ No problems found"]
    },
    { k: "p", text: "設定画面とメモの一覧が終わりました。いまは検索画面を直しています。" }
  ],
  P02: [
    { k: "you", text: "iPad の横向きのとき、一覧と中身を2列で出して", min: 50 },
    { k: "head", p: "codex", min: 50 },
    { k: "p", text: "横向きのときだけ2列にします。縦向きは今のままです。" },
    { k: "s", text: "Read 9 files" },
    { k: "p", text: "2列の幅の決め方を作っています。" }
  ],
  P03: [
    { k: "you", text: "メニューの写真を軽くして、ページを速くして", min: 2 },
    { k: "wait", text: "Starts when another Claude Code thread finishes" }
  ],
  P04: [
    { k: "you", text: "今月のニュースレターの下書きを書いて。新しい機能を3つ紹介して", min: 20 },
    { k: "head", p: "codex", min: 20 },
    { k: "p", text: "先月の号の書き方に合わせて、見出しと本文を書いています。" },
    { k: "s", text: "Read 2 files" }
  ],
  C01: [
    {
      k: "from",
      who: "佐藤 美咲",
      src: "gmail",
      text: "お見積もりありがとうございます。内容を確認しました。この内容で進めてください。",
      min: 1500
    },
    {
      k: "sent",
      to: "佐藤 美咲",
      text: "ありがとうございます。では来週の月曜から作業に入ります。",
      min: 1440
    },
    { k: "done", text: "Replied", min: 1440 }
  ],
  C02: [
    { k: "you", text: "アプリのアイコンを、今の色に合わせて作り直して", min: 1560 },
    { k: "head", p: "claude", min: 1560 },
    { k: "p", text: "3つ案を作って、2つ目の案で進めました。" },
    { k: "s", text: "Changed 4 files" },
    {
      k: "cmd",
      text: "npm test",
      res: "20 passed",
      out: [
        "> memo-app@0.4.0 test",
        "> vitest run",
        "",
        " Test Files  2 passed (2)",
        "      Tests  20 passed (20)"
      ]
    },
    { k: "done", text: "Merged", min: 1440 }
  ],
  C03: [
    { k: "you", text: "X の固定ポストを、新しいお知らせに変えて", min: 2950 },
    { k: "head", p: "codex", min: 2950 },
    { k: "p", text: "文を作って、あなたの OK のあとに投稿しました。" },
    { k: "done", text: "Posted", min: 2880 }
  ],
  C04: [
    { k: "from", who: "田中 健", src: "slack", text: "先週の資料ありがとう！ 助かりました。", min: 2900 },
    { k: "done", text: "Marked done", min: 2880 }
  ],
  C05: [
    { k: "you", text: "依存パッケージを最新にして、テストが通ったらまとめる", min: 200, auto: true },
    { k: "head", p: "codex", min: 200 },
    { k: "s", text: "Updated 12 packages" },
    {
      k: "cmd",
      text: "npm test",
      res: "20 passed",
      out: [
        "> memo-app@0.4.0 test",
        "> vitest run",
        "",
        " Test Files  2 passed (2)",
        "      Tests  20 passed (20)"
      ]
    },
    { k: "done", text: "Ran in background", min: 180 }
  ]
};

// 考え中に入れ替わる一言
export const THINK_STATES: string[] = [
  "Reading your request",
  "Looking through files",
  "Making changes",
  "Checking it works"
];

// スレッドで返事を送ったときの答え
export const REPLY_ANSWER = "わかりました。いまの作業に入れて進めます。";

// マイクで聞き取った文（デモ）
export const HEARD = {
  hero: "終わったら、前とあとの違いも見せて",
  reply: "あと、急ぎじゃないので丁寧めにお願い"
};
