// 本文と、右に開く成果物の幅。案件（S02）とスレッド（S03）で、同じ幅を使う
import { readWidth, writeWidth } from "./sash";

export const DOC_COL = { DEFAULT: 380, MIN: 320, MAX: 680 };
export const PANE_MIN = 400;
// 最小幅からさらにこれだけ引くと、その列を閉じる（左サイドバーと同じ）
export const CLOSE_DRAG = 110;
export const COL_STEP = 10;
export const SASH_W = 8;
const KEY = "octree.item-doc-width.v1";
export const readDocWidth = (): number => readWidth(KEY, DOC_COL);
export const writeDocWidth = (w: number): void => writeWidth(KEY, w);
