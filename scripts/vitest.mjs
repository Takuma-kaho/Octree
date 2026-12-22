import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import process from "node:process";

// テストは、アプリの中と同じ Node と SQLite（Electron に入っているもの）で動かす。
// 手元の Node では通り、アプリでは壊れる、というずれを見逃さないため
const require = createRequire(import.meta.url);
const vitest = require.resolve("vitest/package.json").replace("package.json", "vitest.mjs");
const { status } = spawnSync(String(require("electron")), [vitest, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
});
process.exit(status ?? 1);
