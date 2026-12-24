import { clamp, mix, profile, ramp, type Scene } from "./paint";

const sky = ramp(0, 6),
  ridge = ramp(6, 7),
  bark = ramp(13, 4),
  water = ramp(34, 6);
const hills = [
  [
    -1, 0.25, -0.34, 0.21, -0.22, 0.14, -0.16, 0.17, -0.1, 0.12, 0.02, 0.22, 0.1, 0.18, 0.15, 0.19, 0.24,
    0.11, 0.35, 0.21, 1, 0.16
  ],
  [-1, 0.17, -0.3, 0.2, 0.08, 0.34, 0.4, 0.17, 1, 0.14],
  [-1, 0.14, -0.38, 0.22, -0.13, 0.42, 0.36, 0.23, 1, 0.14],
  [-1, 0.23, -0.3, 0.3, 0.1, 0.52, 0.46, 0.26, 1, 0.18]
];

export const autumn: Scene = {
  day: "78a6be a1c6d3 c5dbdb e6e6d9 ffe9c8 fff4dc 294956 416575 638293 87a3af aac0c4 ccd6ce eee7d4 242832 463b37 78543b b98550 193938 345748 647947 9d9d4d d1bd59 f3d674 ffe5a2 412e35 743931 9f4b32 c96135 db813f f6b960 3b303b 723338 a94331 d46035 193b43 2e5960 4a7b85 729da7 aac4c4 eadabe",
  night:
    "101d38 22395b 415b7d 746e86 d58b7a f3b18a 0b192d 152b46 233e5a 35516e 4e6782 677993 90889d 080f20 14192b 302638 644052 091627 112839 243c4a 494550 826052 b08257 c99462 17182e 302138 532941 73334a 995054 cb7955 13152b 291b35 48203b 712d48 091728 122942 213d5a 355678 5b7594 b38c98",
  paint({ W, H, rand, fbm, noise }) {
    const layer = () => new Float32Array(W * H),
      land = layer(),
      depth = layer(),
      species = layer(),
      grain = layer(),
      ripple = layer(),
      edge = new Float32Array(W).fill(H),
      horizon = Math.max(1, Math.floor(0.6 * H)),
      scale = Math.min(W, H * 1.2);
    for (let x = 0; x < W; x++) {
      const across = (x - W / 2) / scale;
      const tops = hills.map(
        (line, i) => profile(across, line) + 0.053 * fbm(across * 8, 31 + i) + 0.01 * noise(across * 68, i)
      );
      const skyline = Math.min(...tops);
      for (let y = 0; y < H; y++) {
        const i = y * W + x,
          height = y / H;
        grain[i] = fbm(x / 7, y / 6) + 0.47 * (rand() - 0.5);
        if (y >= horizon) {
          ripple[i] = fbm(x / 17, y / 2.3);
          land[i] = 17;
          continue;
        }
        if (height < skyline) {
          const cloud = fbm(across * 4 + 2, height * 16) + 0.12;
          land[i] = sky(
            height * 15 +
              0.25 +
              Math.max(0, cloud - 0.14) * 7 +
              1.25 * Math.exp(-((across + 0.22) ** 2 * 34 + (height - 0.145) ** 2 * 120))
          );
          continue;
        }
        for (let row = tops.length - 1; row >= 0; row--) {
          const below = height - tops[row]!;
          if (below < 0) continue;
          const slope = across + height * 0.32 + 0.025 * grain[i],
            fold =
              noise(slope * 22, height * 6 + row) + (row === 0 ? 0.55 * fbm(slope * 77, height * 24) : 0);
          land[i] = ridge(2.95 - row + below * 14 + fold * (row === 0 ? 2.53 : 1.37) + 0.24 * rand());

          break;
        }
      }
    }
    // 水際：奥はほぼ水平で、左右の端だけ手前へ回りこむ。列ごとに1つの高さなので、映り込みに継ぎ目が出ない
    for (let x = 0; x < W; x++) {
      const across = (x - W * 0.47) / scale,
        far = Math.max(0, Math.abs(across) - 0.03) / (across < 0 ? 0.62 : 0.68),
        cove = 0.06 * fbm(across * 5, 61) + 0.016 * fbm(across * 24, 62);
      edge[x] = Math.round(horizon + (H - horizon) * clamp(far ** 2.7 * 2.1 + cove * clamp(far * 3), 0, 1.2));
    }
    // 葉のかたまりを重ね、手前に出た部分を残す
    function puff(cx: number, cy: number, radius: number, base: number, color: number) {
      const tall = radius * (0.63 + rand() * 0.58);
      for (let y = Math.max(0, Math.floor(cy - tall * 1.4)); y < Math.min(H, cy + tall * 1.4); y++)
        for (let x = Math.max(0, Math.floor(cx - radius * 1.4)); x < Math.min(W, cx + radius * 1.4); x++) {
          const i = y * W + x,
            inside = 1 - ((x - cx) / radius) ** 2 - ((y - cy) / tall) ** 2 + grain[i]! * 0.81;
          if (inside <= 0) continue;
          const front = base + radius * Math.sqrt(inside);
          if (front > depth[i]!) {
            depth[i] = front;
            species[i] = color;
          }
        }
    }
    function crown(cx: number, cy: number, size: number, base: number, color: number) {
      puff(cx, cy, size * 0.77, base, color);
      for (let i = 0; i < 14; i++) {
        const angle = i * 2.4,
          spread = size * rand() ** 0.5;
        puff(
          cx + Math.cos(angle) * spread,
          cy + Math.sin(angle) * spread * 0.8,
          size * (0.22 + 0.32 * rand()),
          base + size * rand() * 0.6,
          color
        );
      }
    }
    function shade(near: boolean) {
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x,
            front = depth[i]!;
          if (front === 0) {
            if (near === false && y / H > 0.57 - 0.2 * Math.abs(x / W - 0.5) * 2) land[i] = 17;
            continue;
          }
          let light = 0;
          for (let step = 1; step <= 32; step *= 2)
            light +=
              x < step || y < step ? 1 : clamp(0.49 + ((front - depth[i - step * (W + 1)]!) * 0.57) / step);
          const color = species[i]!,
            span = color === 17 ? 6 : color === 24 ? 5 : 3;
          const value = clamp(light * 0.16 + grain[i]! * 0.32 + rand() * 0.18 - (near ? 0.17 : 0.43));
          land[i] = color + span * value;
          if (near === false && y / H < 0.48 && y / H < 0.345 + 0.066 * fbm(x / 45, 12))
            land[i] = ridge(1.7 + value * 3);
        }
      depth.fill(0);
    }
    // 斜面の林
    for (let row = 0; row < 19; row++) {
      const distance = row / 18,
        size = H * (0.013 + 0.039 * distance ** 2);
      for (let x = 0; x < W; x += size * (0.56 + rand() * 0.76)) {
        const slope = Math.abs(x / W - 0.5) * 2,
          top = H * (0.55 - 0.26 * slope + 0.06 * fbm(x / 60, 12)),
          bottom = edge[Math.floor(x)]!;
        const y = mix(top, bottom, distance) + size * (rand() - 0.9);
        const hue = noise(x / 41, row / 3) + rand() * 0.35;
        crown(x, y, size * (0.7 + rand() * 0.5), row * H * 0.008, hue < 0.17 ? 17 : hue < 0.41 ? 24 : 30);
      }
    }
    shade(false);
    const forest = land.slice();
    // 岸辺の石
    for (let x = 0; x < W; x++) {
      const shore = edge[x]!;
      if (shore >= H || rand() > 0.18) continue;
      const radius = 1 + rand() ** 2 * (shore - horizon) * 0.17;
      for (let y = -2; y < radius; y++)
        for (let dx = -Math.floor(radius); dx <= radius; dx++) {
          if (
            x + dx < 0 ||
            x + dx >= W ||
            shore - y >= H ||
            y > radius * 0.65 - Math.abs(dx + radius * 0.21) * 0.49 + rand()
          )
            continue;
          const i = (shore - y) * W + x + dx;
          land[i] = ridge(0.05 + rand() * 0.58 + clamp((y / radius) * 6 - (dx / radius) * 1.3 - 1.7) * 4);
        }
    }
    // 両岸から枝を伸ばす
    function branch(
      x: number,
      y: number,
      length: number,
      angle: number,
      width: number,
      level: number,
      color: number
    ) {
      const endX = x + ((length * Math.sin(angle) * scale) / H) * 0.54,
        endY = y - length * Math.cos(angle);
      for (let step = 0; step < length * 2; step++) {
        const part = step / (length * 2),
          cx = mix(x, endX, part) + width * 0.55 * Math.sin(part * 4),
          cy = mix(y, endY, part),
          radius = Math.max(0.6, width * (1 - 0.42 * part));
        for (let py = Math.max(0, Math.floor(cy - radius)); py <= Math.min(H - 1, cy + radius); py++)
          for (let px = Math.max(0, Math.floor(cx - radius)); px <= Math.min(W - 1, cx + radius); px++)
            if ((px - cx) ** 2 + (py - cy) ** 2 <= radius ** 2)
              land[py * W + px] = bark(0.85 - ((px - cx) / radius) * 1.5 + noise(px, py / 6));
      }
      if (level === 0) crown(endX, endY, H * (0.043 + 0.048 * rand()), H * (1 + rand() * 0.07), color);
      else
        for (const turn of [-1, 1])
          branch(
            endX,
            endY,
            length * (0.56 + rand() * 0.23),
            angle * 0.79 + turn * (0.25 + rand() * 0.46),
            width * 0.65,
            level - 1,
            color
          );
    }
    branch(W * 0.02, H * 1.05, H * 0.315, 0.09, H * 0.023, 4, 24);
    branch(W * 0.98, H * 1.05, H * 0.345, -0.13, H * 0.029, 4, 17);
    shade(true);
    return (t, out) => {
      out.set(land);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x,
            tone = land[i]!,
            shore = edge[x]!;
          if (tone !== forest[i]) continue;
          if (y < shore) {
            // 谷に沿って薄い霧が流れる
            if (y < horizon && tone >= 6 && tone < 12)
              out[i] = mix(
                tone,
                12,
                clamp(
                  (y / H - 0.19) * 1.95 +
                    noise(((x - W / 2 + t * 1.9) / scale) * 5, (y / H) * 32) * 0.58 +
                    noise(((x - W / 2 + t * 2.4) / scale) * 9, (y / H) * 46) * 0.24
                )
              );
            continue;
          }
          const near = (y - horizon) / (H - horizon),
            wave = ripple[i]! + 0.16 * Math.sin(ripple[i]! * 4 + y * 0.83 + t * 0.49),
            offset = Math.round(wave * near * 13);
          // 映り込み：岸の木は岸で、遠い山と空は水平線で折り返す。手前ほど波で大きく崩れる
          const sx = clamp(x + offset, 0, W - 1),
            bank = Math.round(shore - 1 - (y - shore) * 1.15 + wave * near * 22),
            far = clamp(Math.round(horizon - 1 - (y - horizon) * 1.45 + wave * near * 34), 0, horizon - 1),
            tree = bank >= 0 ? forest[bank * W + sx]! : 0,
            seen = tree >= 17 ? tree : forest[far * W + sx]!;
          // 木の色は一段沈めて残し、波の明るい筋には空の色を映す
          if (seen >= 17 && wave < 0.13)
            out[i] =
              seen >= 30
                ? 30 + (seen - 30) * 0.56
                : seen >= 24
                  ? 24 + (seen - 24) * 0.7
                  : 17 + (seen - 17) * 0.62;
          else
            out[i] = water(
              (seen < 6 ? 4.2 : seen < 13 ? (seen - 6) * 0.76 : 0.8) + wave * 1.47 - 0.44 * near
            );
        }
      for (let i = 0; i < 7; i++) {
        const phase = (t * 0.029 + i * 0.147) % 1,
          x = Math.floor(
            W * (i % 2 ? 0.84 : 0.15) + H * (0.054 * Math.sin(t * 0.64 + i * 7) + 0.07 * Math.sin(i * 13))
          ),
          y = Math.floor(H * (0.17 + 0.85 * phase));
        if (x > 0 && x < W - 1 && y < H) out[y * W + x] = out[y * W + x + 1] = i % 2 ? 28 : 22;
      }
    };
  }
};
