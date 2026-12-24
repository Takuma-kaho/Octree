// はじめての練習と、準備の画面の後ろの景色。ページごとに違う、1枚の風景をとても細かいドットで描く（UIデザイン規範 2-5）
// - 1ドットは 2px。広い画面では大きくして、重くならないようにする
// - 景色は scenes/ に1つずつ。ここは、色を付ける・動かす・次の景色にドットで溶けるように変える、だけを受け持つ
import { must } from "./dom";
import { dither, fbm, mix, noise, random, type Draw, type Scene } from "./scenes/paint";

const FPS = 20;
const DISSOLVE = 0.7; // 次の景色に変わりきるまでの秒
const MAX_DOTS = 42e4;

export interface Scenery {
  show: (on: boolean) => void;
  set: (scene: Scene) => void;
  // 次に出す景色を、手の空いたときに作っておく
  prepare: (scene: Scene) => void;
}
type Rgb = [r: number, g: number, b: number];
const colors = (list: string): Rgb[] =>
  list.split(" ").map((c) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)) as Rgb);

export function mountScenery(host: HTMLElement, first: Scene): Scenery {
  const cv = document.createElement("canvas"),
    c = must(cv.getContext("2d", { alpha: false }), "2d context");
  cv.setAttribute("aria-hidden", "true");
  cv.style.cssText = "display:block;width:100%;height:100%;image-rendering:pixelated";
  host.append(cv);
  let W = 0,
    H = 0,
    on = false,
    raf = 0,
    last = 0,
    time = 20,
    dark = 0,
    turn = 1,
    cur = first,
    waiting = 0,
    image = c.createImageData(1, 1),
    pixels = new Uint32Array(1),
    before = new Uint32Array(1),
    tone = new Float32Array(1),
    grain: Float32Array = new Float32Array(1),
    made = new Map<Scene, Draw>();
  const still = (): boolean =>
    document.documentElement.dataset.motion === "on" ||
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  // 暗い画面かどうかは、文字の色で見る
  const isDark = (): boolean => Number(/\d+/.exec(getComputedStyle(host).color)?.[0] ?? 0) > 128;

  function size(): void {
    const w = host.clientWidth,
      h = host.clientHeight,
      dot = Math.max(2, Math.ceil(Math.sqrt((w * h) / MAX_DOTS)));
    if (!w || !h || (W === Math.ceil(w / dot) && H === Math.ceil(h / dot))) return;
    W = cv.width = Math.ceil(w / dot);
    H = cv.height = Math.ceil(h / dot);
    image = c.createImageData(W, H);
    pixels = new Uint32Array(image.data.buffer);
    before = new Uint32Array(W * H);
    tone = new Float32Array(W * H);
    grain = dither(W, H);
    made = new Map();
    turn = 1;
  }
  function make(scene: Scene): Draw {
    let draw = made.get(scene);
    if (!draw) {
      draw = scene.paint({ W, H, rand: random(38), noise, fbm });
      made.set(scene, draw);
      // 持っておくのは、前・いま・次の3枚まで
      for (const old of made.keys()) if (made.size > 3 && old !== cur) made.delete(old);
    }
    return draw;
  }
  function draw(dt: number): void {
    if (!W || !H) return;
    if (!still()) time += dt;
    const to = isDark() ? 1 : 0;
    dark = still() || dt === 0 ? to : mix(dark, to, Math.min(1, dt * 6));
    if (Math.abs(dark - to) < 0.01) dark = to;
    turn = still() ? 1 : Math.min(1, turn + dt / DISSOLVE);
    make(cur)(time, tone);
    const night = colors(cur.night),
      palette = Uint32Array.from(colors(cur.day), (day, i) => {
        const [r = 0, g = 0, b = 0] = day.map((v, j) => Math.round(mix(v, night[i]?.[j] ?? v, dark)));
        return 0xff000000 | (b << 16) | (g << 8) | r;
      });
    for (let i = 0; i < tone.length; i++)
      pixels[i] = turn < 1 && grain[i]! > turn ? before[i]! : palette[Math.floor(tone[i]! + grain[i]!)]!;
    c.putImageData(image, 0, 0);
  }
  function tick(now: number): void {
    raf = 0;
    if (!on) return;
    if (now - last >= 1000 / FPS - 4) {
      draw(Math.min(0.15, (now - last) / 1000));
      last = now;
    }
    if (!still()) raf = requestAnimationFrame(tick);
  }
  const start = (): void => {
    if (raf) cancelAnimationFrame(raf);
    raf = on ? requestAnimationFrame(tick) : 0;
  };
  new ResizeObserver(() => {
    if (!on) return;
    size();
    draw(0);
  }).observe(host);
  return {
    show(v) {
      on = v;
      host.hidden = !v;
      clearTimeout(waiting);
      if (v) {
        size();
        draw(0);
      } else made = new Map();
      start();
    },
    set(scene) {
      if (scene === cur) return;
      before.set(pixels);
      cur = scene;
      turn = 0;
      if (on && still()) draw(0);
    },
    prepare(scene) {
      clearTimeout(waiting);
      waiting = window.setTimeout(() => {
        if (on && W) make(scene);
      }, 900);
    }
  };
}
