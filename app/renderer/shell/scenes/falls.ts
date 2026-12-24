import { clamp, mix, profile, ramp, type Scene } from "./paint";

const stone = ramp(0, 10),
  moss = ramp(10, 10),
  water = ramp(20, 13),
  sky = ramp(33, 5);
// 奥から順に、苔の乗る棚の上端
const shelves = [
  [-400, -90, -120, -45, -70, -3, -38, 5, -26, 27, 87, 29, 103, 4, 142, -16, 400, -80],
  [-400, -90, -137, -10, -87, 27, -49, 32, -43, 59, 19, 54, 92, 62, 109, 35, 154, 29, 194, -20, 400, -50],
  [
    -400, -80, -160, 29, -114, 46, -88, 77, -4, 83, 5, 112, 62, 112, 73, 90, 132, 81, 151, 64, 211, 33, 400,
    -20
  ],
  [
    -400, 17, -156, 79, -126, 96, -97, 96, -78, 137, -42, 144, 1, 185, 63, 186, 111, 131, 147, 126, 183, 86,
    400, 28
  ],
  [-400, 42, -177, 123, -130, 153, -84, 198, 0, 230, 128, 197, 153, 166, 244, 123, 400, 88]
];
// 水の入口、出口、両端の幅、落ち始めと終わり
const streams = [
  [31, 26, 33, 40, 26, 60],
  [2, -17, 10, 12, 54, 85],
  [40, 35, 24, 30, 54, 116],
  [64, 83, 5, 8, 54, 94],
  [-20, -32, 13, 19, 82, 167],
  [20, 3, 10, 17, 110, 169],
  [49, 53, 15, 26, 108, 169],
  [83, 93, 7, 12, 89, 168]
] as const;
const shrubs = [
  [-47, 17, 13],
  [96, 14, 10],
  [-104, 38, 17],
  [135, 30, 14],
  [-76, 87, 13],
  [119, 97, 12],
  [-148, 99, 19],
  [162, 132, 21],
  [-94, 161, 14],
  [-235, 102, 34],
  [226, 85, 24]
] as const;
export const falls: Scene = {
  day: "132a30 20383e 30474d 43585c 586d70 738685 90a09a aebbb0 ccd1bb e8ddbc 142f32 20433d 305945 466948 607f4b 809650 a0ae58 bbc568 d8d77e f2e7a3 15383f 204e55 30656b 437d81 589399 72a6aa 8ab7bc a4c9ca bdd8d5 d2e3db e4ede2 f6f3df fff9e8 729ba1 93b8b9 b7d0cb d9e1cf ffe8bc e8833a",
  night:
    "061322 0a1a2a 102237 172d44 203953 2b4761 395872 486680 5d7990 718899 061722 0b202c 102c38 183b45 214752 2b545d 39646b 4b7479 60868a 78979b 07172a 0e233a 172f49 213e59 2c4c69 385b78 476d8c 5a809e 7094ae 87a6bb 9eb6c6 b4c6cf c7d1d6 203551 2d4765 405876 596780 907a86 e68a50",
  paint({ W, H, noise, fbm, rand }) {
    // 高さ369ドットを基準に、横幅に応じて両岸を広げる
    const scale = H / 369,
      layer = () => new Float32Array(W * H),
      base = layer(),
      phase = layer(),
      strength = layer(),
      pool = 166;
    const bank = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const across = (x - W / 2) / scale,
        distance = Math.abs(across - 25),
        shore =
          pool + Math.max(0, distance - 77) * 0.29 + fbm(across / 44, 65) * 36 + fbm(across / 12, 88) * 9;
      bank[x] = Math.max(shore, pool + 4 - distance * 0.045);
      const tops = shelves.map(
        (line, index) =>
          profile(across, line) + fbm(across / 36, 12 + index) * 14 + fbm(across / 6, index) * 3
      );
      for (let y = 0; y < H; y++) {
        const i = y * W + x,
          height = y / scale,
          grain = rand() - 0.5;
        if (height >= bank[x]!) {
          const depth = height - pool,
            current = fbm(across / 42, height / 23),
            wave = fbm(across / 15 + current, height / 2.8 + current * 3);
          const reflection = clamp(1 - distance / 120 + current * 0.55 + wave * 0.38);
          const foam = clamp(1 - depth / 18 + current * 0.6) * clamp((92 - distance) / 20);
          base[i] =
            foam * 3.4 -
            clamp((distance - 70) / 40) * clamp(1 - (height - bank[x]!) / 23 + wave * 0.7) * 2.5 +
            2.35 +
            reflection * (5.4 - depth * 0.018) +
            current * 1.65 +
            wave * 1.7 +
            noise(across / 10, height) * 0.8;
          phase[i] = wave * 4 + current * 6 - height * 0.51;
          strength[i] = 0.43;
          continue;
        }
        let shelf = -1;
        while (shelf + 1 < tops.length && tops[shelf + 1]! <= height) shelf++;
        const foliage = fbm(across / 13, height / 10) + grain * 0.28;
        if (shelf < 0) {
          base[i] =
            height < 17 + foliage * 14 - distance * 0.22
              ? sky(2.35 + height * 0.113 + noise(across / 12, 4) * 0.6)
              : sky(0.9 + foliage * 2);
        } else {
          const below = height - tops[shelf]!,
            warp = fbm(across / 29, height / 25),
            seam = across + height * 0.14 + warp * 7;
          const face = fbm(seam / 14, height / 46),
            slope = face - fbm((seam - 2) / 14, (height - 2) / 46);
          const haze = 3.4 - shelf * 0.83,
            light = clamp(0.32 + warp * 1.6 + foliage * 0.32);
          const rock = haze + face * 3 + clamp(slope * 4) * light * 4 + grain * 0.85;
          base[i] =
            below < 9 + foliage * 18 + warp * 14
              ? moss(1 + haze + light * 4 + foliage * 4 - below * 0.17 + grain)
              : stone(rock);
        }
        // 棚から落ちる水は、落下距離の平方根に沿って加速する
        if (distance < 93 && height < 173)
          for (const [start, end, width, span, lip, foot] of streams) {
            if (height < lip - 2 || height > foot + 3 || Math.abs(across - start) > span + 25) continue;
            const drop = clamp((height - lip) / (foot - lip)),
              bend = Math.sqrt(drop),
              offset = (across - mix(start, end, bend)) / mix(width, span, bend);
            if (Math.abs(offset) > 1.4) continue;
            const strand =
                fbm(offset * 6 + start, height / 56) + noise(offset * 15 + start, height / 11) * 0.36,
              edge = 1 - Math.abs(offset) + strand * 0.28 + foliage * 0.08;
            if (edge < 0 || height < lip + strand * 3 || height > foot + foliage * 5) continue;
            base[i] =
              5.8 +
              strand * 4.5 +
              Math.min(1, edge * 6) * 2.8 +
              grain * 0.65 +
              foliage +
              Math.cos(drop * 6) * 1.4 -
              offset * 1.15;
            strength[i] = 1.3;
            phase[i] = bend * 15 + strand * 1.6 + offset * 4;
          }
        // 水煙は滝つぼに近いほど濃くする
        const mist = clamp(1.2 - Math.abs(height - pool) / 30 - distance / 108 + foliage * 0.34);
        if (mist > 0 && height > 119) {
          base[i] = mix(strength[i] ? base[i]! : base[i]! % 10, 10, mist);
          phase[i] = distance * 0.12 - height * 0.15 + foliage * 1.4;
          strength[i] = -0.38 - mist * 0.82;
        }
      }
    }
    // 岩棚から張り出す低木。枝先ごとに葉の明暗を分ける
    for (const [root, top, size] of shrubs) {
      for (let branch = 0; branch < 16; branch++) {
        const reach = rand() * 2 - 1,
          crown = root + size * reach,
          tip = top - size * (1.22 + rand() * 0.72 - reach * reach * 0.75);
        const radius = size * (0.28 + rand() * 0.47);
        for (let y = Math.max(0, Math.floor((tip - radius) * scale)); y < Math.min(H, top * scale); y++) {
          const down = (y / scale - tip) / radius,
            trunk = mix(crown, root, clamp((y / scale - tip) / (top - tip)) ** 1.6);
          for (
            let x = Math.max(0, Math.floor(W / 2 + (crown - radius * 1.3) * scale));
            x < Math.min(W, W / 2 + (crown + radius * 1.3) * scale);
            x++
          ) {
            const i = y * W + x,
              side = ((x - W / 2) / scale - crown) / radius,
              leaf = noise(x / 3, y / 3) + rand() - 0.5;
            if (side * side + down * down * 1.5 < 1 + leaf * 0.7) {
              base[i] =
                leaf > 0.86 && side < -0.35 && down < -0.35
                  ? 38
                  : moss(4 - side * 2 - down * 3 + leaf * 2.5 + noise(crown, tip) * 4);
              strength[i] = 0;
            } else if (Math.abs((x - W / 2) / scale - trunk) < 0.62 && base[i]! < 10) base[i] = stone(1);
          }
        }
      }
    }
    // 河原の石。手前ほど大きく、岸に寄せる
    for (let index = 0; index < 125; index++) {
      const depth = index / 125,
        bottom = 175 + depth * 208,
        center = (rand() > 0.5 ? 1 : -1) * (rand() * 275 + 10) + 18;
      const radius = (3 + rand() ** 3 * 36) * (0.46 + depth),
        rise = radius * (0.35 + rand() * 0.55),
        tilt = rand() - 0.5,
        sink = rand() * 0.58,
        cap = rand() * 0.62 + 0.39;
      if (bottom < bank[clamp(Math.round(W / 2 + center * scale), 0, W - 1)]!) continue;
      for (
        let y = Math.max(0, Math.floor((bottom - rise * 1.3) * scale));
        y < Math.min(H, (bottom + rise * 0.55) * scale);
        y++
      )
        for (
          let x = Math.max(0, Math.floor(W / 2 + (center - radius * 1.5) * scale));
          x < Math.min(W, W / 2 + (center + radius * 1.5) * scale);
          x++
        ) {
          const i = y * W + x,
            up = (bottom - y / scale + noise(x / 5, index) * 1.8) / rise,
            side = ((x - W / 2) / scale - center) / radius + up * tilt;
          const shape = Math.abs(side) ** 2.6 + (up + sink) ** 2;
          if (shape > 1.6) continue;
          const rough = fbm(x / 11, y / 9),
            rim = shape + rough * 0.38 + noise(x / 26, index) * 0.39;

          if (rim > 1) continue;
          if (up < 0) {
            if (strength[i])
              base[i] = mix(base[i]!, up > -0.07 && rough > 0 ? 7 + rough : 1 + rough, clamp(1 + up * 2.4));
            continue;
          }
          const sun = clamp((up + sink) * 0.95 - side * 0.52 + rough * 0.38 - 0.35);
          base[i] =
            up + sink + rough * 0.45 > cap && radius > 14
              ? moss(1 + sun * 6 + rough * 3 + rand())
              : stone(0.5 + sun * 5 + rough * 2 + rand() * 0.6);
          strength[i] = 0;
        }
    }
    // 水煙だけは、滝と逆に上へ広げる
    return (t, out) => {
      for (let i = 0; i < out.length; i++) {
        const amount = strength[i]!;
        out[i] = amount
          ? water(
              base[i]! + amount * Math.sin(phase[i]! + t * (amount < 0 ? -0.48 : amount > 1 ? -3.2 : 1.4))
            )
          : base[i]!;
      }
    };
  }
};
