import { expect, it } from "vitest";
import { markdown } from "../../app/renderer/shell/markdown";

it("タグと危険なリンクを文字として表示する", () => {
  const html = markdown(
    '# <svg onload="x">\n- **太字**\n- `<img>`\n\n[危険](javascript:alert) [外](https://example.org/a?b=1&c=2)\n\n|a|b|\n|---|---|\n|1|2|\n```html\n</pre>\n```'
  );
  expect(html).not.toMatch(/<svg|<img|href="javascript/);
  expect(html).toContain("<b>太字</b>");
  expect(html).toContain("<code>&lt;img&gt;</code>");
  expect(html).toContain('href="https://example.org/a?b=1&amp;c=2"');
  expect(markdown("[a.md](<docs/a.md>)")).toBe("<p><code>a.md</code></p>");
  expect(html).toContain("[危険](javascript:alert)");
  expect(html).toContain("<td>2</td>");
  expect(html).toContain("<pre>&lt;/pre&gt;</pre>");
});
