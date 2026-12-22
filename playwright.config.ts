import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  // 窓を1つずつ動かす（同時に開くと、前に出ている窓が入れ替わってキーが届かない）
  workers: 1,
  timeout: 30_000,
  forbidOnly: !!process.env["CI"],
  reporter: process.env["CI"] ? [["github"], ["html", { open: "never" }]] : "list"
});
