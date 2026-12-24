import { expect, it } from "vitest";
import { firstSentence } from "../../app/main/ops/sentence";

it.each([
  ["直しました。次はどうしますか？", "直しました。"],
  ["「Hello!」を足しました。確かめてください。", "「Hello!」を足しました。"],
  ["（注意！まだです）進める？はい", "（注意！まだです）進める？"],
  ["Fixed app.ts. Merge it?", "Fixed app.ts."],
  ["本当に!? はい", "本当に!?"],
  ["1行目\n2行目。", "1行目"],
  ["「閉じ忘れ。続き", "「閉じ忘れ。続き"],
  ["  ", ""]
])("%s", (text, first) => expect(firstSentence(text)).toBe(first));
