// 会話の「考え中」。球面の点が回転しながら散り、同じ球に戻る。
import { must } from "./dom";
import { isStill, prefs } from "./prefs";
import { clamp, random } from "./scenes/paint";

const SIZE = 24;
const SCALE = 4; // 小さな点の輪郭がちらつかないよう、4倍で描いて表示時に縮める
const RES = SIZE * SCALE;
const PERIOD = 4250;
const REST = 2450; // 散る前の球
const { sin, cos, PI } = Math;
const rand = random(7409);
const COUNT = 96;
// 高さを等間隔に取り、黄金角ずつ回して球面に並べる。点ごとの軌道は毎周同じ。
const dots = Array.from({ length: COUNT }, (_, i) => ({
  height: (2 * i + 1) / COUNT - 1,
  angle: i * PI * (3 - Math.sqrt(5)),
  delay: rand() - 0.5,
  travel: rand(),
  drift: rand() - 0.5
}));

export const chatLoader = `<canvas is="chat-burst" width="${RES}" height="${RES}" role="status" aria-label="Thinking"></canvas>`;

// 暗い画面で手前の点だけに重ねる、淡い光。
function makeHalo(): HTMLCanvasElement {
  const halo = document.createElement("canvas");
  halo.width = halo.height = RES;
  const ctx = must(halo.getContext("2d"), "2d context");
  const mid = RES / 2;
  const light = ctx.createRadialGradient(mid, mid, 0, mid, mid, mid);
  light.addColorStop(0, "rgba(238,243,255,.26)");
  light.addColorStop(0.27, "rgba(238,243,255,.11)");
  light.addColorStop(0.58, "rgba(238,243,255,.027)");
  light.addColorStop(1, "rgba(238,243,255,0)");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, RES, RES);
  return halo;
}

function draw(ctx: CanvasRenderingContext2D, ms: number, halo: HTMLCanvasElement | null): void {
  ctx.setTransform(SCALE, 0, 0, SCALE, RES / 2, RES / 2);
  ctx.clearRect(-SIZE / 2, -SIZE / 2, SIZE, SIZE);
  ctx.fillStyle = halo ? "#fafbff" : "#151413";
  const phase = 2 * PI * ((ms % PERIOD) / PERIOD) - 0.18;
  const pitch = 0.25 * sin(phase),
    roll = 0.35 * sin(phase + 0.6);
  const cp = cos(pitch),
    sp = sin(pitch),
    cr = cos(roll),
    sr = sin(roll);
  const spin = phase + 0.38 * sin(phase);
  for (const { height, angle, delay, travel, drift } of dots) {
    // 少し縮んでから、点ごとに時差をつけて広がる。
    const local = phase + 0.39 * height + 0.66 * delay;
    const spread = (0.5 + 0.5 * cos(local)) ** 2.7;
    const pull = (0.5 + 0.5 * cos(local + 1.68)) ** 11;
    const radius = 0.98 - 0.173 * pull + (0.75 * travel ** 1.65 - 0.411) * spread;
    const azimuth = angle + spin + spread * (0.45 + travel * 1.28 + drift * 0.4);
    const h = height + spread * (1 - height * height) * 0.48 * delay;
    const ring = radius * Math.sqrt(1 - h * h);
    const x = ring * sin(azimuth),
      y = radius * h,
      z = ring * cos(azimuth);

    // 奥行きに合わせて点の大きさと濃さを変える。
    const v = cp * y - sp * z;
    const d = sp * y + cp * z;
    const k = 1 / (1 - d * 0.098);
    const depth = clamp((d + 0.47) / 1.47);
    const cx = ((x * cr - v * sr) * k * SIZE) / 2.78;
    const cy = (-(x * sr + v * cr) * k * SIZE) / 2.78;
    const r = (0.58 + 0.434 * depth) * k * (1 - 0.1428 * spread * travel);
    const alpha = clamp((0.18 + 0.87 * depth ** 1.15) * (1.03 + spread * (0.08 + 0.34 * travel)));
    if (halo && alpha > 0.68) {
      const span = r * 3.35,
        t = (alpha - 0.68) / 0.32;
      ctx.globalAlpha = t * t * (3 - 2 * t) * 0.55;
      ctx.drawImage(halo, cx - span, cy - span, 2 * span, 2 * span);
    }
    ctx.globalAlpha = halo ? 0.026 + 0.974 * alpha ** 0.924 : alpha;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 2 * PI);
    ctx.fill();
  }
}

// スレッドと右の相談が両方見えていても、1枚だけ描いて共有する。
export function initChatLoader(): () => void {
  const visible = new Set<HTMLCanvasElement>();
  const night = matchMedia("(prefers-color-scheme: dark)");
  let halo: HTMLCanvasElement | undefined;
  let dark = false,
    frame = 0;
  function paint(ms: number): void {
    let first: HTMLCanvasElement | undefined;
    for (const canvas of visible) {
      const ctx = must(canvas.getContext("2d"), "2d context");
      if (!first) {
        draw(ctx, ms, dark ? (halo ??= makeHalo()) : null);
        first = canvas;
      } else {
        ctx.resetTransform();
        ctx.globalAlpha = 1;
        ctx.clearRect(0, 0, RES, RES);
        ctx.drawImage(first, 0, 0);
      }
    }
  }
  function tick(now: number): void {
    // 文の入れ替えや画面の描き直しでも、同じ時計で続ける。
    paint(now);
    frame = requestAnimationFrame(tick);
  }
  function sync(): void {
    cancelAnimationFrame(frame);
    if (!visible.size || document.hidden) return;
    const { theme } = prefs();
    dark = theme === "dark" || (theme === "system" && night.matches);
    const still = isStill();
    paint(still ? REST : performance.now());
    if (!still) frame = requestAnimationFrame(tick);
  }
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!(target instanceof HTMLCanvasElement)) continue;
      if (isIntersecting && target.isConnected) visible.add(target);
      else visible.delete(target);
    }
    sync();
  });
  customElements.define(
    "chat-burst",
    class extends HTMLCanvasElement {
      connectedCallback(): void {
        // 交差判定を待たず、描き直した最初のフレームから表示する。
        visible.add(this);
        sync();
        observer.observe(this);
      }
      disconnectedCallback(): void {
        observer.unobserve(this);
        if (visible.delete(this)) sync();
      }
    },
    { extends: "canvas" }
  );
  document.addEventListener("visibilitychange", sync);
  night.addEventListener("change", sync);
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", sync);
  return sync;
}
