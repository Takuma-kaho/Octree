import { delimiter } from "node:path";
import { expect, it } from "vitest";
import { searchPath } from "../../app/main/engines/process";

it("Dock から開いたときの短い PATH に、道具の置き場所を足す", async () => {
  const dirs = (await searchPath({ PATH: "/usr/bin:/bin", SHELL: "/bin/sh" })).split(delimiter);
  expect(dirs.slice(0, 2)).toEqual(["/usr/bin", "/bin"]);
  expect(dirs).toEqual(expect.arrayContaining(["/opt/homebrew/bin", "/usr/local/bin"]));
  expect(new Set(dirs).size).toBe(dirs.length);
});
