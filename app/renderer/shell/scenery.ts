// はじめての練習の、右のカードの後ろの景色。1本の木の一生を、ページを進めながら見せる。最後の大きな木は、準備の画面でも続けて使う
// - 場所はずっと同じ丘。鳥が落とした種が芽を出し、雨・日の光・花・鳥・森・冬を越えて、大きな木になる
// - 橙は、この木の命だけ（種・芽・花・つぼみ・葉）。はじめは小さく、最後は画面いっぱいになる
// - 木は右のふちに立つ。カードが真ん中にあっても隠れず、育つと枝がカードの上を越える
// - 大小の四角だけで描く：何もないところは大きな四角、ふちは細かい四角（Octree の名前の由来と同じ分け方）
// - 操作に合わせて景色も動く：選ぶと双葉の片方が開く・止めると雨が止まる・隠すと雲がどく・話すと葉がざわめく・急ぎにすると木が伸びる
// - ページが変わると、四角が1つずつめくれるように、次の景色に変わる
import { must } from "./dom";

const FPS = 30;
// 点が何か（番号）
type Kind = number;
// 葉のかたまりの1つ
type Clump = [x: number, y: number, r: number];
// 小さな四角を1つ重ねる。a：濃さ、h：橙の多さ、op：透け具合
type Dot = (x: number, y: number, size: number, a: number, h: number, op?: number) => void;
type Tones = Partial<Record<Kind, [light: number, dark: number]>>;
// 操作に合わせて、0〜1（流れは増え続ける）でなめらかに動く値
type Moves = { flow: number; cover: number; loud: number; grow: number; sel: number; bud: number };
interface Env {
  W: number;
  H: number;
  t: number;
  now: number;
  st: Moves;
  still: boolean;
  dark: boolean;
}
interface View {
  // 地面の下に土を出す
  soil?: boolean;
  at: (x: number, y: number) => Kind;
  sky: (x: number, y: number) => [a: number, h: number];
  over?: (dot: Dot) => void;
  tone?: Tones;
}

const hash = (a: number, b = 0): number => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
const { sin, cos, abs, floor, min, max, sqrt, hypot } = Math;
type Rgb = [r: number, g: number, b: number];
const rgb = (s: string): Rgb => {
  const [r = 0, g = 0, b = 0] = (s.match(/[\d.]+/g) || []).map(Number);
  return [r, g, b];
};
const wrap = (v: number, n: number): number => ((v % n) + n) % n;

// 雲：下が平らで、上がもこもこ。左右に流れる
const cloud = (
  x: number,
  y: number,
  W: number,
  t: number,
  x0: number,
  by: number,
  w: number,
  h: number,
  v: number
): boolean => {
  if (y > by || y < by - h) return false;
  const f = (x - (wrap(x0 + t * v, W + w * 2) - w)) / w;
  return abs(f) < 1 && y > by - h * sqrt(1 - f * f) * (0.66 + 0.34 * cos(f * 8 + x0));
};

// ---------- みんなで使う形 ----------
// 点が何か（番号）
const SKY = 0,
  SUN = 1,
  CLOUD = 2,
  DARK = 3,
  FAR = 4,
  HILL = 5,
  FIELD = 6,
  SOIL = 7,
  WOOD = 8,
  LEAF = 9,
  SHADE = 10,
  LIFE = 11,
  TREES = 12,
  TREES2 = 13,
  SNOW = 14;
// 番号ごとの濃さ [ライト, ダーク]。0 は地の色、1 は文字の色。負の数は、地よりも明るく（ライト）・暗く（ダーク）
const TONE: Tones = {
  1: [-0.06, 0.5],
  2: [-0.05, 0.17],
  3: [0.3, 0.24],
  4: [0.12, 0.14],
  5: [0.19, 0.1],
  6: [0.31, 0.055],
  7: [0.5, -0.045],
  8: [0.68, 0.42],
  9: [0.23, 0.25],
  10: [0.37, 0.165],
  12: [0.16, 0.15],
  13: [0.23, 0.11],
  14: [-0.04, 0.62],
  15: [0.78, 0.74]
};

// 立つ場所：カード（幅424）の右の、空いているところの真ん中
const placeX = (W: number): number => W - max(34, (W - 424) / 4);
const groundY = (x: number, W: number, H: number): number =>
  H * (0.875 - 0.022 * cos(((x - placeX(W)) / W) * 4)) + 3 * sin(x * 0.03);
