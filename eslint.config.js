import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

export default tseslint.config(
  // 試作品から写したままの .js は、TypeScript に直したときから見る
  { ignores: ["out", "dist", "prototype", "test-results", "playwright-report", "app/renderer/**/*.js"] },
  js.configs.recommended,
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.node.json", "./tsconfig.web.json", "./tsconfig.test.json"],
        tsconfigRootDir: import.meta.dirname
      }
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error"
    }
  },
  {
    // 画面から、外への通信と Node の機能を直接呼ばない（コーディング規約 2-1）
    files: ["app/renderer/**/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        "fetch",
        "XMLHttpRequest",
        "WebSocket",
        "EventSource",
        "process",
        "require"
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["node:*", "electron", "**/main/*"], message: "画面は window.octree だけを使う" }
          ]
        }
      ]
    }
  },
  prettier
);
