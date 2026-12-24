// 景色を描く道具。景色（scenes/ の1つずつ）は、1ドットごとに「色の番号」を決めるだけ。色とドットの混ぜ方は scenery.ts が受け持つ

// tone：1ドットごとの色の番号。小数は、となりの番号とドットで混ざる
export type Draw = (t: number, tone: Float32Array) => void;
export interface Paint {
  W: number;
  H: number;
  // 0〜1。景色ごとに、いつも同じ並び
  rand: () => number;
  // なめらかなむら。だいたい -0.5〜0.5
  noise: (x: number, y: number) => number;
  // 大小のむらを重ねたもの。だいたい -1〜1
  fbm: (x: number, y: number) => number;
}
export interface Scene {
  // 明るい画面と暗い画面の色。同じ数を、空白で区切った16進で並べる
  day: string;
  night: string;
  // 大きさが決まったときに1回だけ、動かないところを作っておく。返した関数で、毎回の1枚を描く
  paint: (p: Paint) => Draw;
}

export const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
export const clamp = (v: number, low = 0, high = 1): number => (v < low ? low : v > high ? high : v);
// 色の番号のひと続き。v：0 が最初の色、count - 1 が最後の色。はみ出した分は、端の色にそろえる
export const ramp =
  (start: number, count: number) =>
  (v: number): number =>
    start + clamp(v, 0, count - 1);
// 折れ線の高さ。p：x と y を交互に、x の小さい順
export function profile(x: number, p: readonly number[]): number {
  let i = 2;
  while (i < p.length - 2 && (p[i] ?? 0) < x) i += 2;
  const [x0 = 0, y0 = 0, x1 = 1, y1 = 0] = p.slice(i - 2, i + 2);
  return mix(y0, y1, clamp((x - x0) / (x1 - x0)));
}

export function random(seed: number): () => number {
  let n = seed;
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const GRID = (() => {
  const rand = random(343);
  return Float32Array.from({ length: 65536 }, rand);
})();
const ease = (k: number): number => k * k * (3 - 2 * k);
export function noise(x: number, y: number): number {
  const i = Math.floor(x),
    j = Math.floor(y),
    u = ease(x - i),
    v = ease(y - j),
    at = (a: number, b: number): number => GRID[(i + a + (j + b) * 257) & 65535]!;
  return mix(mix(at(0, 0), at(1, 0), u), mix(at(0, 1), at(1, 1), u), v) - 0.5;
}
export const fbm = (x: number, y: number): number =>
  noise(x, y) +
  0.51 * noise(2.1 * x, 2.1 * y) +
  0.26 * noise(4.3 * x, 4.3 * y) +
  0.14 * noise(8.7 * x, 8.7 * y) +
  0.07 * noise(18 * x, 18 * y);

const BAYER = Array.from({ length: 64 }, (_, i) => {
  let x = i % 8,
    y = i >> 3,
    v = 0;
  for (let n = 0; n < 3; n++, x >>= 1, y >>= 1) v = v * 4 + 2 * ((x ^ y) & 1) + (y & 1);
  return (v + 0.5) / 64;
});
// ドットの混ぜ方。規則正しい並びに少しだけばらつきを足し、模様に見えないようにする
export function dither(W: number, H: number): Float32Array {
  const rand = random(38);
  return Float32Array.from(
    { length: W * H },
    (_, i) => 0.72 * BAYER[((i % W) % 8) | ((Math.floor(i / W) % 8) << 3)]! + 0.28 * rand()
  );
}