// 後ろの山と丘と地面。どのページも同じ。当たらなければ -1
function land(x: number, y: number, W: number, H: number, soil = false): number {
  const g = groundY(x, W, H);
  if (y > g) return soil && y > g + 14 ? SOIL : FIELD;
  if (y > H * (0.8 + 0.028 * sin(x * 0.011 + 1))) return HILL;
  if (y > H * (0.68 - 0.075 * sin(x * 0.0125 + 0.9) - 0.03 * sin(x * 0.034) - 0.01 * sin(x * 0.11)))
    return FAR;
  return -1;
}
// 葉のかたまり。o：橙の多さ（0〜3）。当たらなければ -1
function crown(x: number, y: number, B: Clump[], o: number): number {
  for (const [a, b, r] of B)
    if ((x - a) ** 2 + ((y - b) * 1.1) ** 2 < r * r) {
      const n = sin(x * 0.045 + 1) + sin(y * 0.055 + x * 0.02) + sin(x * 0.11 - y * 0.08) * 0.6;
      return n > 2.4 - o ? LIFE : n > 0.1 ? LEAF : SHADE;
    }
  return -1;
}
const trunk = (x: number, y: number, x0: number, gy: number, top: number, w: number, bend = 0): boolean => {
  if (y > gy + 4 || y < top) return false;
  const k = (gy - y) / (gy - top);
  return abs(x - x0 - bend * k * k) < lerp(w, w * 0.45, k) + max(0, 0.12 - k) * w * 7;
};
type Sprite = string[];
const BIRDS: [up: Sprite, level: Sprite, down: Sprite] = [
  ["XX......XX", ".XXX..XXX.", "..XXXXXX..", "....XXX...", ".....X...."],
  ["..........", ".XXX..XXX.", "XXXXXXXXXX", "....XXX...", ".....X...."],
  ["..........", "..XX..XX..", ".XXXXXXXX.", "XX..XXX.XX", "X....X...X"]
];
const PERCH: [closed: Sprite, singing: Sprite] = [
  ["....XXX..", "...XXXXXX", "X..XXXXX.", "XXXXXXXX.", ".XXXXXX..", "...X.X..."],
  ["....XXX.X", "...XXXXX.", "X..XXXXXX", "XXXXXXXX.", ".XXXXXX..", "...X.X..."]
];
const sprite = (
  dot: Dot,
  rows: Sprite,
  x: number,
  y: number,
  s: number,
  a: number,
  h = 0,
  flip = false
): void =>
  rows.forEach((row, j) =>
    [...row].forEach((c, k) => {
      if (c === "X") dot(x + (flip ? row.length - 1 - k : k) * s, y + j * s, s, a, h);
    })
  );
const fly = (dot: Dot, x: number, y: number, s: number, t: number, a: number): void => {
  const w = sin(t * 4.4);
  sprite(dot, BIRDS[w > 0.35 ? 0 : w > -0.35 ? 1 : 2], x - 5 * s, y - 2 * s, s, a);
};

// 冬の枝：幹から太い枝が3本。そこから左右交互に小枝が出て、先は少し上を向く。4px ごとのます目に描いておく（2：雪が積もる太さ）
interface Bare {
  at: (x: number, y: number) => number;
  tips: [x: number, y: number][];
}
function branches(W: number, H: number): Bare {
  const gw = Math.ceil(W / 4) + 2,
    gh = Math.ceil(H / 4) + 2,
    M = new Uint8Array(gw * gh),
    tips: Bare["tips"] = [],
    x0 = placeX(W),
    gy = groundY(x0, W, H);
  const limb = (x: number, y: number, a: number, len: number, w: number, d: number, up: number): void => {
    const gap = d ? 34 : 58;
    let side = d % 2 ? 1 : -1;
    for (let k = 0; k < len; k += 2) {
      a += (-Math.PI / 2 - a) * up;
      x += cos(a) * 2;
      y += sin(a) * 2;
      const q = k / len,
        r = max(3, lerp(w, w * 0.4, q));
      for (let i = floor((x - r) / 4); i <= (x + r) / 4; i++)
        for (let j = floor((y - r) / 4); j <= (y + r) / 4; j++)
          if (i >= 0 && j >= 0 && i < gw && j < gh) M[j * gw + i] = max(M[j * gw + i] ?? 0, r > 4.4 ? 2 : 1);
      if (d < 2 && k > gap * 0.7 && k % gap < 2 && q < 0.9) {
        limb(
          x,
          y,
          a + side * (0.72 - d * 0.1),
          (d ? 34 : 74) * (1.1 - q * 0.45) * (H / 560),
          max(3, r * 0.6),
          d + 1,
          0.006
        );
        side = -side;
      }
    }
    tips.push([x, y]);
  };
  const ty = H * 0.43;
  for (let y = ty; y < gy + 4; y += 2) {
    const k = (gy - y) / (gy - ty),
      w = lerp(17, 11, k) + max(0, 0.1 - k) * 110;
    for (let i = floor((x0 - w) / 4); i <= (x0 + w) / 4; i++)
      if (i >= 0 && i < gw) M[floor(y / 4) * gw + i] = 2;
  }
  limb(x0, ty + 8, -2.62, W * 0.74, 9, 0, 0.0012);
  limb(x0, ty + 4, -2.05, H * 0.47, 8, 0, 0.0015);
  limb(x0, ty + 6, -1.2, H * 0.42, 8, 0, 0.002);
  const at = (x: number, y: number): number => {
    const i = floor(x / 4),
      j = floor(y / 4);
    return i >= 0 && j >= 0 && i < gw && j < gh ? (M[j * gw + i] ?? 0) : 0;
  };
  return { at, tips: tips.filter(([x, y]) => x > 6 && y > 6 && x < W - 6) };
}
let cache: (Bare & { W: number; H: number }) | null = null;
const bare = (W: number, H: number): Bare => {
  if (!cache || cache.W !== W || cache.H !== H) cache = { W, H, ...branches(W, H) };
  return cache;
};

