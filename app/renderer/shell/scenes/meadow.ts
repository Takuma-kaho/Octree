// 初夏の草原。左上の光が、うねの左肩と穂先を照らす
import { clamp, mix, ramp, type Scene } from "./paint";

const sky = ramp(0, 6),
  cloud = ramp(6, 5),
  mountain = ramp(11, 5),
  green = ramp(16, 10),
  violet = ramp(26, 9);

export const meadow: Scene = {
  day: "74a6c3 8dbbd0 a8cddd c6dedf e5e8da f9e9cc b4ced6 cddddd e0e5df f1eddf fff5dd 63818b 809da2 99b2b4 b9c9c4 d6dcd1 193838 25473e 365a45 4b704e 688552 8b9e56 aab85f cacb75 e5dc93 f5e5ad 30334a 433f60 57517a 706496 877aaa a093be bcafd2 d8c6df eddaea fff6dc e6d6bc e8833a fff6dc f2bd59",
  night:
    "101c3b 192c50 273f63 39557a 526b8d 8a899f 2e4566 3d5478 52698b 6a80a0 899ab4 213753 2d4562 3b5372 4b6280 617696 071423 0c1e2c 102939 173544 204456 31576b 466a80 62869a 859fb0 adbdc3 10152c 181f3d 232c50 303d67 435284 5b70a1 7d92bc a2b6d7 c7d4ea b7cbdb 718ca7 c67648 fff1cd c69e70",
  paint({ W, H, rand, noise, fbm }) {
    const base = new Float32Array(W * H).fill(green(1)),
      mist = new Float32Array(W * H),
      scale = Math.min(W, H * 1.15);
    const hill = (side: number) =>
      0.474 + 0.049 * Math.cos(8 * side + 1.1) + 0.023 * Math.sin(16 * side) + 0.016 * fbm(side * 6, 4);
    for (let x = 0; x < W; x++) {
      const side = (x - W / 2) / scale,
        crest = hill(side),
        peak = 0.356 + 0.032 * Math.cos(side * 12) + 0.074 * fbm(side * 7, 8) + 0.015 * fbm(side * 61, 9),
        spur = 0.386 + 0.047 * Math.sin(side * 10 + 2) + 0.039 * fbm(side * 9, 5);
      for (let y = 0; y < H * 0.68; y++) {
        const height = y / H,
          i = y * W + x,
          distance = Math.hypot(((side + 0.29) * scale) / H, height - 0.15);
        // 日と月は、ふちを空に溶かし、まわりを明るくにじませる
        const halo = 1.4 * Math.exp(-distance * 13) + 3.4 * Math.exp(-Math.max(0, distance - 0.028) * 34);
        let tone = sky(height * 11 + 0.9 - 0.65 * side + halo);
        if (distance < 0.031 + 0.003 * rand()) tone = 38;
        if (height >= peak)
          tone = mountain(2.45 + (height - peak) * 12 + fbm(side * 24 + height * 15, height * 12) * 1.45);
        if (height >= spur)
          tone = mountain(0.92 + (height - spur) * 18 + fbm(side * 19 + height * 11, height * 8) * 1.45);
        if (height >= crest) {
          const fold = fbm(side * 7, height * 24),
            meadowLight = 5.9 - 22 * (height - crest) + fold * 3 + 1.3 * Math.sin(11 * side);
          tone = green(meadowLight + rand() * 0.6);
        }
        base[i] = tone;
        if (height < 0.42) {
          const horizontal = x / W,
            drift = height + 0.23 * side + 0.19 * side * side + 0.012 * noise(side * 8, height * 8),
            silk = fbm(horizontal * 2 + 16, drift * 26) + 0.43 * fbm(horizontal * 7, drift * 98);
          mist[i] =
            clamp((silk + 0.025) * 1.34) *
            clamp((0.4 - height) * 14) *
            Math.sqrt(Math.sin(Math.PI * horizontal));
        }
      }
    }
    // 糸杉
    for (const [side, size] of [
      [-0.436, 0.057],
      [-0.375, 0.115],
      [-0.342, 0.082],
      [-0.233, 0.04],
      [0.205, 0.048],
      [0.29, 0.1],
      [0.337, 0.158],
      [0.364, 0.124],
      [0.438, 0.058]
    ] as const) {
      const center = Math.round(W / 2 + side * scale),
        foot = Math.round(H * (hill(side) + 0.009)),
        length = H * size;
      for (let i = 0; i < length * 0.53 && center + i < W; i++) {
        const ground = Math.round(H * hill(side + i / scale) + 0.009 * H + i * 0.24);
        for (let y = ground; y < ground + length * 0.09 + rand(); y++) {
          const index = y * W + center + i;
          base[index] = green(Math.max(1.9, base[index]! - 18.2 + (i / length) * 2) + rand() * 0.6);
        }
      }
      for (let y = foot; y > foot - length; y--) {
        const rise = (foot - y) / length,
          width = length * 0.101 * Math.sin(3.02 * rise + 0.12) ** 0.5 * (1.3 - rise * 0.61);
        for (let x = center - Math.ceil(width); x <= center + width; x++) {
          const offset = x - center + noise(y / 10, side * 24) * 1.6;
          if (Math.abs(offset) < width + rand() - 0.65 && x >= 0 && x < W)
            base[y * W + x] = green(1.05 - (offset / width) * 2.2 + noise(x / 3, y / 4) * 2.6 + rand() * 1.3);
        }
      }
    }
    // 奥から手前へ、丸いうねを少しずつ重ねる
    for (let step = 0; step < H * 0.49; step++) {
      const depth = step / H,
        spacing = 0.042 + 0.335 * depth;
      for (let x = 0; x < W; x++) {
        const side = (x - W / 2) / scale,
          valley =
            0.579 + 0.046 * Math.sin(7 * side + depth * 2.4 + 0.5) + 0.015 * noise(side * 6, depth * 7),
          phase =
            (side + 0.015 - 0.082 * Math.sin(depth * 10 - 0.52)) / spacing +
            noise(side * 9, depth * 13) * 0.24,
          across = phase - Math.round(phase),
          tuft = fbm(x / 6, step / 5),
          round = clamp(1 - (across * 2.24) ** 2 + tuft * 0.26),
          top = Math.round(
            H * (valley + depth - spacing * 0.105 * round - (rand() + tuft) * (0.002 + 0.022 * depth))
          ),
          sun = round * 3.6 - across * 5 + tuft * 2.6 + rand() * 1.6 + noise(side * 5, depth * 11) * 1.6,
          tone =
            round > 0.04
              ? violet(0.2 + sun - clamp((side - 0.12) * 5) * 0.92)
              : green(1.4 + tuft * 2 + rand() * 2);
        for (let y = Math.max(top, 0); y < Math.min(H, top + 6); y++) base[y * W + x] = tone;
      }
    }
    // 足もとの草むら
    for (let x = 0; x < W; x++) {
      const edge =
        H * (0.875 + 0.043 * Math.sin((x / H) * 7 - 1) + 0.033 * fbm(x / 40, 2) + 0.017 * noise(x / 4, 9));
      for (let y = Math.round(edge); y < H; y++) {
        base[y * W + x] = green(3.55 - (y - edge) * 0.06 + fbm(x / 12, y / 28) * 3 + rand() * 1.6);
      }
    }
    const plants: { x: number; y: number; length: number; bend: number; kind: number; color: number }[] = [];
    for (let i = 0; i < W * 3; i++) {
      const x = rand() * W,
        y = H * (0.91 + 0.14 * rand() + 0.045 * Math.sin((x / H) * 7 - 1)),
        kind = rand();
      plants.push({
        x,
        y,
        length: H * (0.02 + rand() ** 2 * (kind > 0.822 ? 0.167 : 0.064)),
        bend: rand() * 22 - 8,
        kind,
        color: rand() * 3.5 + 1.1 + noise(x / 34, y / 30) * 1.9
      });
    }
    plants.sort((first, second) => first.y - second.y);
    return (t, tone) => {
      tone.set(base);
      // 雲は隣の濃さを補間し、草花は根元を固定して揺らす
      const shift = (t * 0.68) % W;
      for (let y = 0; y < H * 0.42; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x,
            source = (x + W - shift) % W,
            left = Math.floor(source),
            density = mix(mist[y * W + left]!, mist[y * W + ((left + 1) % W)]!, source - left);
          if (base[i]! < 6 && density > 0.13) tone[i] = cloud(density * 3 + (y / H) * 6);
        }
      for (const plant of plants) {
        const { x, y, length, bend, kind, color } = plant,
          sway = bend + length * 0.078 * Math.sin(x * 0.046 - t * 0.95 + y * 0.035);
        for (let i = 0; i < length; i++) {
          const rise = i / length,
            col = Math.round(x + sway * rise * rise),
            row = Math.round(y - i);
          if (col < 2 || col >= W - 2 || row >= H) continue;
          const index = row * W + col;
          tone[index] = green(color + rise * 2 - 2);
          if (kind > 0.822 && rise > 0.32 && rise < 0.51) {
            const leaf = Math.round((rise - 0.32) * length * 0.42) * (bend > 0 ? -1 : 1);
            if (col + leaf >= 0 && col + leaf < W) tone[index + leaf] = green(color + 0.4);
          }
          if (kind > 0.93 && rise > 0.8) {
            tone[index] = green(color + 3);
            if (i % 3 !== 0) tone[index + (i % 2 ? 1 : -1)] = green(color + 2);
          } else if (kind > 0.822 && kind <= 0.93 && i + 1 >= length) {
            const petal = kind > 0.92 ? 37 : kind > 0.885 ? 33 : 35;
            tone[index - 1] = tone[index + 1] = tone[index - W] = petal;
            const shadow = petal === 35 ? 36 : petal === 37 ? 37 : 31;
            tone[index + W] = shadow;
            if (length > H * 0.083) {
              tone[index - 2] = tone[index - W + 1] = tone[index - W - 1] = petal;
              tone[index + 2] = tone[index + W - 1] = tone[index + W + 1] = shadow;
            }
            if (length > H * 0.135 && kind < 0.92) {
              tone[index - W * 2] = tone[index - W - 2] = tone[index - W + 2] = petal;
              tone[index + 2 * W] = shadow;
            }
            tone[index] = 39;
          }
        }
      }
    };
  }
};
