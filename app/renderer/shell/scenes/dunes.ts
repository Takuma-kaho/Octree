// 低い西日が左から差す砂丘
import { clamp, dither, mix, profile, ramp, type Scene } from "./paint";

const rock = ramp(23, 4),
  sand = ramp(27, 12);
const peaks = [
  -1, 0.44, -0.54, 0.49, -0.42, 0.43, -0.396, 0.425, -0.38, 0.395, -0.32, 0.39, -0.31, 0.423, -0.22, 0.48,
  -0.08, 0.45, 0.12, 0.5, 0.23, 0.43, 0.25, 0.4, 0.29, 0.397, 0.3, 0.37, 0.345, 0.372, 0.36, 0.41, 0.44, 0.47,
  0.63, 0.41, 1, 0.5
];
// 頂の位置、高低差、幅、手前へ延びる稜線の曲がり
const hills = [
  [-0.64, 0.49, 0.09, 0.21, 0.05],
  [-0.15, 0.487, 0.079, 0.19, -0.07],
  [0.44, 0.485, 0.09, 0.22, 0.08],
  [0.09, 0.523, 0.13, 0.31, -0.1],
  [-0.355, 0.497, 0.17, 0.32, 0.14],
  [0.286, 0.482, 0.235, 0.59, -0.43],
  [-0.397, 0.57, 0.277, 0.57, 0.35],
  [0.67, 0.63, 0.24, 0.51, -0.18],
  [0.245, 0.714, 0.34, 0.72, -0.68]
] as const;
const bell = (value: number) => Math.exp(-value * value);

