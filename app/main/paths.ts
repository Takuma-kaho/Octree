import { app } from "electron";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

// データのフォルダ（ファイル仕様書 FL3）。本人だけが読めるように作る（セキュリティ設計書 R4）
// 開発とテストでは OCTREE_DATA_DIR で別の場所にできる。配った版では効かせない
export function useDataDir(mode = process.env["OCTREE_MODE"]): void {
  const override = app.isPackaged ? undefined : process.env["OCTREE_DATA_DIR"];
  const dir = override ?? join(app.getPath("appData"), mode === "demo" ? "Octree Sample" : "Octree");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  app.setPath("userData", dir);
}

export const dataPath = (...parts: string[]): string => join(app.getPath("userData"), ...parts);
