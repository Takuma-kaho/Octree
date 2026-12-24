import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

// テストは、アプリの中と同じ Node と SQLite（Electron に入っているもの）で動かす。
// 手元の Node では通り、アプリでは壊れる、というずれを見逃さないため
const require = createRequire(import.meta.url);
const vitest = require.resolve("vitest/package.json").replace("package.json", "vitest.mjs");
// 使い捨てのフォルダは1か所に集め、終わったらまとめて消す（残すと、すぐに何GBもたまる）
const temp = mkdtempSync(join(tmpdir(), "octree-test-"));
const { status } = spawnSync(String(require("electron")), [vitest, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", TMPDIR: temp, TEMP: temp, TMP: temp }
});
rmSync(temp, { recursive: true, force: true });
process.exit(status ?? 1);
