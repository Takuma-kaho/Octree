// テストだけで使う時計。はじめに読んだときの時刻を決め、そこからは実際と同じ速さで進める（待つ処理はそのまま動く）。
// 配ったアプリでは、環境変数で時刻をずらせないようにする
export function startClock(start: string | undefined, packaged: boolean): () => number {
  const from = Number(start);
  if (packaged || !start || !Number.isSafeInteger(from) || from < 0) return Date.now;
  let opened: number | null = null;
  return () => from + Date.now() - (opened ??= Date.now());
}