// 景色：env → { at(x, y)：その点が何か（番号）, sky：空の濃さと橙, over：上に重ねる小さなもの, tone：この景色だけ変えたい濃さ }
export type SceneryName =
  "seed" | "sprout" | "rain" | "clear" | "bloom" | "song" | "forest" | "winter" | "elder";
const SCENES: Record<SceneryName, (env: Env) => View> = {
  // 1 届く：鳥が運んできた種が、丘に落ちる
  seed({ W, H, t, now, still, dark }) {
    const x0 = placeX(W),
      gy = groundY(x0, W, H),
      q = still ? 2.1 : now % 17,
      bx = lerp(-40, x0, min(q, 3) / 3) + max(0, q - 3) * 95,
      by = H * 0.11 + sin(q * 1.5) * 8;
    const f = min(1, max(0, (q - 3) / 1.5)),
      sy = q < 3 ? by + 20 : lerp(by + 20, gy + 26, f * f);
    return {
      soil: true,
      at: (x, y) => {
        const l = land(x, y, W, H, true);
        if (l >= 0) return l;
        return cloud(x, y, W, t, W * 0.32, H * 0.2, W * 0.2, H * 0.075, 3) ||
          cloud(x, y, W, t, W * 1.12, H * 0.115, W * 0.17, H * 0.06, 2)
          ? CLOUD
          : SKY;
      },
      sky: (_x, y) => [dark ? 0.03 + (y / H) * 0.05 : 0.055 - (y / H) * 0.02, 0.02 + 0.16 * (y / H) ** 1.5],
      over: (dot) => {
        if (q < 11) fly(dot, bx, by, 5, t, 0.74);
        const p = f >= 1 ? 1 + 0.12 * sin(t * 2.2) : 1,
          r = 13 * p,
          sx = q < 3 ? bx + 4 : x0;
        dot(sx - r / 2, sy - r / 2, r, 0, 1);
        dot(sx - r / 2 + 3, sy - r / 2 - 5, r - 6, 0, 0.85);
      }
    };
  },

  // 2 決める：双葉が出る。選んだほうの葉が開く
  sprout({ W, H, t, now, still, st, dark }) {
    const x0 = placeX(W),
      gy = groundY(x0, W, H),
      k = still ? 1 : min(1, now / 1.3),
      up = k * (2 - k),
      h = H * 0.155 * up,
      sw = sin(t * 1.1) * 3,
      ty = gy - h;
    const leaf = (x: number, y: number, d: number, open: number): boolean => {
      const L = lerp(26, 38, open) * up,
        a = d * (x - x0 - sw),
        u = a / L;
      if (u < 0 || u > 1) return false;
      const mid = ty - sin(u * 1.5) * lerp(11, 23, open) * up;
      return abs(y - mid) < sin(Math.PI * u ** 0.75) * lerp(6, 13, open) * up;
    };
    const sx = W * 0.17,
      sy = H * 0.105,
      R = H * 0.082;
    return {
      at(x, y) {
        if (leaf(x, y, -1, 1 - st.sel) || leaf(x, y, 1, st.sel)) return LIFE;
        if (y > ty && y < gy + 2 && abs(x - x0 - (sw * (gy - y)) / h) < 3.6) return LIFE;
        const l = land(x, y, W, H, true);
        if (l >= 0) return l;
        return hypot(x - sx, y - sy) < R
          ? SUN
          : cloud(x, y, W, t, W * 0.98, H * 0.16, W * 0.2, H * 0.07, 3)
            ? CLOUD
            : SKY;
      },
      sky: (x, y) => [
        dark
          ? 0.03 + (y / H) * 0.07 + 0.1 * max(0, 1 - hypot(x - sx, y - sy) / (R * 3))
          : 0.07 - 0.02 * (y / H),
        0.34 * max(0, 1 - hypot(x - sx, y - sy) / (R * 5.4)) ** 1.5
      ]
    };
  },

  // 3 止める：雨を受けて、苗になる。止めると、雨粒も止まる
  rain({ W, H, t, st, dark }) {
    const x0 = placeX(W),
      gy = groundY(x0, W, H),
      h = H * 0.3,
      f = st.flow,
      sw = sin(f * 1.3) * 5;
    const L = Array.from({ length: 7 }, (_, i): [x: number, y: number, side: number, len: number] => {
      const k = 0.32 + i * 0.112,
        d = i % 2 ? -1 : 1;
      return [x0 + sw * k * k + d * 2, gy - h * k, d, (i === 6 ? 24 : 34) - i * 1.5];
    });
    return {
      at(x, y) {
        for (const [a, b, d, len] of L) {
          const u = (d * (x - a)) / len;
          if (u > 0 && u < 1 && abs(y - (b - sin(u * 2.2) * 9)) < sin(Math.PI * u ** 0.8) * 8) return LIFE;
        }
        if (y > gy - h && y < gy + 2) {
          const k = (gy - y) / h;
          if (abs(x - x0 - sw * k * k) < lerp(5, 3.4, k)) return WOOD;
        }
        const l = land(x, y, W, H);
        if (l >= 0) return l === FIELD && abs(y - H * 0.93) < 7 && abs(x - W * 0.32) < W * 0.15 ? CLOUD : l;
        const e = y - H * 0.12 - 15 * abs(sin(x * 0.019 + t * 0.05)) - 8 * abs(sin(x * 0.05 - 1));
        return e < 0 ? (e < -H * 0.055 - 8 * sin(x * 0.03) ? DARK : TREES2) : SKY;
      },
      sky: (_x, y) => [dark ? 0.03 + (y / H) * 0.05 : 0.13 - (y / H) * 0.05, 0],
      over: (dot) => {
        for (let i = 0; i < 74; i++) {
          const v = 0.55 + hash(i, 5) * 0.35,
            q = wrap(f * v + hash(i, 1), 1),
            y = lerp(H * 0.12, H * 0.97, q),
            x = wrap(hash(i, 2) * (W + 60) - (y - H * 0.12) * 0.12, W + 60) - 20;
          for (let j = 0; j < 3; j++)
            dot(
              x + j * 0.9,
              y - j * 6,
              4.6,
              dark ? 0.6 : 0.62,
              0,
              (0.75 - j * 0.22) * min(1, (y - H * 0.12) / 30)
            );
        }
      }
    };
  },

  // 4 隠す：じゃまな雲をどけると、日が差す
  clear({ W, H, t, st, dark }) {
    const x0 = placeX(W),
      gy = groundY(x0, W, H),
      c = st.cover,
      top = H * lerp(0.47, 0.4, c),
      sw = sin(t * 0.8) * 4,
      sx = W * 0.6,
      sy = H * 0.135,
      R = H * 0.088;
    const B: Clump[] = [
      [x0 + sw, top, H * lerp(0.075, 0.095, c)],
      [x0 - H * 0.055 + sw * 0.8, top + H * 0.055, H * 0.06],
      [x0 + H * 0.05 + sw * 0.8, top + H * 0.06, H * 0.058]
    ];
    const puff = (x: number, y: number, a: number, b: number, w: number, h: number): boolean =>
      ((x - a) / w) ** 2 + ((y - b) / h) ** 2 < 1;
    const heap = (x: number, y: number, a: number, b: number, k: number): boolean =>
      puff(x, y, a, b, 118 * k, 34 * k) ||
      puff(x, y, a - 48 * k, b - 20 * k, 48 * k, 36 * k) ||
      puff(x, y, a + 22 * k, b - 30 * k, 58 * k, 42 * k) ||
      puff(x, y, a + 82 * k, b - 6 * k, 46 * k, 26 * k);
    const d = c * W * 0.62,
      k = H / 560;
    return {
      at(x, y) {
        const cr = crown(x, y, B, 1.5 + c * 0.6);
        if (cr >= 0) return cr;
        if (trunk(x, y, x0, gy, top + 10, 7, sw)) return WOOD;
        if (heap(x, y, W * 0.68 + d * 0.9 + sin(t * 0.3) * 4, H * 0.2, k)) return DARK;
        if (heap(x, y, W * 0.38 - d + sin(t * 0.25) * 5, H * 0.155, k * 1.12)) return TREES2;
        const l = land(x, y, W, H);
        if (l >= 0) return l;
        if (hypot(x - sx, y - sy) < R) return SUN;
        // 日の光のすじ
        const a = Math.atan2(y - sy, x - sx);
        return c > 0.4 && y > sy && wrap(a * 5.2 + 0.4, 1) < 0.34 ? CLOUD : SKY;
      },
      tone: { [CLOUD]: [0.015, 0.13] },
      sky: (x, y) => [
        dark ? 0.03 + (y / H) * 0.06 : lerp(0.17, 0.075, c) - (y / H) * 0.05,
        0.36 * c * max(0, 1 - hypot(x - sx, y - sy) / (R * 5)) ** 1.5
      ]
    };
  },

  // 5 送る：花が咲いて、風が花びらを運ぶ
  bloom({ W, H, t, dark }) {
    const x0 = placeX(W),
      gy = groundY(x0, W, H),
      sw = sin(t * 0.9) * 5,
      u = H / 560;
    const B = (
      [
        [0, 150, 60],
        [-58, 178, 46],
        [44, 180, 52],
        [-30, 112, 50],
        [32, 106, 46],
        [-92, 138, 34],
        [-10, 212, 44]
      ] satisfies Clump[]
    ).map(([a, b, r], i): Clump => [x0 + a * u + sw * (1 - b / 300) + sin(t * 0.7 + i) * 2, b * u, r * u]);
    return {
      at(x, y) {
        const cr = crown(x, y, B, 2.35);
        if (cr >= 0) return cr;
        if (trunk(x, y, x0, gy, H * 0.3, 10, sw * 0.5)) return WOOD;
        const l = land(x, y, W, H);
        if (l >= 0) return l;
        return cloud(x, y, W, t, W * 0.32, H * 0.17, W * 0.24, H * 0.08, 7) ||
          cloud(x, y, W, t, W * 1.0, H * 0.08, W * 0.18, H * 0.05, 5)
          ? CLOUD
          : SKY;
      },
      tone: { [LEAF]: [0.13, 0.36], [SHADE]: [0.24, 0.27] },
      sky: (_x, y) => [dark ? 0.03 + (y / H) * 0.07 : 0.06 - (y / H) * 0.02, 0.03 + 0.05 * (y / H)],
      over: (dot) => {
        for (let i = 0; i < 26; i++) {
          const q = wrap(t * (0.055 + hash(i, 6) * 0.03) + hash(i, 1), 1),
            x = x0 - 40 - q * (W + 40),
            y = H * (0.12 + hash(i, 2) * 0.32) + q * H * 0.5 * hash(i, 3) + sin(t * 1.6 + i * 2 + q * 9) * 15;
          dot(x, y, i % 3 ? 7 : 9, 0, i % 4 ? 0.95 : 0.6, min(1, sin(Math.PI * q) * 2.4));
        }
      }
    };
  },

  // 6 話す：鳥が来て、歌う。話しているあいだ、葉がざわめく
  song({ W, H, t, st, dark }) {
    const x0 = placeX(W),
      gy = groundY(x0, W, H),
      L = st.loud,
      sw = sin(t * (0.8 + L * 2.4)) * (4 + L * 11),
      u = H / 560;
    const B = (
      [
        [4, 120, 76],
        [(x0 * -1) / u + (W * 0.13) / u, 82, 34],
        [(x0 * -1) / u + (W * 0.19) / u, 112, 25],
        [-74, 96, 62],
        [-66, 172, 50],
        [54, 170, 64],
        [40, 60, 60],
        [-134, 62, 44],
        [-14, 44, 58],
        [-10, 228, 50],
        [44, 244, 40]
      ] satisfies Clump[]
    ).map(([a, b, r], i): Clump => [
      x0 + a * u + sw * (1 - b / 420) + sin(t * (0.7 + L * 3) + i * 1.3) * (2 + L * 6),
      b * u + cos(t * (0.6 + L * 3) + i) * (1 + L * 4),
      r * u
    ]);
    const by = H * 0.185,
      brY = (x: number): number =>
        by - ((x0 - x) / W) * H * 0.045 + 5 * sin((x - x0) * 0.021) + sw * 0.3 * ((x0 - x) / W);
    return {
      at(x, y) {
        const cr = crown(x, y, B, 1.15);
        if (cr >= 0) return cr;
        if (trunk(x, y, x0, gy, H * 0.3, 14, sw * 0.4)) return WOOD;
        if (x > W * 0.2 && x < x0 && abs(y - brY(x)) < lerp(3.8, 9, (x - W * 0.2) / (x0 - W * 0.2)))
          return WOOD;
        for (const [lx, d] of [
          [0.24, -1],
          [0.33, 1],
          [0.44, -1],
          [0.55, 1]
        ] as const) {
          const dx = x - W * lx,
            dy = (y - brY(x)) * d;
          if (dy > 0 && dy < 17 && abs(dx - dy * 0.7) < sin((dy / 17) * Math.PI) * 8)
            return d > 0 ? LEAF : LIFE;
        }
        const l = land(x, y, W, H);
        if (l >= 0) return l;
        return cloud(x, y, W, t, W * 0.2, H * 0.3, W * 0.2, H * 0.07, 3) ? CLOUD : SKY;
      },
      sky: (_x, y) => [dark ? 0.03 + (y / H) * 0.07 : 0.06 - (y / H) * 0.025, 0.02],
      over: (dot) => {
        (
          [
            [0.29, false],
            [0.4, true],
            [0.51, false]
          ] as const
        ).forEach(([k, fl], i) => {
          const x = W * k,
            hop = abs(sin(t * (1.1 + L * 5) + i * 1.9)) ** 6 * (3 + L * 11),
            sing = sin(t * (2 + L * 9) + i * 2) > 0.1 ? 1 : 0;
          sprite(dot, PERCH[sing], x - 20, brY(x) - 29 - hop, 4.6, dark ? 0.76 : 0.8, 0, fl);
        });
        // 歌：四角の音が上がっていく
        for (let i = 0; i < 9; i++) {
          const q = wrap(t * 0.34 + i / 9, 1);
          dot(
            W * ([0.27, 0.42, 0.52][i % 3] ?? 0) - 12 + sin(q * 7 + i) * 9 - q * 16,
            brY(W * 0.4) - 34 - q * H * 0.085,
            6 - q * 2,
            0.7,
            0,
            (1 - q) * (0.25 + L * 0.75)
          );
        }
      }
    };
  },

  // 7 急ぎを上に：森の中から、1本だけぐんと伸びる
  forest({ W, H, t, st, dark }) {
    const x0 = placeX(W),
      gy = groundY(x0, W, H),
      g = st.grow,
      sw = sin(t * 0.7) * 3,
      u = H / 560,
      y0 = lerp(H * 0.335, H * 0.17, g),
      k = lerp(0.62, 1.12, g) * u;
    const B = (
      [
        [0, 0, 78],
        [-70, 26, 54],
        [58, 24, 58],
        [-38, -52, 54],
        [34, -54, 52],
        [-6, 66, 60]
      ] satisfies Clump[]
    ).map(([a, b, r], i): Clump => [x0 - 6 + a * k + sw + sin(t * 0.6 + i) * 2, y0 + b * k, r * k]);
    const T = Array.from(
      { length: 12 },
      (_, i): [x: number, y: number, r: number, near: number, sway: number] => [
        W * (i / 10.5) + (hash(i, 3) - 0.5) * 22,
        H * (0.255 + hash(i, 4) * 0.075 + (i % 2) * 0.05),
        H * (0.082 + hash(i, 5) * 0.022),
        i % 2,
        sin(t * 0.5 + i * 2) * 2
      ]
    ).sort((a, b) => a[3] - b[3]);
    return {
      at(x, y) {
        const cr = crown(x, y, B, 1.45 + g * 0.35);
        if (cr >= 0) return cr;
        if (trunk(x, y, x0, gy, y0 + 30, 13)) return WOOD;
        if (y < H * 0.56)
          for (const [a, b, r, m, v] of T)
            if (((x - a - v) / r) ** 2 + ((y - b) / (r * 1.35)) ** 2 < 1) return m ? TREES : TREES2;
        if (y > groundY(x, W, H)) return FIELD;
        for (const [a, b, , m] of T) if (y > b && abs(x - a) < 6) return m ? HILL : DARK;
        if (y > H * 0.45) return FAR;
        return cloud(x, y, W, t, W * 0.3, H * 0.12, W * 0.22, H * 0.065, 3) ? CLOUD : SKY;
      },
      sky: (_x, y) => [dark ? 0.03 + (y / H) * 0.05 : 0.055 - (y / H) * 0.02, 0.02],
      tone: { [FAR]: [0.1, 0.06], [DARK]: [0.4, 0.2] }
    };
  },

  // 8 相談する：冬の夜。葉は落ちても、枝の先につぼみがある。聞くと、つぼみが増える
  winter({ W, H, t, st, dark }) {
    const B = bare(W, H),
      mx = W * 0.15,
      my = H * 0.13,
      R = H * 0.075;
    return {
      at(x, y) {
        const b = B.at(x, y);
        if (b) return b === 2 && y < H * 0.42 && !B.at(x, y - 9) ? SNOW : WOOD;
        const l = land(x, y, W, H);
        if (l >= 0) return l === FIELD ? SNOW : l;
        return hypot(x - mx, y - my) < R ? SUN : SKY;
      },
      sky: (x, y) => {
        const g = 0.16 * max(0, 1 - hypot(x - mx, y - my) / (R * 4));
        return dark ? [-0.03 + (y / H) * 0.09 + g * 0.6, 0] : [0.68 - (y / H) * 0.3 - g, 0];
      },
      tone: {
        [SUN]: [0.02, 0.66],
        [WOOD]: [0.9, 0.36],
        [SNOW]: [0.06, 0.5],
        [FAR]: [0.36, 0.17],
        [HILL]: [0.2, 0.26]
      },
      over: (dot) => {
        B.tips.forEach(([x, y], i) => {
          const on = i % 3 === 0 ? 1 : st.bud;
          if (on > 0.02)
            dot(x - 5, y - 5, 10 * (0.6 + 0.4 * on), 0, 1, on * (0.72 + 0.28 * sin(t * 1.5 + i * 1.7)));
        });
        for (let i = 0; i < 64; i++) {
          const q = wrap(t * (0.035 + hash(i, 4) * 0.03) + hash(i, 1), 1);
          dot(
            wrap(hash(i, 2) * W + sin(t * 0.7 + i) * 14 - q * 40, W),
            q * H * 0.95,
            i % 4 ? 4 : 6,
            dark ? 0.85 : -0.04,
            0,
            0.85
          );
        }
      }
    };
  },

  // 9 できた：大きな木。鳥がまた種を運び、足もとには次の芽
  elder({ W, H, t, now, still, dark }) {
    const x0 = placeX(W),
      gy = groundY(x0, W, H),
      u = H / 560,
      w = W / 575,
      wide = max(u, lerp(u, w, 0.45)),
      sx = W * 0.075,
      sg = groundY(sx, W, H),
      k = still ? 1 : min(1, max(0, (now - 1.2) / 1.6)),
      sh = 34 * k;
    const B = (
      [
        [-10, 150, 96],
        [-96, 92, 92],
        [-196, 74, 86],
        [-290, 82, 82],
        [-384, 96, 80],
        [-462, 132, 70],
        [-498, 190, 44],
        [56, 96, 90],
        [54, 214, 70],
        [-60, 14, 90],
        [-250, 8, 90],
        [-430, 30, 84],
        [-18, 238, 46]
      ] satisfies Clump[]
    ).map(([a, b, r], i): Clump => [x0 + a * w + sin(t * 0.5 + i) * 2.5, b * u, r * wide]);
    return {
      at(x, y) {
        const cr = crown(x, y, B, 1.08);
        if (cr >= 0) return cr;
        if (trunk(x, y, x0, gy, H * 0.3, 23)) return WOOD;
        // 太い枝：葉の下を左へ
        const by = H * 0.335 - (x0 - x) * 0.16;
        if (x < x0 && x > W * 0.6 && abs(y - by) < 8) return WOOD;
        if (k > 0) {
          const a = abs(x - sx),
            q = a / (22 * k);
          if (q < 1 && abs(y - (sg - sh - sin(q * 1.9) * 9)) < sin(Math.PI * q ** 0.75) * 8 * k) return LIFE;
          if (a < 3.6 && y > sg - sh && y < sg + 2) return LIFE;
        }
        const l = land(x, y, W, H);
        if (l >= 0) return l;
        return cloud(x, y, W, t, W * 0.05, H * 0.56, W * 0.16, H * 0.06, 2) ? CLOUD : SKY;
      },
      sky: (_x, y) => [dark ? 0.045 : 0.05, 0.04 + 0.2 * (y / H)],
      over: (dot) => {
        for (let i = 0; i < 12; i++) {
          const q = wrap(t * 0.05 + hash(i, 7), 1),
            x = W * hash(i, 3) + sin(t * 0.9 + i) * 16;
          dot(
            x,
            lerp(H * 0.24, H * 0.95, q),
            i % 3 ? 7 : 9,
            i % 2 ? 0.34 : 0,
            i % 2 ? 0 : 0.9,
            min(1, sin(Math.PI * q) * 2)
          );
        }
        const q = still ? 0.12 : wrap(now * 0.055, 1),
          bx = lerp(x0 - 60, -60, q * 1.4),
          by = H * 0.9 - sin(q * 1.4 * Math.PI) * H * 0.02 + sin(t * 1.5) * 4;
        if (q < 0.75) {
          fly(dot, bx, by, 4, t, 0.75);
          dot(bx - 4, by + 13, 8, 0, 1);
        }
      }
    };
  }
};

