import { expect, it } from "vitest";
import { DOING } from "../../app/renderer/data/labels";
import { STRINGS } from "../../app/renderer/locales/strings";
import { hasLine, lineAt, lineKey } from "../../app/renderer/screens/diff-lines";

const at = { artifact_id: "art_1", path: "src/a:b.ts", side: "old", line: 12 } as const;
it("差分の行の鍵は、パスにコロンがあっても元に戻る", () => {
  expect(lineAt(lineKey(at))).toEqual(at);
});
it("消した行は前のファイル、ほかは新しいファイルの番号で、出ている行だけを当てる", () => {
  const sign = (s: " " | "+" | "-") => ({ sign: s, text: "" });
  const file = {
    path: at.path,
    added: 1,
    removed: 1,
    hunks: [
      { old_start: 11, new_start: 21, context: "", lines: [sign(" "), sign("-"), sign("+")] },
      { old_start: 41, new_start: 50, context: "", lines: [sign("-")] }
    ],
    more: 0
  };
  const has = (side: "old" | "new", line: number): boolean => hasLine([file], { ...at, side, line });
  expect([has("old", 12), has("new", 21), has("new", 22)]).toEqual([true, true, true]);
  expect(has("old", 41)).toBe(true);
  // 変わっていない行は、新しいほうの番号だけで指す
  expect([has("old", 11), has("new", 12), has("new", 23)]).toEqual([false, false, false]);
});
it("作業中の一言は、どれも訳の表に行がある", () => {
  const table = new Set(STRINGS.map((row) => row[0]));
  const lines = ["Thinking", ...Object.values(DOING).map((s) => `${s} {x}`)];
  expect(lines.filter((s) => !table.has(s))).toEqual([]);
});
