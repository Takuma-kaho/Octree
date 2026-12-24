import { clamp, ramp, type Scene } from "./paint";

const mist = ramp(0, 16),
  moss = ramp(16, 13),
  bark = ramp(29, 10);

export const forest: Scene = {
  day: "142e32 1e403e 2c5047 3e6052 527363 678673 7d9981 94aa8e aabc99 bccba7 ced8b4 dee2c1 ece9cc f8edce ffeec2 fff7da 102c2b 183831 224536 31533a 44633b 59743d 738642 8c9948 a7ad51 bfc15c d8cf70 e5dc89 f8eba4 192829 252e2c 333630 443f33 594c39 735b40 906e49 b68e56 d4ad68 f1d18a e8833a",
  night:
    "071324 0b1e2e 112a39 173546 1e4153 294d60 355a70 426981 527892 658aa2 789bb0 8bafc0 a1c1cc bbd3d9 d0e2e2 e5f1e9 06131f 081d28 0c2630 123138 183d42 20494c 275859 32676a 417779 558888 6c9b97 89b1a5 abc6b2 060f1c 091624 0e1e2c 142635 1a3040 233d4c 304c5b 426274 5e7f92 87a5b5 e39b61",
  paint({ W, H, rand, noise, fbm }) {
    const layer = () => new Float32Array(W * H),
      base = layer(),
      light = layer(),
      fog = layer(),
      breeze = layer();
    const scale = Math.min(W, H),
      center = W / 2;
    const dot = (x: number, y: number, color: number) => {
      x = Math.round(x);
      y = Math.round(y);
      if (x >= 0 && x < W && y >= 0 && y < H) base[y * W + x] = color;
    };
    // 右上の木漏れ日。枝の隙間を通った光を束にする
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x,
          height = y / H,
          across = (x - center) / scale;
        const angle = (across - 0.39) / (height + 0.36),
          gap = Math.exp(-((angle + 0.65) ** 2) * 9);
        light[i] =
          gap *
          (3.5 + 5 * noise(angle * 24, 1) + 2.8 * noise(angle * 64, 7) + noise(angle * 141, 8)) *
          clamp(1.45 - height * 1.55);
        fog[i] = fbm(x / 58, y / 17);
        base[i] = mist(8 + 4 * gap + height * 2 + fog[i]!);
      }
    // 枝先に葉の房を重ねる
    function crown(cx: number, cy: number, radius: number, depth: number) {
      for (let y = Math.max(0, Math.floor(cy - radius * 0.7)); y < Math.min(H, cy + radius * 0.7); y++)
        for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(W, cx + radius); x++) {
          const side = (x - cx) / radius,
            down = (y - cy) / radius,
            i = y * W + x;
          const grain = fbm(x / 10 + depth, y / 7) + noise(x * 3, y * 5) * 0.56;
          const edge = 0.7 - side * side - 2.6 * down * down + grain * 0.8;
          if (edge < 0) continue;
          const value = side * 2 - down * 4 + grain * 4;
          base[i] = depth < 5 ? mist(9 - depth * 1.4 + value * 0.65) : moss(5 - (depth - 5) * 1.4 + value);
          breeze[i] = edge < 0.25 ? noise(x / 13, y / 9) + 1 : 0;
        }
    }
    function tree(position: number, foot: number, width: number, lean: number, depth: number) {
      const root = center + position * scale,
        radius = width * scale,
        seed = rand() * 100;
      const axis = (y: number) => root + lean * (foot - y / H) * scale + radius * 0.46 * fbm(seed, y / 85);
      for (let branch = 0; branch < (depth < 3 ? 1 : 5); branch++) {
        const start = rand() * 0.34 * H,
          side = rand() < 0.5 ? -1 : 1,
          length = (0.03 + rand() * 0.18) * scale;
        const origin = axis(start),
          rise = (0.25 + rand()) * length;
        for (let i = 0; i < length * 2; i++) {
          const step = i / (length * 2),
            x = origin + side * step * length,
            y = start - rise * (step * 0.6 + step * step * 0.4) + noise(step * 6, seed) * length * 0.08;
          const size = radius * 0.36 * (1 - step) + 0.4;
          for (let offset = -size; offset <= size; offset++)
            dot(x, y + offset, depth < 5 ? mist(8 - 1.5 * depth) : bark(1 - offset / size));
        }
        crown(origin + side * length, start - rise, scale * (0.04 + rand() * 0.085), depth);
      }
      for (let y = 0; y < foot * H; y++) {
        const distance = foot - y / H,
          mid = axis(y),
          spread =
            radius *
            (1 -
              distance * 0.39 +
              1.6 * Math.exp(-distance * 29) +
              noise(seed, y / 15) * 0.09 +
              noise(seed, y / 3) * 0.048);
        for (let x = Math.max(0, Math.ceil(mid - spread)); x <= Math.min(W - 1, mid + spread); x++) {
          const side = (x - mid) / spread,
            i = y * W + x;
          const grooves = fbm(side * 6 + seed, y / 29) + noise(x * 3, y * 5) * 0.52;
          const sun = clamp(side * (position > 0.22 ? -1 : 1) + grooves * 0.48);
          base[i] =
            depth < 5
              ? mist(8.8 - depth * 1.74 + sun * 1.5 + grooves + 6 * (y / H) ** 2)
              : bark(1.4 + grooves * 2.6 + sun * sun * 5 + noise(seed, y / 38));
        }
      }
    }
    for (let depth = 0; depth < 5; depth++) {
      for (
        let position = -Math.max(1, (W / scale) * 0.5 + 0.1);
        position < Math.max(1, (W / scale) * 0.5 + 0.1);
        position += 0.028 + rand() * 0.02 * (depth + 1)
      )
        tree(position, 0.76, 0.003 + rand() * 0.005 * (depth + 1), rand() * 0.15 - 0.075, depth);
    }

    // 谷の両側の苔
    for (let x = 0; x < W; x++) {
      const side = (x - center) / scale,
        top = 0.665 - Math.min(0.87, Math.abs(side)) * 0.24 + 0.083 * fbm(x / 42, 4) + 0.02 * noise(x / 5, 6);
      for (let y = Math.floor(top * H); y < H; y++) {
        const i = y * W + x,
          height = y / H,
          channel = Math.abs(side + 0.08 * Math.sin(height * 15));
        const rough = fbm(x / 16, y / 9) + noise(x * 3, y * 5) * 0.56,
          sun = fbm(x / 65 + y / 25, y / 24);
        const value =
          4.3 + rough * 4 + sun * 6 - (height - 0.7) * 10 - 3 * clamp((Math.abs(side) - 0.16) * 6);
        base[i] =
          height < top + 0.044 + rough * 0.036
            ? mist(5 + rough * 3 - (height - top) * 24)
            : channel < (height - 0.68) * 0.45 + 0.024 * rough
              ? bark(value)
              : moss(value);
      }
    }
    tree(-0.31, 0.734, 0.061, -0.1, 6);
    tree(0.36, 0.718, 0.049, 0.044, 6);
    // 天井の葉は光の通り道だけを残す
    for (let i = 0; i < 32; i++) {
      const side = rand() * 2 - 1;
      if (side < -0.044 || side > 0.25)
        crown(
          center + scale * side,
          H * (rand() * 0.17 - 0.045),
          scale * (0.055 + rand() * 0.092),
          5 + rand() * 2
        );
    }
    // 根元の苔と倒木
    for (let x = 0; x < W; x++) {
      const side = (x - center) / scale;
      const top = 0.78 - Math.min(0.86, Math.abs(side)) * 0.22 + 0.06 * fbm(x / 32, 3);
      for (
        let y = Math.round(top * H);
        y < 0.82 * H && Math.abs(side) > 0.21 + noise(y / 12, 3) * 0.07;
        y++
      ) {
        const value = fbm(x / 13, y / 6) * 5 + noise(x, y) * 2;
        base[y * W + x] = moss(2 + value + 5 * clamp(1 - (y / H - top) * 18));
      }
      if (side < -0.13 && side > -0.56) {
        const ridge = Math.round((0.842 + 0.19 * side + 0.012 * noise(x / 18, 2)) * H);
        for (let y = ridge; y < ridge + 0.056 * scale; y++) {
          const down = (y - ridge) / (0.056 * scale),
            grain = fbm(x / 28, (y - 0.2 * x) / 3);
          base[y * W + x] = down < 0.21 + grain * 0.35 ? moss(7 + grain * 6) : bark(5 - down * 5 + grain * 4);
        }
      }
    }
    // シダの葉
    for (let plant = 0; plant < 48; plant++) {
      const root = rand() * W,
        foot = (0.76 + rand() * 0.29) * H;
      if (Math.abs(root - center) < 0.14 * scale) continue;
      for (let leaf = 0; leaf < 9; leaf++) {
        const width = (rand() - 0.5) * scale * 0.21,
          length = scale * (0.032 + rand() * 0.092);
        const value = rand() * 4 + noise(root / 20, foot / 13);
        for (let i = 0; i < length; i++) {
          const step = i / length,
            x = root + width * step,
            y = foot - length * step * (1.58 - step * 0.96);
          const size = Math.sin(step * Math.PI) * length * 0.13;
          dot(x, y, moss(value + step * 4));
          if (i % 3 === 0)
            for (let offset = -size; offset <= size; offset++) {
              const tilt = width / length;
              dot(
                x + offset * (1 - step) + Math.abs(offset) * tilt * 0.4,
                y + offset * tilt * 0.65 - Math.abs(offset) * 0.45,
                moss(value + step * 4 + rand())
              );
            }
        }
      }
    }
    for (let i = 0; i < 18; i++) {
      const x = Math.floor(rand() * W),
        y = Math.floor((0.15 + rand() * 0.7) * H);
      if (light[y * W + x]! > 1.1) dot(x, y, 39);
    }
    return (t, tone) => {
      const drift = 8 + 8 * Math.sin(t * 0.092),
        shift = Math.floor(drift),
        fraction = drift - shift,
        beam = 1 + 0.11 * Math.sin(t * 0.46),
        wind = Math.sin(t * 0.85);
      for (let i = 0; i < base.length; i++) {
        const color = base[i]!;
        if (color <= 15) {
          const remaining = W - 1 - (i % W),
            index = i + Math.min(shift, remaining),
            next = shift < remaining ? index + 1 : index;
          tone[i] = mist(
            color +
              clamp(0.74 - Math.abs(i / W / H - 0.54) * 3.55) * (9 - color) +
              light[i]! * beam +
              (fog[index]! * (1 - fraction) + fog[next]! * fraction) * 1.5
          );
        } else if (color < 29 && breeze[i]! > 0) {
          const neighbor = base[i + clamp(wind > 0 ? 1 : -1, -(i % W), W - 1 - (i % W))]!;
          tone[i] =
            neighbor >= 16 && neighbor < 29
              ? color + (neighbor - color) * clamp(Math.abs(wind) * breeze[i]! * 0.62)
              : color;
        } else tone[i] = color;
      }
    };
  }
};
