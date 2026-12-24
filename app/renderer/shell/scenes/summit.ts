// 山頂から、朝日を受けた雲の海を見下ろす
import { clamp, mix, profile, ramp, type Scene } from "./paint";

const sky = ramp(0, 10),
  cloud = ramp(10, 11),
  rock = ramp(21, 8),
  cliff = ramp(29, 6),
  pine = ramp(35, 5);
const summitLine = [
  -1, 0.38, -0.36, 0.37, -0.27, 0.39, -0.14, 0.405, 0, 0.355, 0.11, 0.278, 0.15, 0.277, 0.21, 0.23, 0.24,
  0.22, 0.29, 0.163, 0.316, 0.156, 0.36, 0.224, 0.41, 0.24, 0.54, 0.33, 1, 0.39
];
const spur = [
  -1, 0.42, -0.48, 0.42, -0.405, 0.38, -0.37, 0.389, -0.33, 0.366, -0.29, 0.396, -0.24, 0.41, -0.15, 0.49,
  0.2, 0.56, 0.39, 0.48, 0.46, 0.43, 0.49, 0.46, 0.61, 0.4, 1, 0.5
];

export const summit: Scene = {
  day: "6596b8 84aec7 a1c4d4 c7d6d9 e8dcd5 f9d6c3 ffc39b ffdb9f ffe8be fff8dc 637d99 7991ad 93a6bd aebdce c4ccd6 d9d7d8 e9dcd7 f4e0d1 ffe5c4 ffebcd fff5de 334c61 48627a 637d95 8195ad 9daabd bcbac3 e0c5bb fbd6af 202e38 304451 495c66 707879 a7917e e7b77f 152e34 214241 37594c 5b7558 9c9b64",
  night:
    "111932 192649 293960 434e76 685e85 996f8b ac7684 d68b74 e89361 d68b74 172441 1e3051 293b60 34476e 45567c 56638b 686e95 82779a 997f9d af889f c9969c 0e1a32 172641 203453 31456a 43577c 586489 796f91 a07f95 091425 101f34 1b3048 2a415b 405372 705e78 071525 0c2130 183342 244655 425c66",
  paint({ W, H, rand, noise, fbm }) {
    const land = new Float32Array(W * H),
      horizon = Math.floor(0.31 * H),
      scale = Math.min(W, 1.14 * H),
      sunX = W * 0.235;
    for (let x = 0; x < W; x++) {
      const distance = (x - sunX) / H;
      const edge = horizon + Math.floor(H * (0.012 * fbm((x / H) * 13, 8) + 0.004 * fbm((x / H) * 72, 2)));
      for (let y = 0; y < horizon; y++) {
        const height = y / H,
          radius = Math.hypot(distance, height - 0.274),
          glow = Math.exp(-distance * distance * 12),
          streak = fbm((x / H) * 4, height * 26 + 1) + 0.28 * noise((x / H) * 11, height * 45);
        let tone = 0.22 + height * 14.8 + glow * (0.55 + height * 2.7) + Math.exp(-radius * 9) * 1.78;
        if (streak > 0.26 && height < 0.23) tone += 1.8 - streak;
        land[y * W + x] =
          y >= edge
            ? cloud(5.2 + glow * 2)
            : sky(radius < 0.024 ? 9 : Math.min(7, tone) + clamp((height - 0.294) * 70) * glow);
      }
    }
    // 尾根を手前へ伸ばし、麓を雲に沈める
    [summitLine, spur].forEach((line, index) => {
      const previous = new Float32Array(W),
        feet = Float32Array.from({ length: W }, (_, x) => {
          const across = (x - W / 2) / scale;
          return (
            0.365 +
            index * 0.15 +
            0.028 * fbm(across * 6, 9 + index) +
            0.029 * fbm(across * 23, 22) +
            0.01 * fbm(across * 51, 26)
          );
        });
      for (let depth = 0; depth < H * 0.165; depth++) {
        const near = depth / H;
        let last = 0,
          back = 0;
        for (let x = 0; x < W; x++) {
          const across = (x - W / 2) / scale,
            axis =
              across +
              near * 0.42 +
              0.026 * noise(across * 10, near * 6) +
              0.014 * noise(across * 21, near * 12.6),
            top =
              H *
              (profile(axis, line) +
                near +
                0.031 * fbm(axis * 15, near * 8) +
                0.011 * noise(axis * 53, near * 27) +
                0.006 * noise(axis * 111, near * 57) +
                0.003 * noise(axis * 137, near * 70)),
            slope = 0.51 * (top - last) + 0.49 * (previous[x]! - back),
            lit = clamp(-slope * 0.9 + 0.12),
            base = feet[x]!;
          last = top;
          const haze = clamp((top / H - base + 0.09) * 10);
          const shade = rock(
            2.2 - index * 1.6 + lit * (2.2 + clamp((0.26 - top / H) * 17) * 2) + rand() * 0.6 + haze * 2
          );
          for (
            let y = Math.floor(depth === 0 ? top : Math.min(top, previous[x]!));
            y <= top && y < H * base;
            y++
          )
            land[y * W + x] = shade;
          back = previous[x]!;
          previous[x] = top;
        }
      }
    });
    // 雲は大小のふくらみを奥から重ねる
    const pad = Math.ceil(W * 0.13),
      width = W + pad * 2,
      sea = new Float32Array(width * H),
      depthMap = new Float32Array(width * H);
    for (let level = 0.3; level < 1.23; level += 0.008 + (level - 0.3) * 0.074) {
      const size = H * (0.013 + (level - 0.3) * 0.165);
      for (let center = -size; center < width + size; center += size * (0.48 + rand())) {
        const tint = fbm((center / H) * 5, level * 8) * 1.6,
          crest = level * H + size * (rand() - 0.45) * 1.3;
        for (let i = 0; i < 18; i++) {
          const radius = size * (i === 0 ? 1 : 0.15 + rand() * 0.54),
            left = center + (rand() - 0.5) * size * 2.2,
            top = crest + size * (rand() - 0.5) * 1.28,
            depth = level * H + rand() * size * 0.52;
          for (let y = Math.max(0, Math.floor(top - radius)); y <= Math.min(H - 1, top + radius); y++) {
            const dy = (y - top) / radius;
            for (
              let x = Math.max(0, Math.floor(left - radius * 1.55));
              x <= Math.min(width - 1, left + radius * 1.55);
              x++
            ) {
              const dx = (x - left) / (radius * 1.55),
                inside = 1 - dx * dx - dy * dy;
              if (inside <= 0) continue;
              const front = Math.sqrt(inside),
                at = y * width + x,
                face = depth + front * radius * 0.82;
              if (face < depthMap[at]!) continue;
              depthMap[at] = face;
              const light = clamp(0.2 - dy * 0.82 - dx * 0.35 - front * 0.14);
              sea[at] = cloud(3.2 + light * 6.5 - (level - 0.3) * 3 + tint);
            }
          }
        }
      }
    }
    const mist = new Float32Array(width * H);
    for (let y = horizon; y < H; y++)
      for (let x = 0; x < width; x++) {
        const near = y / H - 0.3,
          warp =
            noise((x / H) * 25, (y / H) * 33) +
            0.51 * noise((x / H) * 52.5, (y / H) * 69.3) +
            0.26 * noise((x / H) * 107.5, (y / H) * 141.9),
          curl = noise((x / H) * 30 + 25, (y / H) * 31) + noise((x / H) * 90, (y / H) * 90) * 0.42,
          sample =
            clamp(Math.round(y + warp * H * near * 0.039), 0, H - 1) * width +
            clamp(Math.round(x + curl * H * near * 0.055), 0, width - 1),
          glow = Math.exp(-(((x - pad - sunX) / H) ** 2) * 9),
          value = sea[sample] || 14;
        mist[y * width + x] = cloud(
          mix(5 + glow * 3, value - 10 + glow * 1.4 + warp * 0.9, clamp(0.18 + near * 3))
        );
      }
    // 手前の岩棚
    for (let x = 0; x < W; x++) {
      const across = x / scale,
        top =
          profile(
            across,
            [
              0, 0.79, 0.08, 0.81, 0.21, 0.865, 0.32, 0.84, 0.365, 0.85, 0.382, 0.91, 0.47, 0.932, 0.51, 0.99,
              0.59, 1.04, 2, 1.25
            ]
          ) +
          0.047 * fbm(across * 12, 2) +
          0.012 * fbm(across * 54, 9);
      for (let y = Math.floor(H * top); y < H; y++) {
        const cut = fbm(((x + y * 0.47) / H) * 24, (y / H) * 13) + 0.26 * noise(x * 0.4, y * 0.25);
        land[y * W + x] = cliff(
          1 + Math.floor(cut * 3.4) + rand() * 0.8 + clamp(1 - (y / H - top) * 30 + cut) * 3.4
        );
      }
    }
    // 風下へ枝を伸ばす松
    for (const [start, rise, length] of [
      [0.012, 0.146, 0.17],
      [0.018, 0.117, 0.104],
      [0.025, 0.092, 0.196],
      [0.056, 0.072, 0.09],
      [0.19, 0.055, 0.105]
    ] as const) {
      for (let i = 0; i <= length * scale; i++) {
        const along = i / (length * scale),
          x = Math.floor(start * scale) + i,
          y = Math.floor(
            H *
              (0.82 +
                start * 0.18 -
                rise * (1 - (1 - along) ** 3) +
                0.011 * Math.sin(along * 8 + start * 27) +
                0.005 * noise(along * 9, start * 49))
          );
        for (let offset = 0; offset < 1 + H * 0.024 * (1 - along); offset++)
          land[(y + offset) * W + x] = cliff(offset === 0 ? 3 : 0);
        if (rand() > 0.29 || along < 0.39) continue;
        const radius = H * (0.009 + rand() * 0.017);
        for (let row = -Math.ceil(radius); row < radius * 0.64; row++)
          for (let col = -Math.ceil(radius * 1.8); col < radius * 1.8; col++) {
            if (
              x + col >= 0 &&
              x + col < W &&
              (col / 1.8) ** 2 + row * row < radius * radius * (0.5 + 0.7 * rand())
            )
              land[(y + row) * W + x + col] = pine(0.5 - (row / radius) * 2.3 + rand());
          }
      }
    }
    for (let i = 0; i < 60; i++) {
      const left = rand() * 0.27,
        top = 0.81 + left * 0.22 - rand() * 0.043,
        radius = H * (0.008 + rand() * 0.018);
      for (let y = Math.floor(top * H - radius); y < top * H + radius; y++)
        for (
          let x = Math.max(0, Math.floor(left * scale - radius * 1.7));
          x < Math.min(W, left * scale + radius * 1.7);
          x++
        ) {
          const dy = (y - top * H) / radius,
            dx = (x - left * scale) / (radius * 1.7);
          if (dx * dx + dy * dy < rand() * 0.7 + 0.54) land[y * W + x] = pine(1 - dy * 1.65 + rand() * 0.86);
        }
    }
    return (t, out) => {
      // 奥と手前で移動幅を変え、隣り合うドットを混ぜて流す
      const wind = (pad - 0.5) * Math.sin(((t - 20) * 0.51) / pad);
      out.set(land);
      for (let y = horizon; y < H; y++) {
        const drift = pad + wind * (0.18 + (y / H - 0.31) * 1.15),
          shift = Math.floor(drift),
          part = drift - shift;
        for (let x = 0; x < W; x++) {
          const i = y * W + x,
            at = y * width + x + shift;
          if (land[i]! < 21) out[i] = mix(mist[at]!, mist[at + 1]!, part);
        }
      }
    };
  }
};
