// はじめての練習の最後に出す「試したこと」（画面詳細設計 3-6）
export type TriedKey = "decide" | "stop" | "why" | "send" | "talk" | "pri" | "ask";
// 決めるページは、選んだほうに合わせて言い方を変える（並びは、選択肢と同じ）
const DECIDED = ["Approved a merge", "Asked for tests first"] as const;
const TRIED: [key: TriedKey, line: string | null][] = [
  ["decide", null],
  ["stop", "Stopped and resumed work"],
  ["why", "Hid an office notice"],
  ["send", "Sent a reply"],
  ["talk", "Replied by voice"],
  ["pri", "Moved urgent work up"],
  ["ask", "Asked before deciding"]
];

// did：終えたページ。picked：決めるページで最後に選んだ番号（0 から）
export const triedLines = (did: ReadonlySet<string>, picked: number): string[] =>
  TRIED.filter(([key]) => did.has(key)).map(([, line]) => line ?? DECIDED[picked] ?? DECIDED[0]);
