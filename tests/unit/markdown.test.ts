import { expect, it } from "vitest";
import { markdown, rich } from "../../app/renderer/shell/markdown";

it("タグと危険なリンクを文字として表示する", () => {
  const html = markdown(
    '# <svg onload="x">\n- **太字**\n- `<img>`\n\n[危険](javascript:alert) [外](https://example.org/a?b=1&c=2)\n\n|a|b|\n|---|---|\n|1|2|\n```html\n</pre>\n```'
  );
  expect(html).not.toMatch(/<svg|<img|href="javascript/);
  expect(html).toContain("<b>太字</b>");
  expect(html).toContain("<code>&lt;img&gt;</code>");
  expect(html).toContain('href="https://example.org/a?b=1&amp;c=2"');
  expect(markdown("[a.md](<docs/a.md>)")).toBe('<p><code data-file="docs/a.md">a.md</code></p>');
  // 行の番号は、アドレスの種類ではない
  expect(markdown("[queue.ts](queue.ts:21)")).toBe('<p><code data-file="queue.ts:21">queue.ts</code></p>');
  for (const url of ["javascript:alert", "tel:0312345678", "mailto:a@example.test"])
    expect(markdown(`[x](${url})`)).toBe(`<p>[x](${url})</p>`);
  expect(html).toContain("[危険](javascript:alert)");
  expect(html).toContain("<td>2</td>");
  expect(html).toContain("<pre>&lt;/pre&gt;</pre>");
});

it("区切り線を箇条書きや表の罫線と区別する", () => {
  for (const line of ["---", "***", "___", " - -  - - ", "* * *", "_  _ _"]) {
    expect(rich(line)).toBe(true);
    expect(markdown(line)).toBe("<hr>");
  }
  expect(markdown("- *one*\n- - -\n* two\n* * *")).toBe(
    "<ul><li><i>one</i></li></ul><hr><ul><li>two</li></ul><hr>"
  );
  expect(markdown("|_a_|b|\n|---|:---:|\n|*c*|d|")).toBe(
    "<table><thead><tr><th><i>a</i></th><th>b</th></tr></thead><tbody><tr><td><i>c</i></td><td>d</td></tr></tbody></table>"
  );
});

it("日本語の文中と引用内でも強調を読み、連続した引用をまとめる", () => {
  for (const line of ["*word*", "_word_", "これは*大事*です", "**bold**", "***both***", "> quote"])
    expect(rich(line)).toBe(true);
  expect(markdown("これは*大事*です\n> **太字**\n> _斜体_\n>\n> - ***両方***\n後")).toBe(
    "<p>これは<i>大事</i>です</p><blockquote><p><b>太字</b><br><i>斜体</i></p><ul><li><b><i>両方</i></b></li></ul></blockquote><p>後</p>"
  );
});

it("計算式、ファイル名、閉じない記号、コードの記号は残す", () => {
  for (const line of [
    "2*3*4",
    "a * b * c",
    "snake_case_name",
    "*.ts",
    "*.ts *.js",
    "src/**/*.ts",
    "*test*.ts",
    "Match *app*/*test*",
    "Check *test*.ts and a*",
    "企画書_v2_最終.pdf",
    "ユーザー_一覧_画面",
    "café_a_école",
    "one * two",
    "a > b",
    "*open",
    "_open",
    "**open",
    "open*",
    "--"
  ]) {
    expect(rich(line), line).toBe(false);
    expect(markdown(line)).toBe(`<p>${line.replace(">", "&gt;")}</p>`);
  }
  expect(markdown("`*a* _b_ **c**`\n```\n> *a*\n---\n```")).toBe(
    "<p><code>*a* _b_ **c**</code></p><pre>&gt; *a*\n---</pre>"
  );
  expect(markdown("> ```\n> > *code*\n> ```")).toBe("<blockquote><pre>&gt; *code*</pre></blockquote>");
});

it("表のますの <br> だけを改行にする。ほかのタグと、表の外の <br> は文字のまま", () => {
  const html = markdown(
    "|時期<br>（年）|b|\n|---|---|\n|**創業期**<BR />（2014年）|`a<br>b` <b>x</b><br onclick=x>|\n\n表の外<br>の文"
  );
  expect(html).toContain("<th>時期<br>（年）</th>");
  expect(html).toContain("<td><b>創業期</b><br>（2014年）</td>");
  expect(html).toContain("<td><code>a&lt;br&gt;b</code> &lt;b&gt;x&lt;/b&gt;&lt;br onclick=x&gt;</td>");
  expect(html).toContain("<p>表の外&lt;br&gt;の文</p>");
});

it("引用、強調、閉じない記号の中のタグと属性を文字として残す", () => {
  const tag = '<img src="x" onerror="x">';
  const escaped = "&lt;img src=&quot;x&quot; onerror=&quot;x&quot;&gt;";
  expect(markdown(`> ${tag}\n> *${tag}* _${tag}_ ***${tag}***\n> **a _${tag}_ b**\n> *${tag}`)).toBe(
    `<blockquote><p>${escaped}<br><i>${escaped}</i> <i>${escaped}</i> <b><i>${escaped}</i></b><br><b>a <i>${escaped}</i> b</b><br>*${escaped}</p></blockquote>`
  );
  expect(markdown(`--- ${tag}\n*\`_${tag}_\` [x](javascript:alert)*`)).toBe(
    `<p>--- ${escaped}<br><i><code>_${escaped}_</code> [x](javascript:alert)</i></p>`
  );
});

it("極端に深い引用や大量の閉じない強調でも処理が長引かない", () => {
  const quote = ">".repeat(10_000) + " end";
  const plain = "*open _open ".repeat(30_000);
  const start = performance.now();
  expect(markdown(quote)).toContain("<blockquote><p>end</p></blockquote>");
  expect(rich(plain)).toBe(false);
  expect(markdown(plain)).toBe(`<p>${plain}</p>`);
  expect(performance.now() - start).toBeLessThan(1000);
});