export const dunes: Scene = {
  day: "78a9c5 79aac5 79aac6 78a9c5 78a9c5 a4cbd7 a4ccd7 a5ccd8 a4cbd7 a4cbd7 d4e1de d5e1de d5e2df d4e1de d4e1de f7dac6 f7dbc6 f8dbc7 f7dac6 f7dac6 e8e3da fff0d7 ffc48d 8b8190 a89aa1 c4afb0 e4c5b7 463d51 615067 836275 a27271 bd896f d09972 e2af80 ebbf8b f2ce9b f7dcad fce7bc fff0cf e88a44",
  night:
    "0c172d 1e3051 455b7c 899bb4 e6e5dc 152946 2c4566 596f8d 9faac1 fff1de 294561 405777 6e799a acb3c4 fff0de 616881 7b788e 9d8b9a c1b5bc fcf0db 324867 485875 a37f84 1e2b46 2e425d 415372 646882 081524 0d2034 142b42 1d3852 294460 35516e 42607d 53718c 65819a 8195ad a1aec1 bfc6cd 9aaac0",
  paint({ W, H, rand, noise, fbm }) {
    const base = new Float32Array(W * H),
      grain = dither(W, H),
      cloud = new Float32Array(W * H),
      scale = Math.min(W, H * 1.25);
    const stars: number[] = [],
      dust: number[] = [];
    for (let x = 0; x < W; x++) {
      const across = (x - W / 2) / scale,
        summit = profile(across, peaks) + 0.019 + 0.028 * fbm(across * 19, 3) + 0.009 * noise(x * 0.7, 2);
      const tops = hills.map(([center, height, rise, width]) => {
        const span = (across - center) / width;
        return (
          height +
          rise * (1 - Math.exp(-(Math.abs(span) ** (span < 0 ? 1.35 : 0.97)) * (span < 0 ? 1.54 : 1.72))) +
          0.003 * noise(across * 13, height * 90)
        );
      });
      for (let y = 0; y < H; y++) {
        const i = y * W + x,
          down = y / H;
        if (down < 0.49) {
          const shear = down + 0.1 * across + 0.044 * Math.sin(5 * across);
          cloud[i] =
            clamp((fbm(across * 4 + 8, shear * 22) + 0.18 * noise(across * 16, down * 91) - 0.145) * 3) *
            clamp((0.45 - down) * 10);
        }
        if (down < summit) {
          const haze = clamp(
            down * 6.2 + 0.32 * bell((across + 0.29) * 4) + 0.38 * fbm(across * 3, down * 7),
            0,
            3
          );
          if (down > 0.28 && bell((across + 0.33) * 6) * bell((down - 0.42) * 12) * 0.69 > grain[i]!) {
            base[i] = 22;
            continue;
          }
          // 高さごとに5色。昼は同じ空色に寄せ、夜は星の明るさを描き分ける
          const row = Math.floor(haze + grain[i]!) * 5;
          // 天の川の中央を、蛇行する暗いすじが横切る
          const offset = across - 0.36 + down * 1.42 + 0.18 * down * down;
          const wisps = fbm(across * 10, down * 12),
            lane = offset + 0.064 * wisps + 0.014 * Math.sin(39 * down);
          const glow = bell(offset * 7) * (1 + wisps) * (1 - 0.87 * bell(lane * 47));
          const star = rand() < (0.008 + 0.055 * glow) * clamp((0.43 - down) * 8);
          base[i] = row + (star ? Math.min(4, 1.2 + rand() ** 3 * 3 + glow) : clamp(glow * 1.6, 0, 2.6));
          if (star) stars.push(i);
          continue;
        }
        let level = tops.length - 1;
        while (level >= 0 && tops[level]! > down) level--;
        if (level < 0) {
          const face = fbm(across * 42 + down * 13, down * 10);
          base[i] = rock(1.02 + face * 1.28 + (down - summit) * 12 + noise(x * 0.3, y * 0.24) * 0.45);
          continue;
        }
        const [center, height, rise, width, bend] = hills[level]!;
        const depth = (down - height) / rise,
          span = (across - center) / width,
          below = (down - tops[level]!) / rise;
        const edge =
          span -
          (bend / width) *
            (below +
              (level === 8 ? 0.168 : level === 5 ? 0.094 : 0.065) *
                Math.sin(below * (level === 8 ? 7.8 : 6.5)));
        const lit = edge < 0;
        const grainy = fbm(across * 9, down * 24);
        const fold = Math.sin(span * 5 + depth * 3 + grainy * 0.4);
        let value = lit ? 9.6 - 3.7 * below + 1.15 * fold : 1.3 + 2.5 * below + 0.83 * fold;
        value += 1.3 * bell(edge * 15) + 0.43 * grainy + 0.67 * (rand() - 0.5);
        if (level >= 6) {
          // 風紋は奥で詰まり、斜面の向きに沿って波打つ
          const drift = noise(span * 7, depth * 5);
          const phase =
            177 * Math.log(1 + depth) +
            span * (lit ? 38 : -42) +
            grainy * 1.7 +
            drift * 4 +
            Math.sin(span * 8) * 6;
          value +=
            clamp(below * 3) *
            (0.5 + grainy + drift + 0.33 * noise(span * 18, depth * 7)) *
            (0.85 * Math.sin(phase) + 0.34 * Math.sin(phase * 2));
        }
        base[i] =
          Math.abs(edge) < 0.007 && level > 4 && rand() < 0.16
            ? 39
            : sand(mix(5.8, value, 0.32 + level * 0.085));
        if (below < 0.017 && Math.abs(span) < 0.32 && level >= 4) dust.push(i);
      }
    }

    for (const i of stars) {
      const brightness = base[i]! % 5;
      if (brightness < 3.78) continue;
      for (const neighbor of [i - 1, i + 1, i - W, i + W]) {
        if (
          Math.abs((neighbor % W) - (i % W)) > 1 ||
          neighbor < 0 ||
          neighbor >= base.length ||
          base[neighbor]! >= 20
        )
          continue;
        base[neighbor] = Math.floor(base[neighbor]! / 5) * 5 + Math.max(base[neighbor]! % 5, 1.68);
      }
    }
    return (t, out) => {
      out.set(base);
      const motion = Math.min(W * 0.105, 38) * Math.sin(t * 0.022);
      for (let y = 0; y < H * 0.45; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          if (base[i]! >= 22) continue;
          const source = x + motion * clamp(Math.min(x, W - 1 - x) / (W * 0.18)),
            shift = Math.floor(source),
            start = y * W,
            fade = mix(cloud[start + shift]!, cloud[start + Math.min(shift + 1, W - 1)]!, source - shift);
          if (fade > grain[i]!) out[i] = 20 + fade;
        }
      for (const i of stars)
        if (out[i]! < 20)
          out[i] = Math.min(Math.floor(base[i]! / 5) * 5 + 4, base[i]! + 0.12 * Math.sin(t * 1.3 + i));
      for (const i of dust) {
        const age = (t * 0.22 + grain[i]!) % 1;
        const pos = i + Math.floor(age * 13) - W * Math.round(Math.sin(age * Math.PI) * 5 * grain[i]!);
        if (pos >= 0 && pos < out.length && pos % W >= i % W && out[pos]! >= 23 && out[pos]! < 37)
          out[pos] =
            out[pos]! < 27
              ? rock(out[pos]! - 23 + Math.sin(age * Math.PI) * 0.81)
              : sand(out[pos]! - 27 + Math.sin(age * Math.PI) * 1.36);
      }
    };
  }
};
