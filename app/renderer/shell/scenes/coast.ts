import { clamp, mix, profile, ramp, type Scene } from "./paint";

const sky = ramp(0, 8),
  cloud = ramp(8, 5),
  stone = ramp(13, 11),
  grass = ramp(24, 5),
  sea = ramp(29, 11);

// 左右の端からの距離と、岩の上端。奥から順に重ねる
const rocks = [
  { right: true, base: 0.44, line: [0, 0.23, 0.12, 0.26, 0.15, 0.32, 0.28, 0.35, 0.31, 0.41, 0.42, 0.46] },
  { right: false, base: 0.49, line: [0, 0.23, 0.2, 0.28, 0.24, 0.29, 0.25, 0.35, 0.31, 0.39, 0.33, 0.51] },
  {
    right: true,
    base: 0.515,
    line: [
      0.18, 0.56, 0.21, 0.44, 0.217, 0.35, 0.239, 0.33, 0.24, 0.248, 0.256, 0.188, 0.281, 0.18, 0.293, 0.215,
      0.298, 0.28, 0.302, 0.37, 0.324, 0.41, 0.35, 0.56
    ]
  },
  {
    right: false,
    base: 0.55,
    line: [
      0.22, 0.6, 0.25, 0.43, 0.268, 0.39, 0.276, 0.289, 0.29, 0.276, 0.306, 0.321, 0.314, 0.46, 0.35, 0.56
    ]
  },
  {
    right: false,
    base: 0.635,
    line: [
      0, 0.105, 0.061, 0.112, 0.096, 0.14, 0.103, 0.206, 0.157, 0.26, 0.168, 0.41, 0.192, 0.44, 0.2, 0.54,
      0.26, 0.65
    ]
  },
  {
    right: true,
    base: 0.695,
    line: [
      0, 0.065, 0.058, 0.09, 0.075, 0.15, 0.107, 0.162, 0.121, 0.37, 0.157, 0.4, 0.16, 0.54, 0.19, 0.61, 0.28,
      0.72
    ]
  },
  { right: false, base: 0.81, line: [0, 0.55, 0.089, 0.6, 0.13, 0.67, 0.19, 0.67, 0.215, 0.76, 0.31, 0.84] },
  { right: true, base: 0.9, line: [0, 0.62, 0.06, 0.68, 0.086, 0.76, 0.16, 0.78, 0.22, 0.88, 0.29, 0.91] },
  {
    right: false,
    base: 0.943,
    line: [0.177, 1, 0.23, 0.855, 0.267, 0.848, 0.31, 0.827, 0.367, 0.842, 0.395, 0.9, 0.42, 0.97]
  },
  {
    right: true,
    base: 1.15,
    line: [0.24, 1.2, 0.3, 0.98, 0.41, 0.958, 0.435, 0.933, 0.51, 0.96, 0.57, 1.17]
  },
  { right: false, base: 1.15, line: [0, 0.79, 0.17, 0.83, 0.19, 0.89, 0.32, 0.91, 0.38, 1.04, 0.5, 1.15] },
  { right: true, base: 1.12, line: [0, 0.84, 0.16, 0.91, 0.25, 0.93, 0.31, 1.03, 0.46, 1.15] }
];

