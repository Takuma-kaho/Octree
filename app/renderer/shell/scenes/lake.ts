// 山と湖：雪の残る岩山と、霧のかかった尾根、針葉樹の岸。手前の水面が、それを逆さに映す。光は左の低い日から
import { clamp, mix, profile, ramp, type Scene } from "./paint";

const SKY = ramp(0, 8),
  CLOUD = ramp(8, 5),
  ROCK = ramp(13, 9),
  RIDGE = ramp(22, 7),
  PINE = ramp(29, 5),
  WATER = ramp(34, 6);

// 岩山のいちばん奥の稜線（真ん中を 0 とした横の位置と、上からの高さ）
const PEAKS = [
  -1, 0.31, -0.56, 0.38, -0.46, 0.305, -0.4, 0.318, -0.28, 0.222, -0.24, 0.237, -0.193, 0.21, -0.16, 0.226,
  -0.117, 0.171, -0.086, 0.184, -0.065, 0.174, 0.006, 0.255, 0.045, 0.266, 0.085, 0.312, 0.159, 0.248, 0.19,
  0.24, 0.24, 0.194, 0.27, 0.213, 0.305, 0.21, 0.38, 0.282, 0.43, 0.266, 0.6, 0.356, 1, 0.25
];
// 岩山の手前の尾根。奥から手前へ
const RIDGES = [
  [-1, 0.29, -0.46, 0.343, -0.32, 0.362, 0.04, 0.47, 0.31, 0.335, 0.55, 0.35, 1, 0.26],
  [-1, 0.28, -0.38, 0.46, -0.11, 0.515, 0.19, 0.436, 0.52, 0.395, 1, 0.29],
  [-1, 0.3, -0.55, 0.39, -0.26, 0.49, 0.18, 0.567, 0.55, 0.519, 1, 0.386],
  [-1, 0.56, -0.4, 0.58, 0.04, 0.599, 0.29, 0.516, 0.58, 0.423, 1, 0.31]
];

