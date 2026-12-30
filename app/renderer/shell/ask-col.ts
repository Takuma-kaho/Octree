// 相談のパネルの幅。案件（S02）とスレッド（S03）で、同じ幅を使う
import { readWidth, writeWidth } from "./sash";

export const ASK_COL = { DEFAULT: 340, MIN: 300, MAX: 600 };
// 横に並べるとき、本文に残したい幅。入らなければ、本文の上に重ねる
export const DOC_BESIDE_ASK = 340;
const KEY = "octree.item-ask-width.v1";
export const readAskWidth = (): number => readWidth(KEY, ASK_COL);
export const writeAskWidth = (w: number): void => writeWidth(KEY, w);
