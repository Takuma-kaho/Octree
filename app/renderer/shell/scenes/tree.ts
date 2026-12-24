import { clamp, random, type Scene } from "./paint";

// 根元からの位置で、太い枝の始点・終点・太さ・枝分かれの回数を決める
const LIMBS = [
  [0, 0, -5, 63, 10, -1],
  [-5, 63, -19, 109, 6, -1],
  [-5, 63, 21, 95, 5, -1],
  [-5, 63, -43, 82, 5, -1],
  [-43, 82, -86, 102, 3],
  [-43, 82, -63, 119, 3],
  [-19, 109, -60, 141, 4],
  [-19, 109, -5, 150, 4],
  [-19, 109, -28, 163, 4],
  [21, 95, 42, 135, 4],
  [21, 95, 57, 109, 3],
  [-60, 141, -88, 143, 2, 1],
  [-19, 109, -48, 113, 3],
  [21, 95, 14, 125, 3],
  [-43, 82, -72, 76, 2, 1]
] as const;
const CLOUDS = [
  [0.14, 0.415, 58],
  [0.44, 0.54, 19],
  [0.32, 0.12, 15],
  [0.94, 0.48, 38],
  [0.03, 0.59, 22]
] as const;

export const tree: Scene = {
  day: "82b4cd 93bfd4 a8cddc bcdae1 d1e2e0 e5e9dc f6e9d0 9caebe b4c1c8 cdd2cd e5e2d4 f5edda fff6dc fff6dc a2b6b4 889fa0 708d89 607e73 91a47b b9b77b d5c989 243e37 345341 49663f 637e43 819643 a4af50 c4c45d e1d379 f2df94 382f2b 534337 795b40 aa8050 d3ac69 405c51 56775b 759059 97ac62 b7c875",
  night:
    "1e3657 294565 355574 446684 577a94 7290a4 97abb3 273c5b 344c6c 415b7c 54708d 69869d 97aabd 97aabd 506883 425d77 354f69 2a465c 3f5c69 526b70 64797a 0c1e29 102932 17333c 1d4148 2a5155 375f60 477271 598184 779599 0d1824 162532 233645 344755 48616b 142d3b 1d3948 294956 365862 476976",
  paint({ W, H, rand, noise, fbm }) {
    const scale = Math.min(H / 369, W / 269),
      hill = (x: number) =>
        0.808 * H - 24 * scale * Math.sin((x / W) * 3 - 1.01) + 4 * scale * Math.sin((x / W) * 6),
      rootX = Math.floor(W - Math.min(0.162 * W, 67 * scale)),
      rootY = hill(rootX),
      layer = () => new Float32Array(W * H),
      ground = layer(),
      cloud = layer(),
      crown = layer();

    // 空と山並み、谷に沿って続く畑
    for (let x = 0; x < W; x++) {
      const across = x / W,
        top = hill(x),
        far = 0.63 + 0.095 * fbm(x / 64, 13),
        middle = 0.675 + 0.08 * fbm(x / 48, 25),
        near = 0.7 + 0.06 * fbm(x / 35, 8),
        valley = H * (0.733 + 0.018 * Math.sin(across * 7));
      for (let y = 0; y < H; y++) {
        const i = y * W + x,
          height = y / H,
          grain = rand(),
          down = (y - top) / scale;
        if (down + grain * 2 > 0) {
          const offset = (x - rootX) / scale,
            shadow =
              offset > -10 && Math.abs(down - 0.29 * offset) < 6 + offset * 0.34 + fbm(x / 15, y / 6) * 7,
            light =
              26.6 -
              2.5 * across -
              0.043 * down +
              1.9 * fbm(x / 44, y / 14) +
              0.4 * noise(x / 5, y / 2) +
              grain * 0.38;
          ground[i] = shadow ? clamp(light - 3.7, 21, 24) : clamp(light, 22, 29);
        } else if (y > valley) {
          const depth = y - valley + 4 * noise(x / 39, y / 14),
            row = Math.floor(depth / 7),
            field = noise((x + depth * 1.4) / 39, row),
            border = noise(x / 16, row);
          ground[i] =
            depth % 7 < 0.9 + border * 3 ? 17 : Math.round(clamp(18.4 + field * 4.6 + border * 0.5, 17, 20));
        } else {
          const ridge = height > near + 0.012 * grain ? 16 : height > middle ? 15 : height > far ? 14 : 0;
          ground[i] = ridge
            ? ridge + Number(fbm((x + y * 0.85) / 18, y / 32) + 0.38 * grain > 0.48)
            : clamp(height * 7.8 + 1.1 * (1 - across) + 0.21 * noise(x / 50, y / 34), 0, 6);
        }
      }
    }

    // 雲と葉は、丸い塊を重ねて手前の面までの奥行きを記録する
    const depth = layer(),
      roughness = layer(),
      twig = random(681),
      sky = random(523);
    function puff(cx: number, cy: number, width: number, height: number, front: number, wrap: boolean) {
      const left = Math.floor(cx - width * 1.5),
        right = cx + width * 1.5;
      for (let y = Math.max(0, Math.floor(cy - height * 1.5)); y < Math.min(H, cy + height * 1.5); y++) {
        for (let x = wrap ? left : Math.max(0, left); x < (wrap ? right : Math.min(W, right)); x++) {
          const column = wrap ? (x + W) % W : x,
            i = y * W + column;
          if (roughness[i] === 0)
            roughness[i] = wrap
              ? 0.68 * fbm(column / 17, y / 15) + 0.03 * (rand() - 0.5)
              : 0.95 * fbm(column / 6, y / 5) + 0.48 * (rand() - 0.5);
          const inside = 1 - ((x - cx) / width) ** 2 - ((y - cy) / height) ** 2 + roughness[i]!;
          if (inside > 0) depth[i] = Math.max(depth[i]!, front + width * Math.sqrt(inside));
        }
      }
    }
    function shade(isCloud: boolean) {
      const steps = [1, 2, 4, 7, 12, 20, 32];
      for (let i = 0; i < depth.length; i++) {
        const front = depth[i]!;
        if (front === 0) continue;
        const x = i % W,
          y = Math.floor(i / W);
        let light = 0;
        for (const step of steps) {
          const above =
            y >= step && (isCloud || x >= step) ? depth[(y - step) * W + ((x - (step % W) + W) % W)]! : 0;
          light += above === 0 ? 1 : clamp(0.55 - ((above - front) / step) * 0.64);
        }
        if (isCloud) cloud[i] = clamp(6.95 + light * 0.59 + fbm(x / 22, y / 17) * 1.2, 7, 12);
        else crown[i] = clamp(19.7 + light * 0.96 + fbm(x / 7, y / 6) * 2 + rand() * 1.6, 21, 29);
      }
    }
    for (const [across, height, size] of CLOUDS) {
      const radius = size * scale;
      for (let i = 0; i < 40; i++) {
        const offset = sky() * 2 - 1,
          bulge = radius * (0.17 + sky() * 0.39) * (1 - 0.55 * Math.abs(offset));
        puff(
          W * across + offset * radius * 1.7,
          H * height - bulge * (0.4 + sky() * 1.75 * (1 - Math.abs(offset))),
          bulge * 1.38,
          bulge * 0.91,
          radius * sky() * 0.38,
          true
        );
      }
    }
    shade(true);
    depth.fill(0);
    roughness.fill(0);

    // 枝の向きに直交する方向へしならせ、先に葉をつける
    function limb(x: number, y: number, endX: number, endY: number, width: number, splits: number) {
      const dx = endX - x,
        dy = endY - y,
        length = Math.hypot(dx, dy),
        bend = (twig() - 0.5) * (splits < 0 ? 0.23 : 0.31);
      for (let i = 0; i <= length * 2; i++) {
        const part = i / (length * 2),
          curve = bend * Math.sin(part * Math.PI),
          cx = x + dx * part - dy * curve,
          cy = y + dy * part + dx * curve,
          radius = Math.max(0.55, width * (1 - 0.45 * part));
        for (let row = Math.max(0, Math.floor(cy - radius)); row < Math.min(H, cy + radius); row++)
          for (
            let column = Math.max(0, Math.floor(cx - radius));
            column < Math.min(W, cx + radius);
            column++
          ) {
            const side = (column - cx) / radius;
            if (side ** 2 + ((row - cy) / radius) ** 2 < 1)
              crown[row * W + column] = clamp(
                31.7 - 1.65 * side + 1.9 * noise(column * 0.8, row * 0.14),
                30,
                34
              );
          }
      }
      if (splits > 0) {
        for (let i = 0; i < 3; i++) {
          const angle = Math.atan2(dy, dx) + (i - 1) * 0.75 + (twig() - 0.5) * 0.8,
            reach = length * (0.37 + twig() * 0.29);
          limb(
            endX,
            endY,
            endX + reach * Math.cos(angle),
            endY + reach * Math.sin(angle),
            width * 0.55,
            splits - 1
          );
        }
      } else if (splits === 0) {
        const front = twig() * 22 * scale;
        for (let i = 0; i < 8; i++) {
          const angle = twig() * Math.PI * 2,
            radius = (5 + twig() * 10) * scale;
          puff(
            endX + Math.cos(angle) * 12 * scale * twig(),
            endY + Math.sin(angle) * 11 * scale * twig(),
            radius,
            radius * 0.79,
            front + twig() * 7,
            false
          );
        }
      }
    }
    for (const [x, y, endX, endY, width, splits = 2] of LIMBS)
      limb(
        rootX + x * scale,
        rootY - y * scale,
        rootX + endX * scale,
        rootY - endY * scale,
        width * scale,
        splits
      );
    shade(false);

    // 手前ほど長い草を、ひと株に3本ずつ
    const meadow = ground.slice(),
      grass = random(893);
    for (let y = Math.floor(H * 0.72); y < H + 7; y++)
      for (let x = 0; x < W; x++) {
        const down = (y - hill(x)) / scale;
        if (down < 0 || grass() > 0.29) continue;
        const height = (1.8 + down * 0.086) * scale * (0.34 + grass()),
          lean = (0.28 + 0.48 * noise(x / 29, y / 8)) * height,
          base = ground[x + Math.min(H - 1, y) * W]!,
          bright = grass();
        for (let blade = 0; blade < 3; blade++) {
          const length = height * (0.48 + grass() * 0.66),
            bend = lean + (grass() - 0.5) * length * 0.96;
          for (let i = 0; i < length; i++) {
            const column = x + Math.round(bend * (i / length) ** 1.6),
              row = y - i;
            if (column < 0 || column >= W || row >= H || row < 0) continue;
            const index = column + row * W;
            if (row > rootY - 3 * scale && Math.abs(column - rootX) < 13 * scale) crown[index] = 0;
            const color = clamp(Math.floor(base + bright * 2.35 - 1.37 + i / length), 21, 29);
            meadow[index] = color < 26 && down > 12 && bright > 0.77 ? 35 + clamp(color - 22, 0, 4) : color;
          }
        }
      }
    return (t, out) => {
      const drift = Math.floor(t * 0.38) % W;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x,
            land = meadow[i]!,
            leaf = crown[i]!;
          let tone = land >= 14 ? land : cloud[y * W + ((x + drift) % W)] || land;
          if (leaf >= 30) {
            out[i] = leaf;
            continue;
          }
          if (land >= 21 || leaf || (x > 0 && crown[i - 1]) || (x + 1 < W && crown[i + 1])) {
            const wind =
                Math.sin(t * 0.68 + x * 0.058 + y * 0.099) + 0.54 * Math.sin(t * 1.19 + x * 0.14 - y * 0.087),
              next = i + clamp(Math.round(wind * 0.42), -x, W - 1 - x);
            if (land >= 21 && wind > 1.05 && meadow[next]! >= 21) tone = meadow[next]!;
            out[i] = (crown[next]! >= 30 ? leaf : crown[next]) || tone;
          } else out[i] = tone;
        }
    };
  }
};
