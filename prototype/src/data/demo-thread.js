// 新しいスレッドのデモ（S03）。文書のデモデータには、UI が決まってから足す

// 箱の下に出すプロンプトの例。プロジェクトを選ぶと、そのプロジェクトの例に変わる（Auto のときは1つずつ）
export const SUGGESTIONS = {
  memo: ["メモの検索を速くして", "書きかけのメモを自動で保存して", "メモにタグを付けられるようにして"],
  cafe: ["トップの写真を冬のメニューに替えて", "年末年始の営業日をお知らせに書いて", "予約フォームの入力を減らして"],
  post: ["今週の更新をXの投稿にまとめて", "来月のニュースレターの案を3つ出して", "反応がよかった投稿を調べて"]
};

// Agent decides のとき、書いた文から優先度を決める（デモなので言葉で見るだけ）
export function guessPriority(text) {
  if (/至急|急ぎ|今すぐ|止ま|壊れ|落ち|動かない|エラー/.test(text)) return "urgent";
  if (/今日|早め|リリース|締め切り|お客|返事|直して/.test(text)) return "high";
  if (/いつか|余裕|ついで|調べて|案を/.test(text)) return "low";
  return "mid";
}

// Auto のとき、書いた文からプロジェクトを決める（デモなので言葉で見るだけ）
export function guessProject(text) {
  if (/メニュー|予約|お店|営業|写真|喫茶/.test(text)) return "cafe";
  if (/投稿|ニュースレター|発信|X/.test(text)) return "post";
  return "memo";
}

// 送ったあとに流れる作業の記録（p は本文、s は小さい灰色の一行）
export const WORK_LOG = [
  ["p", "頼まれたことを読んで、関係するところを探しています。"],
  ["s", "Read 6 files"],
  ["p", "直すところが分かりました。まず小さく変えて、動きを確かめます。"],
  ["s", "Changed 2 files"],
  // 実行したコマンド：押すと、出力を読める（読むだけ。打つのは「Claude Code で開く」から本物のターミナルで）
  ["cmd", "npm test", "20 passed", ["> memo-app@0.4.0 test", "> vitest run", "", " ✓ src/search.test.ts (8)", " ✓ src/sync.test.ts (12)", "", " Test Files  2 passed (2)", "      Tests  20 passed (20)", "   Duration  1.84s"]],
  ["p", "変えたところを確かめています。終わったら、まとめて知らせます。"]
];

// 考え中に入れ替わる一言
export const THINK_STATES = ["Reading your request", "Looking through files", "Making changes", "Checking it works"];

// スレッドで返事を送ったときの答え
export const REPLY_ANSWER = "わかりました。いまの作業に入れて進めます。";

// マイクで聞き取った文（デモ）
export const HEARD = { hero: "終わったら、前とあとの違いも見せて", reply: "あと、急ぎじゃないので丁寧めにお願い" };
