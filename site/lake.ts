// 背景。アプリと同じドット絵にすりガラスをかけ、カーソルのまわりと、押したところから広がる波紋だけ透かす
import { lake } from "../app/renderer/shell/scenes/lake";
import { createArt, type Ask, type Shot } from "./art";
import ArtWorker from "./art.worker?worker";
import glass from "./glass.frag?raw";

const FPS = 15; // 絵の動き。ガラスは画面と同じ速さで動かす
const MAX_DOTS = 42e4;
const WAVES = 5;
const WAVE_MS = 4200;

type Rgb = [r: number, g: number, b: number];
interface Look {
  palette: string;
  mist: Rgb;
  mistiness: number;
  veil: Rgb;
  veiling: number;
  keep: number;
}
const DARK: Look = {
  palette: lake.night,
  mist: [0.58, 0.67, 0.84],
  mistiness: 0.12,
  veil: [0.025, 0.05, 0.12],
  veiling: 0.4,
  keep: 0.5
};
const LIGHT: Look = {
  palette: lake.day,
  mist: [1, 0.99, 0.97],
  mistiness: 0.34,
  veil: [1, 0.99, 0.97],
  veiling: 0.4,
  keep: 0.8
};

const VERTEX = "#version 300 es\nin vec2 at;void main(){gl_Position=vec4(at,0.,1.);}";
// 色の番号を、いまの配色の色にする
const PAINT = `#version 300 es
precision highp float;precision highp int;out vec4 color;uniform sampler2D shot,palette;
void main(){color=texelFetch(palette,ivec2(int(texelFetch(shot,ivec2(gl_FragCoord.xy),0).r*255.+.5),0),0);}`;