export const lake: Scene = {
  day: "6599b6 80adc3 9ec3d0 bad5d8 d7e2d9 f3e6cc ffdab0 f8bc84 97aebe b4c4cc d7d9d5 f4e4d3 fff1d8 435d71 526e84 68849a 849eb0 a3b8c7 c2d1d7 dee1dc ffe6c6 fff4de 254551 345865 487080 698c98 91aeb5 b9cdd0 dce0d8 142f35 1c4141 285552 3d6960 618174 193d48 295663 447888 6995a4 9fbcc0 e4d5b9",
  night:
    "101a34 192747 253a5a 385370 556e87 8b8592 ca9387 eda36f 263650 354962 505e77 736e83 ae8690 14223b 1d304c 263e5c 34506d 486684 63809a 8296ad a7b0bf c7c7cf 0d1b2e 13253a 1c3249 294460 405974 5b7088 7b8799 071523 0c1d2b 12283a 19344a 254357 0b1829 12263c 203751 324c68 526789 918ba0",
  paint({ W, H, rand, fbm }) {
    const shore = Math.floor(0.619 * H),
      scale = Math.min(W, H * 1.12),
      layer = (): Float32Array => new Float32Array(W * H),
      land = layer(),
      bank = layer(),
      shade = layer(),
      wind = layer(),
      ripple = layer(),
      // 雲は横に流すので、2枚ぶんの幅で作る
      cloud = new Float32Array(2 * W * shore);

    for (let y = 0; y < shore; y++)
      for (let x = 0; x < W * 2; x++) {
        const u = (x / H) * 3 + 2.2,
          v = (y / H) * 7 + 1.2,
          warp = fbm(u + 10, v + 4),
          dense = fbm(u + 0.34 * warp, v + 0.55 * warp) + 0.16 * Math.sin((8 * x + 4 * y) / H) + 0.075;
        if (dense > 0.016 && y / H < 0.32)
          cloud[y * W * 2 + x] =
            1.25 + 2.75 * clamp(0.77 - 1.24 * dense + fbm(u - 0.12, v - 0.27) * 0.55 - (1.8 * y) / H);
      }
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x,
          a = x / H,
          b = y / H;
        wind[i] = fbm(a * 5, b * 28);
        ripple[i] = fbm(a * 9, b * 154);
        shade[i] = fbm(a * 3, b * 14);
      }

    // 岩山：奥から1列ずつ、高さの地形を重ねる。右から左へ影をたどり、日の当たる面と影の面を分ける
    let back = new Float32Array(W),
      front = new Float32Array(W);
    for (let z = 0; z < H * 0.32; z++) {
      const d = z / H;
      for (let x = 0; x < W; x++) {
        const a = (x - W / 2) / scale,
          u = a + d * 0.32 + 0.028 * fbm(a * 7, d * 5);
        front[x] =
          H *
          (profile(u, PEAKS) +
            d * 0.92 +
            0.043 * fbm(u * 11, d * 7) +
            0.015 * fbm(u * 37, d * 21) +
            0.009 * fbm(a * 90, d * 80));
      }
      let shadow = 1e4;
      for (let x = W - 2; x > 0; x--) {
        const top = front[x]!,
          behind = back[x]!,
          dx = (front[x + 1]! - front[x - 1]!) / 2,
          dz = top - behind,
          light = (-dx * 0.94 + 0.32 + 0.23 * dz) / Math.hypot(dx, dz, 1);
        shadow = Math.min(shadow + 0.56, top);
        const sun = clamp(light * 1.9) * clamp(1 - (top - shadow) * 0.6),
          r = rand(),
          snow = clamp(
            (0.328 - top / H) * 9 + 0.26 * dz - 0.32 * Math.abs(dx) + 0.38 * fbm(x / 9, z / 7) + r * 0.32
          ),
          tone = ROCK(1.05 + light * 0.62 + sun * 2.28 + snow * (2.35 + sun * 1.64) + d * 5 + r * 0.6),
          end = Math.min(shore, Math.max(Math.ceil(top + 2), Math.ceil(behind + 1)));
        for (let y = Math.max(0, Math.floor(top)); y < end; y++) land[y * W + x] = tone;
      }
      [back, front] = [front, back];
    }
    for (let y = 0; y < shore; y++) {
      land[y * W] = land[y * W + 1]!;
      land[y * W + W - 1] = land[y * W + W - 2]!;
    }
    RIDGES.forEach((line, n) => {
      for (let x = 0; x < W; x++) {
        const a = (x - W / 2) / scale,
          top = Math.floor(H * (profile(a, line) + 0.044 * fbm(a * 6, 20 + n) + 0.009 * fbm(a * 39, n)));
        for (let y = Math.max(0, top); y < shore; y++) {
          const i = y * W + x;
          land[i] = RIDGE(3.6 - n * 1.1 + ((y - top) / H) * 13 + shade[i]! * 1.1 + 0.46 * rand());
        }
      }
    });

    // 岸の針葉樹
    const pine = (x: number, y: number, h: number, tone: number): void => {
      for (let j = 0; j < h; j++) {
        const w = (0.04 + j / h) ** 0.81 * h * (0.065 + 0.15 * rand());
        for (let q = -Math.floor(w); q <= w; q++)
          if (x + q >= 0 && x + q < W && rand() > (0.17 * Math.abs(q)) / (w + 0.01))
            bank[(y - h + j) * W + x + q] = PINE(tone + (q < 0 ? 0.88 : 0) + rand() * 0.78);
      }
    };
    for (let n = 0; n < 3; n++)
      for (let x = 0; x < W; x++) {
        const a = x / W,
          rise = Math.max(0, 0.8 - a * 2.4, (a - 0.39) * 1.67) + 0.12 * fbm(a * 5, 34),
          top = shore - Math.floor(H * (0.014 + rise * (0.082 - n * 0.021) + 0.024 * fbm(a * 9, n + 33)));
        for (let y = top; y < shore; y++)
          bank[y * W + x] = PINE(2.5 - n * 1.25 + rand() + shade[y * W + x]! * 1.2);
        if (rand() < 0.54)
          pine(
            x,
            top + 2,
            Math.floor(H * (0.008 + rise * (0.024 + rand() ** 4 * 0.108)) * (1 + n * 0.2)),
            2.5 - n * 1.25
          );
      }

    return (t, out) => {
      const drift = W * 0.46 * (1 + Math.sin((t * 1.1) / W - 1.4)),
        shift = Math.floor(drift),
        part = drift - shift;
      for (let y = 0; y < shore; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x,
            b = y / H;
          if (bank[i]) {
            out[i] = bank[i]!;
            continue;
          }
          const tone = land[i]!;
          if (!tone) {
            const j = 2 * y * W + x + shift,
              c = mix(cloud[j]!, cloud[j + 1]!, part),
              glow = Math.exp(-((x / W - 0.18) ** 2 * 11 + (b - 0.29) ** 2 * 54));
            out[i] = c > 0.05 ? CLOUD(c) : SKY(0.35 + 12 * b + 2.2 * glow);
          } else if (tone >= 22) {
            const w = y * W,
              flow = mix(wind[w + ((x + shift) % W)]!, wind[w + ((x + shift + 1) % W)]!, part),
              band = Math.exp(-(((b - 0.47) * 31 + wind[i]! * 0.64) ** 2)),
              fog = clamp(0.13 + (b - 0.44) * 1.6 + flow * 0.47 + band * 0.64);
            out[i] = mix(tone, 28, fog * 0.8);
          } else out[i] = tone;
        }
      // 水面：上の景色を逆さに読み、手前ほど大きくゆらす
      for (let y = shore; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x,
            d = (y - shore) / (H - shore),
            r = ripple[i]! + 0.36 * Math.sin(ripple[i]! * 5 + t * 0.73 + y * 0.56 + wind[i]! * 4),
            sx = clamp(x + Math.round(r * d * 9), 0, W - 1),
            sy = clamp(Math.round(shore - 1 - (y - shore) * 1.32 + r * (1 + d * d * 19)), 0, shore - 1),
            c = out[sy * W + sx]!,
            seen =
              c >= 29
                ? (c - 30) * 0.55
                : c >= 22
                  ? (c - 22) * 0.77
                  : c >= 13
                    ? (c - 13) * 0.69
                    : c >= 8
                      ? 3 + (c - 8) * 0.6
                      : c * 0.68 + 1.4;
          out[i] = WATER(mix(seen, 1.1, d * 0.35) + r * 0.47 + 0.24 * wind[i]!);
        }
    };
  }
};
