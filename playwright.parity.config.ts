import { defineConfig } from "@playwright/test";

// 試作品との見比べと、幅・言語・ボタンの見回りをまとめて動かす設定
export default defineConfig({
  testDir: "tests/parity",
  workers: 1,
  timeout: 180_000,
  forbidOnly: !!process.env["CI"],
  reporter: process.env["CI"] ? [["github"], ["html", { open: "never" }]] : "list"
});
