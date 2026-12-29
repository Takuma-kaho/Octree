import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

// 1回だけ聞いて覚えるので、試験ごとに読み直す
let searchPath: (typeof import("../../app/main/engines/process"))["searchPath"];
beforeEach(async () => {
  vi.resetModules();
  ({ searchPath } = await import("../../app/main/engines/process"));
});
function shell(body: string) {
  const file = join(mkdtempSync(join(tmpdir(), "shell-")), "sh");
  writeFileSync(file, "#!/bin/sh\n" + body);
  chmodSync(file, 0o700);
  return file;
}

it("Dock から開いたときの短い PATH に、道具の置き場所を足す", async () => {
  const dirs = (await searchPath({ PATH: "/usr/bin:/bin", SHELL: "/bin/sh" })).split(delimiter);
  expect(dirs.slice(0, 2)).toEqual(["/usr/bin", "/bin"]);
  expect(dirs).toEqual(expect.arrayContaining(["/opt/homebrew/bin", "/usr/local/bin"]));
  expect(new Set(dirs).size).toBe(dirs.length);
});

it("nvm のように、対話用の設定にだけ書かれた置き場所も見つける。あいさつの文が混ざってもよい", async () => {
  const SHELL = shell('[ "$1" = -ilc ] && PATH="/nvm/bin:$PATH"; echo Welcome; shift; eval "$1"; echo Bye');
  expect((await searchPath({ PATH: "/usr/bin:/bin", SHELL })).split(delimiter)).toContain("/nvm/bin");
});

it("対話用の設定が止まったら、ログイン用だけで聞き直す", async () => {
  const SHELL = shell('[ "$1" = -ilc ] && exec sleep 30; PATH="/login/bin:$PATH"; shift; eval "$1"');
  expect((await searchPath({ PATH: "/usr/bin:/bin", SHELL })).split(delimiter)).toContain("/login/bin");
}, 10_000);

it("エンジンを入れて増えた置き場所を、調べ直したときに見つける", async () => {
  const { refreshPath } = await import("../../app/main/engines/process");
  const SHELL = shell('[ -f "$0.new" ] && PATH="/new/bin:$PATH"; shift; eval "$1"');
  const dirs = async () => (await searchPath({ PATH: "/usr/bin:/bin", SHELL })).split(delimiter);
  expect(await dirs()).not.toContain("/new/bin");
  writeFileSync(SHELL + ".new", "");
  expect(await dirs()).not.toContain("/new/bin");
  vi.useFakeTimers({ now: Date.now() + 11_000, toFake: ["Date"] });
  refreshPath();
  vi.useRealTimers();
  expect(await dirs()).toContain("/new/bin");
});