export const coast: Scene = {
  day: "6a9db9 84b2c9 a1c9d6 bfdadb dbe5db f6e9cf ffd9ae f9b77b 99afbe b6c6cb d9dcd6 f5e8d6 fff4dc 142933 213943 324955 485c65 64747b 869094 998777 b69a7d d2b391 e9cda8 ffe8c3 304d44 496553 70835b 9ea565 cbc880 123947 1d4d5b 286374 367b87 4c9397 65a9a6 83bdb7 a2ceca c2dfd9 dfede5 fff5de",
  night:
    "101b35 192946 253c5a 385471 556e87 928594 d69078 f19b60 273851 344861 4a6079 696b81 a17c86 071321 0b1b2c 12263c 1c334b 28425d 3a516a 404c64 53586d 706478 927888 b9928b 0e2233 182e42 213950 334960 51576a 091727 102139 182f4a 213e5d 2e4e6e 3b5c7a 4b6b87 5b7b96 7291a8 96a9ba c3c6ca",
  paint({ W, H, rand, fbm }) {
    const horizon = Math.round(0.408 * H),
      scale = Math.min(W, H),
      layer = () => new Float32Array(W * H),
      air = layer(),
      land = layer(),
      spray = layer(),
      reflection = layer(),
      foam = layer().fill(H),
      wave = layer(),
      ripple = layer(),
      swell = layer(),
      lace = layer(),
      clouds = new Float32Array(W * horizon * 2);
    for (let y = 0; y < horizon; y++)
      for (let x = 0; x < W * 2; x++) {
        const height = y / H,
          along = (x / H) * 4,
          up = height * 12,
          density = fbm(along, up) + Math.max(0.19 - Math.abs(height - 0.26) * 4.4, 0.24 - height * 4);
        if (x < W)
          air[y * W + x] = sky(
            0.4 + height * 11 + 2.5 * Math.exp(-((x / W - 0.72) ** 2 * 26 + (height - 0.41) ** 2 * 120))
          );
        if (density > 0)
          clouds[y * 2 * W + x] = clamp(
            3.9 - 3 * density + fbm(along + 0.18, up - 0.23) - height * 2,
            0.2,
            4
          );
      }
    rocks.forEach(({ right, base, line }, index) => {
      // 岩の縦の割れ目と斜めの地層を重ね、右上の光を受ける面を拾う
      const far = index < 2,
        wet = index >= 6,
        width = Math.min(W, Math.ceil(scale * (line[line.length - 2]! + 0.05)));
      for (let step = 0; step < width; step++) {
        const x = right ? W - 1 - step : step,
          along = step / scale,
          foot = base - 0.073 * along + 0.014 * fbm(along * 16, index + 30),
          rim = fbm(along * 24, index) * 0.023,
          top = profile(along, line) + rim;

        for (let y = Math.max(0, Math.floor((top - 0.06) * H)); y < foot * H && y < H; y++) {
          const height = y / H,
            i = y * W + x,
            grain = rand() - 0.5,
            split = fbm(x / 19, height * 13 + index),
            beds = height * 64 + (x / H) * 0.26 * 64 + split * 0.55,
            strata = fbm(x / 47, beds) + 0.065 * Math.sin(beds * 4 + split),
            edge =
              profile(along + 0.008 * split + 0.004 * strata, line) +
              rim +
              0.009 * split +
              0.008 * strata +
              0.004 * grain;
          if (height < edge) continue;
          const depth = height - edge,
            ridge = x / 13 + height * 2 + strata * 0.48 + split * 0.54,
            face = fbm(ridge, index + height * 11),
            sun = clamp((face - fbm(ridge + 0.22, index + height * 11)) * 6 + 0.19 + strata * 0.55),
            light = face * 1.7 + strata * 2.6 + grain * 1.15,
            ledge = clamp(1 - depth * (wet ? 38 : 85));
          land[i] = far
            ? cloud(0.15 + height * 0.9 + light * 0.11)
            : wet
              ? stone(0.46 + light * 0.74 + ledge * 5.2 + sun * 1.25)
              : index >= 4 && depth < 0.034 + split * 0.06 && top < 0.39
                ? grass(2 + light + sun)
                : stone(
                    (index < 4 ? 3 : 1.8) +
                      light +
                      sun * 4.7 +
                      ledge * 2 -
                      clamp((height - foot + 0.075) * 16) * 2
                  );
          if (y >= horizon) {
            spray[i] = clamp(1 - (foot - height) * 37 + strata * 0.48 + grain * 0.58);
            if (height > foot - 0.012) foam[i] = 0;
          }
        }
      }
    });
    // 岩からの距離。波は横に広がり、奥行き方向には縮んで見える
    for (const direction of [1, -1]) {
      for (
        let i = direction > 0 ? horizon * W : land.length - 1;
        i >= horizon * W && i < land.length;
        i += direction
      ) {
        foam[i] = Math.min(
          foam[i]!,
          i % W === 0 || i % W === W - 1 ? H : 1 + (foam[i - direction] ?? H),
          2.7 + (foam[i - W * direction] ?? H)
        );
      }
    }
    for (let y = horizon; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x,
          depth = (y - horizon) / H,
          along = x / H;
        ripple[i] = fbm(along * 14, depth * 140);
        swell[i] = fbm(along * 6, depth * 21);
        lace[i] = Math.abs(fbm(along * 29 + 2 * swell[i]!, depth * 48 + 1.4 * ripple[i]!));
        const reflected = clamp(Math.round(x + H * 0.044 * ripple[i]!), 0, W - 1);
        if (!land[i] && land[(horizon - Math.floor((y - horizon) * 0.54)) * W + reflected])
          reflection[i] = -clamp(1 - depth * 2.4) * 1.5;
        wave[i] = Math.log(1 + depth * 9) * 17 + 2 * Math.sin(along * 6 + depth * 14) + 1.4 * swell[i]!;
      }
    return (t, out) => {
      const drift = (1 - Math.cos(t * 0.012 + 0.19)) * W * 0.48,
        shift = Math.floor(drift),
        phase = t * 0.91;
      for (let y = 0; y < horizon; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x,
            offset = y * 2 * W + x + shift,
            shade = mix(clouds[offset]!, clouds[offset + 1]!, drift - shift);
          out[i] =
            land[i] || ((drift - shift < 0.5 ? clouds[offset] : clouds[offset + 1]) ? cloud(shade) : air[i]!);
        }
      for (let i = horizon * W; i < out.length; i++) {
        if (land[i]) {
          const splash = spray[i]! + 0.34 * Math.sin(phase + swell[i]! * 2 + 0.7);
          out[i] = splash > 0.8 ? sea(6 + (splash - 0.8) * 8) : land[i]!;
          continue;
        }
        const depth = (i / W - horizon) / H,
          chop = ripple[i]!,
          wind = swell[i]!,
          crest = Math.sin(wave[i]! - phase),
          wash = foam[i]! / H,
          run = Math.sin(phase + wind * 1.5),
          surf = clamp(1.14 - wash * 19 + run * 0.24 + chop * 0.92 + wind * 0.42),
          breaker =
            clamp((crest - 0.89 + chop * 0.45 + wind * 0.4 + (0.23 - lace[i]!) * 0.85) * 3) *
            clamp(depth * 6);
        out[i] = sea(
          4.55 -
            depth * 3 +
            reflection[i]! +
            chop * 2 +
            wind * 2 +
            crest * 0.68 +
            Math.max(
              surf,
              breaker,
              clamp((0.235 - lace[i]!) * 6) * clamp(depth * 3 - 0.38 + run * 0.21 - wash * 3)
            ) *
              5.6
        );
      }
    };
  }
};
