// アプリの名前とマーク（サイドバーの上、設定の About、窓のアイコン）
// マークの元は public/octree.svg。色はそのまま（灰と橙）で、ライト・ダークのどちらでも同じ
export const APP_NAME = "Octree";
const GRAY = [
  "M0 124 124 0H144V144H0Z",
  "M156 0H312V144H156Z",
  "M0 156H144V392H0Z",
  "M404 216H552V392H404Z",
  "M0 404H144V552H120L0 432Z",
  "M156 404H392V552H156Z",
  "M404 404H552V432L432 552H404Z"
];
const ORANGE = [
  "M324 0H416V96H324Z",
  "M324 108H416V204H324Z",
  "M428 126H552V204H428Z",
  "M428 0H484V51H428Z",
  "M496 0H552V51H496Z",
  "M428 63H484V114H428Z",
  "M496 63H552V114H496Z"
];
export const appMark = (size = 22): string =>
  `<svg class="app-mark" viewBox="0 0 552 552" width="${size}" height="${size}" aria-hidden="true"><g fill="#81858B">${GRAY.map((d) => `<path d="${d}"/>`).join("")}</g><g fill="#F56A0A">${ORANGE.map((d) => `<path d="${d}"/>`).join("")}</g></svg>`;
