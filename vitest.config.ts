import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: { alias: { "@shared": resolve("app/shared") } },
  test: { include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"] }
});
