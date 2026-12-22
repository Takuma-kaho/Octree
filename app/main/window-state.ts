import { screen, type BrowserWindow, type Rectangle } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { dataPath } from "./paths";

const FALLBACK = { width: 1280, height: 800 };
export const MIN_SIZE = { minWidth: 700, minHeight: 480 };

const isRect = (v: unknown): v is Rectangle =>
  typeof v === "object" &&
  v !== null &&
  ["x", "y", "width", "height"].every((k) => Number.isFinite((v as Record<string, unknown>)[k]));

// 前に閉じたときの場所と大きさ。外したディスプレイの上だったら、真ん中に開く
export function loadBounds(): Partial<Rectangle> & typeof FALLBACK {
  try {
    const saved: unknown = JSON.parse(readFileSync(dataPath("window.json"), "utf8"));
    if (!isRect(saved)) return FALLBACK;
    const area = screen.getDisplayMatching(saved).workArea;
    const visible =
      saved.x < area.x + area.width &&
      saved.x + saved.width > area.x &&
      saved.y >= area.y &&
      saved.y < area.y + area.height;
    return visible ? saved : { width: saved.width, height: saved.height };
  } catch {
    return FALLBACK;
  }
}

export function keepBounds(win: BrowserWindow): void {
  win.on("close", () => {
    try {
      writeFileSync(dataPath("window.json"), JSON.stringify(win.getNormalBounds()));
    } catch {
      // 覚えられなくても、閉じるのは止めない
    }
  });
}
