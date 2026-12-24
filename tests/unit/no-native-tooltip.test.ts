import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../app/renderer");

// title を付けると、OS の四角い吹き出しが出る。名前は aria-label、切れる文は data-full、丸いボタンは data-tip を使う
it("画面の部品に title を付けない", () => {
  const files = readdirSync(ROOT, { recursive: true, encoding: "utf8" }).filter((f) =>
    /\.(ts|html)$/.test(f)
  );
  expect(files.length).toBeGreaterThan(20);
  const found = files.flatMap((f) =>
    readFileSync(join(ROOT, f), "utf8")
      .split("\n")
      .flatMap((line, i) =>
        /[\s"'`]title="|setAttribute\("title"/.test(line) || /\.title = (?!=)/.test(line)
          ? [`${f}:${i + 1}`]
          : []
      )
  );
  expect(found).toEqual([]);
});
