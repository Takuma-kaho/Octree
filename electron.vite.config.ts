import { defineConfig } from "electron-vite";
import { resolve } from "node:path";

const shared = { alias: { "@shared": resolve("app/shared") } };

export default defineConfig({
  main: {
    resolve: shared,
    build: {
      outDir: "out/main",
      rollupOptions: { external: [/^@agentclientprotocol\//], input: resolve("app/main/index.ts") }
    }
  },
  preload: {
    resolve: shared,
    build: {
      outDir: "out/preload",
      // sandbox: true の窓では、入口は1つの CommonJS のファイルでないと読めない
      rollupOptions: {
        input: resolve("app/preload/index.ts"),
        output: { format: "cjs", entryFileNames: "index.cjs" }
      }
    }
  },
  renderer: {
    root: "app/renderer",
    resolve: shared,
    build: { outDir: "out/renderer", rollupOptions: { input: resolve("app/renderer/index.html") } }
  }
});
