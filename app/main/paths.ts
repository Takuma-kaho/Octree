import { moveSample } from "./platform/sample";
import { app } from "electron";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

// データのフォルダ（ファイル仕様書 FL3）。本人だけが読めるように作る（セキュリティ設計書 R4）
// 開発とテストでは OCTREE_DATA_DIR で別の場所にできる。配った版では効かせない
export function useDataDir(mode: "demo" | "live"): void {
  // 配る前の確認（scripts/first-open.mjs）では、渡された空のホームの外を開かない
  const only = app.commandLine.getSwitchValue("first-open-check");
  if (only && !app.getPath("appData").startsWith(only + "/")) process.exit(1);
  const override = app.isPackaged ? undefined : process.env["OCTREE_DATA_DIR"];
  const dir = override ?? join(app.getPath("appData"), mode === "demo" ? "Octree Sample" : "Octree");
  if (override === undefined && mode === "live") moveSample(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  app.setPath("userData", dir);
}

export const dataPath = (...parts: string[]): string => join(app.getPath("userData"), ...parts);
