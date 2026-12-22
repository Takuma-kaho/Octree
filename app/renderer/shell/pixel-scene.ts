// New thread の飾り：ドット絵の森が少しだけ動く（設定の Appearance でオン・オフ）
// - 下の帯に出す。帯の端はうっすら消して、中身の邪魔をしない
// - 木は文字の色を薄くして描く（モノトーン。ライト・ダークどちらでもなじむ）。蛍だけ橙
// - 1秒に10回だけ描く。画面を離れたら止める。動きを減らす設定では、止めた1枚だけ
import { keysOf, must } from "./dom";

const PX = 3; // 1ドットの大きさ（CSS の px）
const FPS = 10;

// 毎回同じ並びになる乱数（開くたびに景色が変わらないように）
function rand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rgb = [r: number, g: number, b: number];
function rgb(v: string): Rgb {
  v = v.trim();
  if (v.startsWith("#")) {
    let h = v.slice(1);
    if (h.length === 3) h = [...h].map((c) => c + c).join("");
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = v.match(/[\d.]+/g);
  if (!m) return [128, 128, 128];
  const [r = 0, g = 0, b = 0] = m.map(Number);
  return [r, g, b];
}

// ---------- 景色 ----------
// 景色：band（top | bottom）、rows（帯の高さ。ドットの数）、make(W, H, r) で並びを作り、draw(g, t) で1枚描く
interface Forest {
  trees: { layer: number; x: number; h: number }[];
  flies: { x: number; y: number; p1: number; p2: number; p3: number; sp: number }[];
}
interface Pen {
  W: number;
  H: number;
  s: Forest;
  acc: Rgb;
  glow: Rgb;
  dark: boolean;
  dot: (x: number, y: number, a: number, c?: Rgb) => void;
}
interface Scene {
  band: "top" | "bottom";
  rows: number;
  make: (W: number, H: number, r: () => number) => Forest;
  draw: (g: Pen, t: number) => void;
}
export type SceneName = "forest";
const SCENES: Record<SceneName, Scene> = {
  // 森：奥と手前の針葉樹、ふわふわ光る蛍（橙）
  forest: {
    band: "bottom",
    rows: 70,
    make(W, H, r) {
      const trees: Forest["trees"] = [];
      for (const [layer, minH, maxH, gap] of [
        [0, 12, 22, 6],
        [1, 18, 34, 9]
      ] as const) {
        for (let x = -4; x < W + 8; x += gap + Math.floor(r() * gap))
          trees.push({ layer, x, h: minH + Math.floor(r() * (maxH - minH)) });
      }
      const flies = Array.from({ length: Math.max(10, Math.round(W / 17)) }, () => ({
        x: r() * W,
        y: H * 0.15 + r() * H * 0.55,
        p1: r() * 6.3,
        p2: r() * 6.3,
        p3: r() * 6.3,
        sp: 0.7 + r() * 0.9
      }));
      return { trees, flies };
    },
    draw(g, t) {
      const { W, H, s } = g;
      const pine = (bx: number, h: number, a: number): void => {
        const top = H - 3 - h;
        for (let y = 0; y < h - 2; y++) {
          const tier = y % 6,
            w = Math.floor(y * 0.32) + tier;
          for (let x = -w; x <= w; x++) g.dot(bx + x, top + y, a);
        }
        g.dot(bx, H - 4, a);
        g.dot(bx, H - 5, a);
      };
      // ライトは白地に負けないよう少し濃いめ、ダークは控えめ
      const [far, near] = g.dark ? ([0.045, 0.085] as const) : ([0.11, 0.2] as const);
      for (const tr of s.trees) pine(tr.x, tr.h, tr.layer ? near : far);
      for (let y = H - 3; y < H; y++) for (let x = 0; x < W; x++) g.dot(x, y, near);
      for (const f of s.flies) {
        const x = Math.round(f.x + Math.sin(t * 0.3 * f.sp + f.p1) * 6),
          y = Math.round(f.y + Math.sin(t * 0.5 * f.sp + f.p2) * 3);
        const a = Math.pow(Math.max(0, Math.sin(t * 1.1 * f.sp + f.p3)), 2) * 0.9;
        if (a < 0.03) continue;
        const c = g.glow,
          ring = g.dark ? 0.3 : 0.42;
        g.dot(x, y, a, c);
        g.dot(x - 1, y, a * ring, c);
        g.dot(x + 1, y, a * ring, c);
        g.dot(x, y - 1, a * ring, c);
        g.dot(x, y + 1, a * ring, c);
        if (!g.dark) {
          g.dot(x - 1, y - 1, a * 0.15, c);
          g.dot(x + 1, y - 1, a * 0.15, c);
          g.dot(x - 1, y + 1, a * 0.15, c);
          g.dot(x + 1, y + 1, a * 0.15, c);
        }
      }
    }
  }
};
export const SCENE_NAMES = keysOf(SCENES);

// host の中に絵を描く。返り値：{ set(name), show(on) }
export interface MountedScene {
  set: (name: SceneName) => void;
  show: (on: boolean) => void;
}
export function mountScene(host: HTMLElement, name: SceneName = "forest"): MountedScene {
  const cv = document.createElement("canvas");
  cv.setAttribute("aria-hidden", "true");
  host.append(cv);
  const ctx = must(cv.getContext("2d"), "2d context");
  let scene: Scene | null = null,
    state: Forest = { trees: [], flies: [] },
    W = 0,
    H = 0,
    raf = 0,
    last = 0,
    on = false;
  const t0 = performance.now();
  let fg: Rgb = [128, 128, 128],
    acc: Rgb = [232, 131, 58],
    glow: Rgb = acc,
    dark = false,
    frame = 0;

  const still = (): boolean =>
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.dataset.motion === "on";
  function colors(): void {
    const cs = getComputedStyle(host);
    fg = rgb(cs.getPropertyValue("--fg"));
    acc = rgb(cs.getPropertyValue("--accent"));
    const bg = rgb(cs.getPropertyValue("--card"));
    dark = bg[0] * 0.3 + bg[1] * 0.59 + bg[2] * 0.11 < 128;
    // 蛍は、ライトでは少し濃い橙（白地に負けないように）
    const one = (a: number, b: number, k: number): number => Math.round(a * (1 - k) + b * k);
    const mix = (a: Rgb, b: Rgb, k: number): Rgb => [
      one(a[0], b[0], k),
      one(a[1], b[1], k),
      one(a[2], b[2], k)
    ];
    glow = dark ? acc : mix(acc, fg, 0.18);
  }
  function size(): void {
    if (!scene) return;
    const w = host.clientWidth;
    W = Math.max(1, Math.floor(w / PX));
    H = scene.rows;
    cv.width = W;
    cv.height = H;
    cv.style.width = `${W * PX}px`;
    cv.style.height = `${H * PX}px`;
    state = scene.make(W, H, rand(W * 7 + H));
  }
  // 1枚描く。ライトでは濃い点が目立ちやすいので、少し薄くする
  function draw(t: number): void {
    if (!scene || !W) return;
    if (frame++ % 30 === 0) colors();
    ctx.clearRect(0, 0, W, H);
    const k = dark ? 1 : 0.72;
    const g: Pen = {
      W,
      H,
      s: state,
      acc,
      glow,
      dark,
      dot(x, y, a, c = fg) {
        if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
        ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${Math.min(1, a * (c === fg ? k : 1))})`;
        ctx.fillRect(x, y, 1, 1);
      }
    };
    scene.draw(g, t);
  }
  function tick(now: number): void {
    raf = 0;
    if (!on) return;
    if (now - last >= 1000 / FPS) {
      last = now;
      draw((now - t0) / 1000);
    }
    raf = requestAnimationFrame(tick);
  }
  function start(): void {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (!on || !scene) return;
    if (still()) {
      draw(12);
      return;
    }
    raf = requestAnimationFrame(tick);
  }
  new ResizeObserver(() => {
    size();
    draw((performance.now() - t0) / 1000);
  }).observe(host);

  const api: MountedScene = {
    set(n) {
      scene = SCENES[n];
      host.dataset.band = scene.band;
      host.classList.remove("is-off");
      colors();
      size();
      start();
    },
    show(v) {
      if (on === v) return;
      on = v;
      host.hidden = !v;
      if (v) {
        size();
        start();
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    }
  };
  api.set(name);
  return api;
}