// first：はじめに出しておく景色
// 景色に伝える、いまの操作
export interface SceneryState {
  hold?: boolean;
  cover?: boolean;
  loud?: boolean;
  grow?: boolean;
  sel?: boolean;
  bud?: boolean;
}
export interface Scenery {
  show: (on: boolean) => void;
  set: (name: SceneryName, s?: SceneryState) => void;
}
export function mountScenery(host: HTMLElement, first: SceneryName = "seed"): Scenery {
  const cv = document.createElement("canvas"),
    c = must(cv.getContext("2d"), "2d context");
  cv.setAttribute("aria-hidden", "true");
  cv.style.cssText = "display:block;width:100%;height:100%";
  host.append(cv);
  let W = 0,
    H = 0,
    on = false,
    raf = 0,
    last = 0,
    dt = 1,
    frame = 0,
    fg: Rgb = [28, 27, 25],
    bg: Rgb = [244, 244, 243],
    cur = first,
    prev: SceneryName | null = null,
    turn = 1,
    want: SceneryState = {},
    since = performance.now();
  const acc: Rgb = [232, 131, 58],
    t0 = performance.now(),
    st: Moves = { flow: 0, cover: 0, loud: 0, grow: 0, sel: 0, bud: 0 };
  const still = (): boolean =>
    document.documentElement.dataset.motion === "on" ||
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  function size(): void {
    // 広い画面では絵ごと大きくする（四角の数が増えず、重くならない）
    const d = min(2, window.devicePixelRatio || 1),
      w = host.clientWidth,
      h = host.clientHeight,
      k = max(1, Math.round(sqrt((w * h) / 62e4) * 4) / 4);
    W = w / k;
    H = h / k;
    cv.width = w * d;
    cv.height = h * d;
    c.setTransform(d * k, 0, 0, d * k, 0, 0);
  }
  function colors(): void {
    fg = rgb(getComputedStyle(host).color);
    c.fillStyle = getComputedStyle(must(host.parentElement, "scenery parent")).backgroundColor;
    c.fillRect(0, 0, 2, 2);
    const [r = 0, g = 0, b = 0] = c.getImageData(0, 0, 1, 1).data;
    bg = [r, g, b];
  }
  const col = (a: number, h: number, op = 1): string =>
    `rgba(${([0, 1, 2] as const).map((i) => Math.round(max(0, min(255, lerp(lerp(bg[i], fg[i], a), acc[i], h))))).join()},${op})`;
  function draw(now: number): void {
    if (!W || !H) return;
    if (frame++ % 20 === 0) colors();
    const near = (k: keyof Moves, to: number, v: number): void => {
      st[k] = still() ? to : lerp(st[k], to, min(1, v * dt));
    };
    near("cover", want.cover ? 1 : 0, 0.05);
    near("loud", want.loud ? 1 : 0, 0.12);
    near("grow", want.grow ? 1 : 0, 0.07);
    near("sel", want.sel ? 1 : 0, 0.16);
    near("bud", want.bud ? 1 : 0, 0.05);
    if (!want.hold && !still()) st.flow += dt / 30;
    turn = still() ? 1 : min(1, turn + dt * 0.045);
    const env: Env = {
        W,
        H,
        t: still() ? 20 : (now - t0) / 1000 + 20,
        now: still() ? 0 : (now - since) / 1000,
        st,
        still: still(),
        dark: fg[0] > 128
      },
      A = SCENES[cur](env),
      Z = prev && turn < 1 ? SCENES[prev](env) : null;
    c.clearRect(0, 0, W, H);
    const cell = (S: View, x: number, y: number, s: number): void => {
      if (x > W || y > H) return;
      const q = s / 8,
        k = S.at(x + q, y + q);
      let same = 0;
      const n = new Map<Kind, number>();
      for (let i = 1; i < 8; i += 2)
        for (let j = 1; j < 8; j += 2) {
          const v = S.at(x + i * q, y + j * q);
          n.set(v, (n.get(v) || 0) + 1);
          if (v === k) same++;
        }
      if (s > 8 && (same < 16 || (s > 32 && hash(x, y) > 0.55))) {
        const h = s / 2;
        cell(S, x, y, h);
        cell(S, x + h, y, h);
        cell(S, x, y + h, h);
        cell(S, x + h, y + h, h);
        return;
      }
      let top = k,
        m = 0;
      n.forEach((v, i) => {
        if (v > m) {
          m = v;
          top = i;
        }
      });
      const u = S.tone?.[top] || TONE[top],
        d = env.dark ? 1 : 0,
        [a, h] =
          top === SKY
            ? S.sky(x + s / 2, y + s / 2)
            : top === LIFE
              ? ([0, 0.9] as const)
              : ([u?.[d] ?? 0, 0] as const),
        z = hash(x + 1, y) - 0.5,
        e = max(1, min(2.4, s * 0.06));
      c.fillStyle = col(a + z * 0.028, h > 0.5 ? h + z * 0.16 : h);
      c.fillRect(x + e / 2, y + e / 2, s - e, s - e);
    };
    for (let y = 0; y < H; y += 64)
      for (let x = 0; x < W; x += 64)
        cell(Z && turn < 0.12 + 0.6 * ((x / W + y / H) / 2) + 0.25 * hash(x, y + 3) ? Z : A, x, y, 64);
    if (!Z)
      A.over?.((x, y, s, a, h, op = 1) => {
        c.fillStyle = col(a, h, op);
        c.fillRect(x, y, s - 0.6, s - 0.6);
      });
  }
  function tick(now: number): void {
    raf = 0;
    if (!on) return;
    if (now - last >= 1000 / FPS - 4) {
      dt = min(3, (now - last) / 33);
      last = now;
      draw(now);
    }
    if (!still()) raf = requestAnimationFrame(tick);
  }
  const start = (): void => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (on)
      raf = requestAnimationFrame((n) => {
        last = n - 100;
        tick(n);
      });
  };
  new ResizeObserver(() => {
    size();
    draw(performance.now());
  }).observe(host);
  return {
    show(v) {
      on = v;
      host.hidden = !v;
      if (v) {
        since = performance.now();
        size();
      }
      start();
    },
    // name：景色。s：{ hold：止める, cover：雲をどける, loud：話している, grow：伸びる, sel：選んだほう, bud：つぼみを増やす }
    set(name, s = {}) {
      want = s;
      if (name !== cur) {
        prev = cur;
        cur = name;
        turn = 0;
        since = performance.now();
      }
      if (still()) start();
    }
  };
}
