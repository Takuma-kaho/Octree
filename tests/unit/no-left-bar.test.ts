import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../app/renderer/styles");

// 目立たせるときは背景の色だけにする。左の太い線は使わない（1px の区切りの線はよい）
it("左の太い線で目立たせない", () => {
  const files = readdirSync(ROOT).filter((f) => f.endsWith(".css"));
  expect(files.length).toBeGreaterThan(5);
  const found = files.flatMap((f) =>
    readFileSync(join(ROOT, f), "utf8")
      .split("\n")
      .flatMap((line, i) =>
        /border-(?:left|inline-start)(?:-width)?: *[2-9]px|inset [2-9](?:\.\d+)?px 0 0[ ;,]/.test(line)
          ? [`${f}:${i + 1}`]
          : []
      )
  );
  expect(found).toEqual([]);
});
