import { defineConfig } from "vitest/config";
import base from "./vitest.config";

// 本物のエンジンを動かす試験。ふだんのテストには入れない（tests/live の説明）
export default defineConfig({
  ...base,
  test: { include: ["tests/live/**/*.live.ts"], disableConsoleIntercept: true }
});
