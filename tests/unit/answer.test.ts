import { describe, expect, it } from "vitest";
import { answers } from "../../app/main/demo/answers";
import { shownPart, textHtml, unitEnds } from "../../app/renderer/screens/answer";

const html = (answer: string) => ({ answer, format: "demo_html" }) as const;
const plain = (s: string): string => s.replace(/<[^>]*>/g, "");

describe("相談の答えの、見えていたところ", () => {
  it("日本語は2文字ずつ、英数字は単語ごとに数え、タグは数えない", () => {
    const t = html("<p>変更は <b>queue.ts</b> だけ</p>");
    expect(unitEnds(t).map((_, i) => plain(shownPart(t, i + 1)))).toEqual([
      "変更",
      "変更は",
      "変更は queue.ts",
      "変更は queue.ts だけ"
    ]);
    expect(shownPart(t, 3)).toBe("<p>変更は <b>queue.ts");
    expect(shownPart(t, 0)).toBe("");
    expect(shownPart(t, Infinity)).toBe(t.answer);
  });

  it("表・コード・絵は、閉じるところまでを1つとして数える", () => {
    const table = "<table><tr><td>い<table><tr><td>内</td></tr></table></td></tr></table>";
    const t = html(`<p>前</p>${table}<div class="ak-gen" data-title="絵"></div>後ろ`);
    expect(unitEnds(t)).toHaveLength(4);
    expect(shownPart(t, 2)).toBe(`<p>前</p>${table}`);
    expect(shownPart(t, 3).endsWith("</div>")).toBe(true);
  });

  it("「&gt;」の途中では切らない", () => {
    const t = html("a &gt; b");
    expect(unitEnds(t).map((n) => t.answer.slice(0, n))).toEqual(["a", "a &gt;", "a &gt; b"]);
  });

  it("見本の答えは、どこで止めても、タグの途中で切れない", () => {
    for (const { answers: list } of Object.values(answers))
      for (const [, answer] of list) {
        const t = html(answer ?? "");
        const ends = unitEnds(t);
        expect(ends).toEqual([...ends].sort((a, b) => a - b));
        for (let n = 1; n <= ends.length; n++) {
          const part = shownPart(t, n);
          expect(part.lastIndexOf("<")).toBeLessThanOrEqual(Math.max(0, part.lastIndexOf(">")));
          expect(t.answer.startsWith(part)).toBe(true);
        }
      }
  });

  it("本物のエンジンの答えは、HTML を文字として、段落に分けて出す", () => {
    expect(textHtml("一つ目 <b>\n\n二つ目")).toBe("<p>一つ目 &lt;b&gt;</p><p>二つ目</p>");
    const t = { answer: "<b>太字", format: "markdown" } as const;
    expect(shownPart(t, 3)).toBe("<b>");
  });
});