function start(cv: HTMLCanvasElement, gl: WebGL2RenderingContext): void {
  function program(fragment: string): WebGLProgram {
    const p = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, fragment]
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(p, shader);
    }
    gl.bindAttribLocation(p, 0, "at");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error("lake: shader failed");
    return p;
  }
  function texture(unit: number, soft: boolean): WebGLTexture {
    const t = gl.createTexture(),
      wrap = soft ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, soft ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, soft ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return t;
  }
  const front = program(glass),
    paint = program(PAINT),
    places = new Map<string, WebGLUniformLocation | null>(),
    at = (name: string): WebGLUniformLocation | null => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(front, name));
      return places.get(name) ?? null;
    };
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const picture = texture(0, true),
    frame = gl.createFramebuffer();
  texture(1, false);
  texture(2, false);
  gl.useProgram(paint);
  gl.uniform1i(gl.getUniformLocation(paint, "shot"), 1);
  gl.uniform1i(gl.getUniformLocation(paint, "palette"), 2);

  const still = matchMedia("(prefers-reduced-motion: reduce)"),
    light = matchMedia("(prefers-color-scheme: light)"),
    reading = document.body.classList.contains("text"),
    pointer = { x: 0.7, y: 0.7 },
    shown = { ...pointer },
    began = performance.now();
  let W = 0,
    H = 0,
    dot = 2,
    next: Shot | null = null, // できあがって、まだ貼っていない絵
    waiting = false,
    ready = false,
    recolor = false,
    touched = false,
    asked = -Infinity,
    last = began,
    time = 20,
    drip = 2.4, // さわっていないとき、次に波紋を出す秒
    frameId = 0,
    waves: { x: number; y: number; from: number }[] = [];

  // 絵の計算は重いので、別のスレッドで行う。使えないときだけ、ここで行う
  let send: (ask: Ask) => void;
  try {
    const worker = new ArtWorker();
    worker.addEventListener("message", (e: MessageEvent<{ W: number; H: number; shot: Shot }>) => {
      waiting = false;
      if (e.data.W === W && e.data.H === H) next = e.data.shot;
      else asked = -Infinity;
      wake();
    });
    send = (ask) => worker.postMessage(ask);
  } catch {
    const art = createArt();
    send = (ask) => {
      next = art(ask);
      waiting = false;
    };
  }

  function look(): void {
    const v = light.matches ? LIGHT : DARK,
      rgba = v.palette
        .split(" ")
        .flatMap((c) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(255));
    gl.activeTexture(gl.TEXTURE2);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      rgba.length / 4,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(rgba)
    );
    gl.useProgram(front);
    gl.uniform3fv(at("mist"), v.mist);
    gl.uniform3fv(at("veil"), v.veil);
    gl.uniform1f(at("mistiness"), v.mistiness);
    gl.uniform1f(at("veiling"), reading ? 0.62 : v.veiling);
    gl.uniform1f(at("keep"), reading ? 1 : v.keep);
    recolor = true;
    wake();
  }
  // 文字のあるところを測る。読むページは、縦に長いので横だけを見る
  function measure(): void {
    const boxes = [...document.querySelectorAll("[data-calm]")].map((e) => e.getBoundingClientRect()),
      left = Math.min(...boxes.map((b) => b.left)),
      right = Math.max(...boxes.map((b) => b.right)),
      top = Math.min(...boxes.map((b) => b.top)),
      bottom = Math.max(...boxes.map((b) => b.bottom)),
      wide = ((right - left) / 2) * (reading ? 1.5 : 1),
      tall = reading ? 1e5 : (bottom - top) / 2;
    gl.useProgram(front);
    gl.uniform4f(at("calm"), (left + right) / 2 / dot, (top + bottom) / 2 / dot, wide / dot, tall / dot);
    wake();
  }
  function size(): void {
    const w = cv.clientWidth,
      h = cv.clientHeight,
      sharp = Math.min(devicePixelRatio || 1, 2);
    if (!w || !h) return;
    cv.width = Math.round(w * sharp);
    cv.height = Math.round(h * sharp);
    dot = Math.max(2, Math.ceil(Math.sqrt((w * h) / MAX_DOTS)));
    if (W !== Math.ceil(w / dot) || H !== Math.ceil(h / dot)) {
      W = Math.ceil(w / dot);
      H = Math.ceil(h / dot);
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, W, H, 0, gl.RED, gl.UNSIGNED_BYTE, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      next = null;
      ready = false;
      asked = -Infinity;
    }
    gl.useProgram(front);
    gl.uniform2f(at("canvas"), cv.width, cv.height);
    gl.uniform2f(at("dots"), W, H);
    gl.uniform2f(at("view"), w / dot, h / dot);
    gl.uniform1f(at("unit"), 2 / dot);
    measure();
  }
  function advance(now: number): void {
    if (next || (recolor && ready)) {
      if (next) {
        gl.activeTexture(gl.TEXTURE1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RED, gl.UNSIGNED_BYTE, next);
      }
      gl.useProgram(paint);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.viewport(0, 0, W, H);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.generateMipmap(gl.TEXTURE_2D);
      next = null;
      recolor = false;
      ready = true;
    }
    if (waiting || now - asked < 1000 / FPS - 3 || (still.matches && asked > 0)) return;
    if (asked > 0) time += Math.min(0.12, (now - asked) / 1000);
    asked = now;
    waiting = true;
    send({ W, H, t: time });
  }
  function draw(now: number): void {
    frameId = 0;
    const seconds = (now - began) / 1000,
      dt = Math.min(0.05, Math.max(0, now - last) / 1000);
    last = now;
    if (!touched && !still.matches) {
      const drift = Math.min(1, dt * 1.5);
      pointer.x += (0.5 + 0.33 * Math.sin(seconds * 0.36 + 1.1) - pointer.x) * drift;
      pointer.y += (0.55 + 0.27 * Math.sin(seconds * 0.53 + 0.9) - pointer.y) * drift;
      if (seconds > drip) {
        splash(pointer.x, pointer.y);
        drip = seconds + 6.5;
      }
    }
    const follow = 1 - Math.exp(-dt * 10);
    shown.x += (pointer.x - shown.x) * follow;
    shown.y += (pointer.y - shown.y) * follow;
    waves = waves.filter((w) => now - w.from < WAVE_MS);
    advance(now);
    if (ready) {
      const w = cv.clientWidth / dot,
        h = cv.clientHeight / dot,
        rings = new Float32Array(WAVES * 4);
      waves.forEach((v, i) => rings.set([v.x * w, v.y * h, (now - v.from) / 1000, 1], i * 4));
      gl.useProgram(front);
      gl.viewport(0, 0, cv.width, cv.height);
      gl.uniform2f(at("pointer"), shown.x * w, shown.y * h);
      gl.uniform1f(at("time"), seconds);
      gl.uniform4fv(at("waves"), rings);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      cv.classList.add("is-on");
    }
    if (!still.matches || touched || !ready) wake();
  }
  function wake(): void {
    if (!frameId && !document.hidden) frameId = requestAnimationFrame(draw);
  }
  function splash(x: number, y: number): void {
    waves = [...waves, { x, y, from: performance.now() }].slice(-WAVES);
  }
  const point = (e: PointerEvent): void => {
    touched = true;
    pointer.x = e.clientX / cv.clientWidth;
    pointer.y = e.clientY / cv.clientHeight;
    wake();
  };
  addEventListener("pointermove", point, { passive: true });
  addEventListener("pointerdown", (e) => {
    point(e);
    if (!still.matches && !(e.target as Element).closest("a")) splash(pointer.x, pointer.y);
  });
  document.documentElement.addEventListener("pointerleave", () => {
    touched = false;
    drip = (performance.now() - began) / 1000 + 3;
  });
  document.addEventListener("visibilitychange", wake);
  light.addEventListener("change", look);
  new ResizeObserver(size).observe(cv);
  void document.fonts.ready.then(measure);
  look();
  size();
}

const cv = document.querySelector<HTMLCanvasElement>("#lake"),
  gl = cv?.getContext("webgl2", { antialias: false, alpha: false });
if (cv && gl) start(cv, gl);
