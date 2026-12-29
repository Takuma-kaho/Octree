import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// octree.app のページ。背景の絵は、アプリの景色（app/renderer/shell/scenes）をそのまま使う
const page = (name: string): string => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  build: {
    outDir: fileURLToPath(new URL("./dist", import.meta.url)),
    emptyOutDir: true,
    rollupOptions: { input: [page("index.html"), page("privacy.html")] }
  }
});
