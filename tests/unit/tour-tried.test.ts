import { describe, expect, it } from "vitest";
import { STRINGS } from "../../app/renderer/locales/strings";
import { triedLines } from "../../app/renderer/screens/tour-tried";

const ALL = new Set(["open", "decide", "stop", "why", "send", "talk", "pri", "ask"]);

describe("練習の「試したこと」", () => {
  it("決めるページは、選んだほうに合わせて言い方を変える", () => {
    expect(triedLines(new Set(["decide"]), 0)).toEqual(["Approved a merge"]);
    expect(triedLines(new Set(["decide"]), 1)).toEqual(["Asked for tests first"]);
  });

  it("終えたものだけを、ページの順に出す", () => {
    expect(triedLines(new Set(["ask", "stop"]), 0)).toEqual([
      "Stopped and resumed work",
      "Asked before deciding"
    ]);
    expect(triedLines(new Set(), 1)).toEqual([]);
  });

  it("どの文も、訳の表に行がある", () => {
    const table = new Set(STRINGS.map((row) => row[0]));
    const lines = [...triedLines(ALL, 0), ...triedLines(ALL, 1)];
    expect(lines.filter((line) => !table.has(line))).toEqual([]);
  });
});
