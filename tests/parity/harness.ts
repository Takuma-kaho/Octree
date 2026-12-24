import { _electron, type ElectronApplication, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { build as viteBuild } from "vite";
import { composeSideBySide, compareRgba, decodePng, type MaskRect } from "./png";
import {
  knownDifferencesForScene,
  PROTOTYPE_CSS,
  withNewCopy,
  type KnownDifference
} from "./known-differences";
import { closeWithTests } from "../orphan";

export const VIEWPORT = { width: 1280, height: 800 } as const;

// 同一 Electron / Chromium・同一倍率・アニメーション停止で比べるため、許容差は極小に保つ
// - channelTolerance=2: RGBA 各チャンネル 2/255 以内の微小な丸め差だけ許す（色の変更は必ず検知）
// - maxDiffPixels=50: 1280x800（1,024,000px）の約 0.005%。半ピクセル境界のアンチエイリアス揺れ（約26px）だけ吸収し、
//   小さな点・ボタン色変更・文字変更・2pxずれは確実に検知する
export const PIXEL_TOLERANCE = {
  channelTolerance: 2,
  maxDiffPixels: 50
} as const;

// 要素位置の許容差（1px までの端数丸めのみ許容し、2px 以上の余白・配置ずれを検知する）
export const GEOMETRY_TOLERANCE_PX = 1;

// macOS のウィンドウボタン領域（左上 trafficLightPosition: {x:14, y:13} 付近、サイドバー開閉ボタンの手前まで）
export const WINDOW_BUTTONS_MASK: MaskRect = {
  x: 0,
  y: 0,
  width: 78,
  height: 38,
  label: "macOS window controls"
};

// 見比べる見た目と言語。何も指定しなければ、ライトの日本語
// 例：PARITY_THEME=dark pnpm test:parity / PARITY_LANG=en pnpm test:parity
const THEME = process.env["PARITY_THEME"] === "dark" ? "dark" : "light";
const LANG = process.env["PARITY_LANG"] || "ja";

const REPORT_DIR = resolve("test-results/parity", `${THEME}-${LANG}`);
const FIXED_EPOCH_MS = Date.parse("2026-12-22T03:00:00.000Z"); // 2026-12-22 12:00 JST

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2"
};

export type BuiltPrototype = {
  outDir: string;
  url: string;
  close: () => Promise<void>;
};

let sharedPrototype: Promise<BuiltPrototype> | null = null;

// prototype/ を一時フォルダへビルドし、ローカル HTTP サーバーで配信する
export function ensurePrototypeBuilt(): Promise<BuiltPrototype> {
  if (!sharedPrototype) {
    sharedPrototype = buildAndServePrototype();
  }
  return sharedPrototype;
}

export async function disposeSharedPrototype(): Promise<void> {
  if (!sharedPrototype) return;
  const built = await sharedPrototype;
  sharedPrototype = null;
  await built.close();
}

async function buildAndServePrototype(): Promise<BuiltPrototype> {
  const outDir = mkdtempSync(join(tmpdir(), "octree-proto-build-"));
  await viteBuild({
    root: resolve("prototype"),
    base: "/",
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "new-copy",
        enforce: "pre",
        transform: (code, id) => (id.includes("/prototype/src/") ? withNewCopy(code) : undefined)
      }
    ],
    build: {
      outDir,
      emptyOutDir: true
    }
  });

  const server: Server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const rel = reqUrl.pathname === "/" ? "index.html" : reqUrl.pathname.replace(/^\/+/, "");
    const abs = resolve(outDir, rel);
    if (!abs.startsWith(outDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    try {
      const st = statSync(abs);
      if (!st.isFile()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const data = readFileSync(abs);
      const mime = MIME[extname(abs)] ?? "application/octet-stream";
      res.writeHead(200, { "Content-Type": mime });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  });

  await new Promise<void>((resolveReady) => {
    server.listen(0, "127.0.0.1", () => resolveReady());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("試作品サーバーのポート取得に失敗しました");
  }
  const url = `http://127.0.0.1:${addr.port}/`;

  return {
    outDir,
    url,
    close: async () => {
      await new Promise<void>((done) => server.close(() => done()));
      rmSync(outDir, { recursive: true, force: true });
    }
  };
}

// 画面の時刻・乱数・アニメーション・点滅カーソルを固定する初期化スクリプト
function freezePageScript(fixedEpochMs: number): void {
  const OrigDate = Date;
  class FrozenDate extends OrigDate {
    constructor(...args: Array<number | string | Date>) {
      if (args.length === 0) {
        super(fixedEpochMs);
      } else if (args.length === 1) {
        super(args[0] as number | string | Date);
      } else {
        super(
          Number(args[0]),
          Number(args[1]),
          args[2] !== undefined ? Number(args[2]) : 1,
          args[3] !== undefined ? Number(args[3]) : 0,
          args[4] !== undefined ? Number(args[4]) : 0,
          args[5] !== undefined ? Number(args[5]) : 0,
          args[6] !== undefined ? Number(args[6]) : 0
        );
      }
    }
    static override now(): number {
      return fixedEpochMs;
    }
  }
  Object.defineProperty(globalThis, "Date", { value: FrozenDate, configurable: true, writable: true });

  // performance.now を一定値に固定し、canvas 景色（pixel-scene 等）の時刻差を防ぐ
  try {
    Object.defineProperty(performance, "now", {
      value: () => 12_000,
      configurable: true,
      writable: true
    });
  } catch {
    // 書き換えできない環境では既定のまま進める
  }

  // Math.random を決定的な擬似乱数へ差し替える
  let seed = 0x1a2b3c4d;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // CSS の遷移・アニメーション・入力カーソル点滅を止める
  const injectStyle = (): void => {
    if (document.querySelector("style[data-parity-freeze]")) return;
    const style = document.createElement("style");
    style.dataset["parityFreeze"] = "1";
    style.textContent = [
      "*, *::before, *::after {",
      "  animation-duration: 0s !important;",
      "  animation-delay: 0s !important;",
      "  animation-iteration-count: 1 !important;",
      "  transition-duration: 0s !important;",
      "  transition-delay: 0s !important;",
      "  scroll-behavior: auto !important;",
      "  caret-color: transparent !important;",
      "}"
    ].join("\n");
    (document.head ?? document.documentElement).appendChild(style);
  };
  if (document.documentElement) {
    injectStyle();
  } else {
    document.addEventListener("DOMContentLoaded", injectStyle, { once: true });
  }
}

export type SideInstance = {
  kind: "prototype" | "app";
  electron: ElectronApplication;
  page: Page;
  dataDir: string;
  problems: string[];
  close: () => Promise<void>;
};

// moving：動きを見比べるとき。倍率も動きも変えず、ふつうに開いたときのまま動かす
export type SideOptions = { moving?: boolean };

async function prepareWindow(electron: ElectronApplication, page: Page, moving: boolean): Promise<void> {
  await electron.evaluate(
    ({ BrowserWindow, nativeTheme }, { theme, ...size }) => {
      nativeTheme.themeSource = theme;
      const [win] = BrowserWindow.getAllWindows();
      if (win) {
        win.setContentSize(size.width, size.height);
      }
    },
    { width: VIEWPORT.width, height: VIEWPORT.height, theme: THEME } as const
  );

  await page.emulateMedia({ colorScheme: THEME, reducedMotion: moving ? "no-preference" : "reduce" });
  if (!moving) await page.addInitScript(freezePageScript, FIXED_EPOCH_MS);
  await page.evaluate(() => {
    try {
      localStorage.clear();
    } catch {
      // 読み込み直後で未初期化でも続行する
    }
  });
  await page.reload({ waitUntil: "load" });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

const commonArgs = (moving: boolean): string[] => [
  ...(process.env["CI"] ? ["--no-sandbox"] : []),
  `--lang=${LANG}`,
  // macOS のディスプレイ色プロファイル差で彩度が揺れるのを防ぎ、両側を sRGB に揃える
  ...(moving ? [] : ["--force-device-scale-factor=1", "--force-color-profile=srgb"])
];

export async function launchPrototypeSide({ moving = false }: SideOptions = {}): Promise<SideInstance> {
  const built = await ensurePrototypeBuilt();
  const dataDir = mkdtempSync(join(tmpdir(), "octree-proto-user-"));
  const hostScript = resolve("tests/parity/prototype-host.mjs");
  const electron = await _electron.launch({
    args: [...commonArgs(moving), hostScript],
    env: {
      ...process.env,
      OCTREE_PROTO_URL: built.url,
      OCTREE_PROTO_DATA_DIR: dataDir
    }
  });
  await closeWithTests(electron);
  const page = await electron.firstWindow();
  const problems: string[] = [];
  page.on("pageerror", (err) => problems.push(`prototype pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`prototype console.error: ${msg.text()}`);
  });
  await page.waitForLoadState("domcontentloaded");
  await prepareWindow(electron, page, moving);
  await page.addStyleTag({ content: PROTOTYPE_CSS });

  return {
    kind: "prototype",
    electron,
    page,
    dataDir,
    problems,
    close: async () => {
      await electron.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  };
}

export async function launchAppSide({ moving = false }: SideOptions = {}): Promise<SideInstance> {
  const dataDir = mkdtempSync(join(tmpdir(), "octree-app-parity-"));
  const electron = await _electron.launch({
    args: [...commonArgs(moving), "."],
    env: {
      ...process.env,
      OCTREE_MODE: "demo",
      OCTREE_DATA_DIR: dataDir,
      // 窓の時計と同じ時刻から始めて、「3m」などの見え方をそろえる
      OCTREE_START_TIME: String(FIXED_EPOCH_MS)
    }
  });
  // OS の選ぶ窓は、テストからは押せない。いつも同じ場所を選んだことにする
  await electron.evaluate(({ clipboard, dialog }, dir) => {
    clipboard.writeText = () => Promise.resolve();
    dialog.showOpenDialog = () =>
      Promise.resolve({ canceled: false, filePaths: ["/Users/demo/Developer/notes"] });
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: `${dir}/export.zip` });
  }, dataDir);
  await closeWithTests(electron);
  const page = await electron.firstWindow();
  const problems: string[] = [];
  page.on("pageerror", (err) => problems.push(`app pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`app console.error: ${msg.text()}`);
  });
  await page.waitForLoadState("domcontentloaded");
  await prepareWindow(electron, page, moving);

  return {
    kind: "app",
    electron,
    page,
    dataDir,
    problems,
    close: async () => {
      await electron.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  };
}

export type ParityPair = {
  proto: SideInstance;
  app: SideInstance;
  runBoth: (step: (page: Page) => Promise<void>) => Promise<void>;
  close: () => Promise<void>;
};

// 試作品とアプリを同じ設定で起動し、同じ手順を両側へ流すペアを作る
export async function launchParityPair(options: SideOptions = {}): Promise<ParityPair> {
  const proto = await launchPrototypeSide(options);
  const app = await launchAppSide(options);
  return {
    proto,
    app,
    runBoth: async (step) => {
      await step(proto.page);
      await step(app.page);
    },
    close: async () => {
      await app.close();
      await proto.close();
    }
  };
}

type TextEntry = {
  key: string;
  text: string;
};

type GeomEntry = {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

type DomSnapshot = {
  texts: TextEntry[];
  geoms: GeomEntry[];
  allowedMasks: MaskRect[];
};

// アプリの部品に書いてある値（コード定義書の値と、裏の ID）を、試作品の短い値にそろえてから見比べる
const PROTOTYPE_VALUES: readonly [app: string, prototype: string][] = [
  ['"itm_', '"'],
  ["prj_01", "memo"],
  ["prj_02", "cafe"],
  ["prj_03", "post"],
  ["prj_04", "old"],
  ["claude_code", "cc"],
  ["google_calendar", "gcal"]
];
const normalizeKey = (key: string): string =>
  PROTOTYPE_VALUES.reduce((k, [app, prototype]) => k.replaceAll(app, prototype), key);

// 画面の描画が落ち着くのを待つ
export async function settleFrame(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
}

// 表示中のテキストと主要要素の位置・寸法を採取する（.traffic は macOS 側描画のため除外）
async function captureDomSnapshot(page: Page, allowedSelectors: readonly string[]): Promise<DomSnapshot> {
  return page.evaluate(
    (selectors) => {
      const isVisible = (el: Element, skipKnown = true): boolean => {
        if (el.closest(".traffic")) return false;
        // 意図した差分の範囲は、見比べない（場所は allowedMasks で返す）
        if (skipKnown && selectors.some((s) => el.closest(s))) return false;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0)
          return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0.5 && rect.height > 0.5;
      };

      const describe = (el: Element): string => {
        const tag = el.tagName.toLowerCase();
        if (el.id) return `${tag}#${el.id}`;
        const attrs = [
          "data-id",
          "data-tab",
          "data-src",
          "data-nav",
          "data-st-page",
          "data-tr",
          "data-ntmenu",
          "data-opt",
          "data-row"
        ];
        for (const a of attrs) {
          const v = el.getAttribute(a);
          if (v) return `${tag}[${a}="${v}"]`;
        }
        const cls = [...el.classList].filter((c) => !c.startsWith("is-entering")).slice(0, 2);
        return cls.length ? `${tag}.${cls.join(".")}` : tag;
      };

      const pathOf = (el: Element): string => {
        const parts: string[] = [];
        let cur: Element | null = el;
        let depth = 0;
        while (cur && cur !== document.body && depth < 4) {
          parts.unshift(describe(cur));
          if (cur.id) break;
          cur = cur.parentElement;
          depth++;
        }
        return parts.join(" > ");
      };

      // 可視テキストノードを順に集める
      const texts: Array<{ key: string; text: string }> = [];
      const textCounts = new Map<string, number>();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node: Node | null = walker.nextNode();
      while (node) {
        const raw = node.nodeValue?.replace(/\s+/g, " ").trim() ?? "";
        let parent = node.parentElement;
        // 訳さない印のためだけの包み。文は、包みの外にあるものとして比べる
        if (parent?.matches('span[translate="no"]:not([class], .ibx-group > *)'))
          parent = parent.parentElement;
        if (raw && parent && !parent.closest("script, style, svg, .traffic") && isVisible(parent)) {
          const base = pathOf(parent);
          const n = (textCounts.get(base) ?? 0) + 1;
          textCounts.set(base, n);
          texts.push({ key: n === 1 ? base : `${base}#${n}`, text: raw });
        }
        node = walker.nextNode();
      }

      // 主要 UI 要素の配置と寸法を集める
      const GEOM_SELECTOR = [
        "header.chrome",
        ".page-title",
        ".brand",
        "aside.sidebar",
        "main.main",
        ".ibx-bar",
        ".itm-meta",
        ".itm-dock",
        "h1",
        "h2",
        "h3",
        "button",
        "input",
        "textarea",
        "[role='dialog']",
        "[role='menu']",
        "[role='tab']",
        "[role='option']",
        ".ibx-row",
        ".ibx-group",
        ".ibx-notice",
        ".itm-art",
        ".itm-draft",
        ".itm-toast",
        ".itm-why",
        ".pane-pin",
        ".st-row",
        ".st-card",
        ".st-dlg",
        ".tr-card",
        ".wl-in",
        ".nt-cmp",
        ".nt-tag",
        ".sr-row"
      ].join(", ");

      const geoms: Array<{ key: string; x: number; y: number; w: number; h: number }> = [];
      const geomCounts = new Map<string, number>();
      for (const el of document.querySelectorAll(GEOM_SELECTOR)) {
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        const base = pathOf(el);
        const n = (geomCounts.get(base) ?? 0) + 1;
        geomCounts.set(base, n);
        geoms.push({
          key: n === 1 ? base : `${base}#${n}`,
          x: Math.round(r.left * 10) / 10,
          y: Math.round(r.top * 10) / 10,
          w: Math.round(r.width * 10) / 10,
          h: Math.round(r.height * 10) / 10
        });
      }

      // 既知の意図した差分がある場面だけ、対象セレクタの範囲を返す
      const allowedMasks: Array<{ x: number; y: number; width: number; height: number; label?: string }> = [];
      for (const sel of selectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (!isVisible(el, false)) continue;
          const r = el.getBoundingClientRect();
          allowedMasks.push({
            x: Math.max(0, Math.floor(r.left) - 2),
            y: Math.max(0, Math.floor(r.top) - 2),
            width: Math.ceil(r.width) + 4,
            height: Math.ceil(r.height) + 4,
            label: `known-diff:${sel}`
          });
        }
      }

      return { texts, geoms, allowedMasks };
    },
    [...allowedSelectors]
  );
}

function diffTexts(proto: readonly TextEntry[], app: readonly TextEntry[]): string[] {
  const diffs: string[] = [];
  const max = Math.max(proto.length, app.length);
  for (let i = 0; i < max; i++) {
    const p = proto[i];
    const a = app[i];
    if (!p && a) {
      diffs.push(`+ app のみ [${a.key}]: "${a.text}"`);
    } else if (p && !a) {
      diffs.push(`- prototype のみ [${p.key}]: "${p.text}"`);
    } else if (p && a && (p.key !== a.key || p.text !== a.text)) {
      diffs.push(`≠ [${p.key}] prototype="${p.text}" / app [${a.key}]="${a.text}"`);
    }
    if (diffs.length >= 12) break;
  }
  return diffs;
}

function diffGeoms(proto: readonly GeomEntry[], app: readonly GeomEntry[]): string[] {
  const pMap = new Map(proto.map((g) => [g.key, g]));
  const aMap = new Map(app.map((g) => [g.key, g]));
  const diffs: string[] = [];

  for (const [key, p] of pMap) {
    const a = aMap.get(key);
    if (!a) {
      diffs.push(`- 要素消失 [${key}] (prototype: ${p.x},${p.y} ${p.w}x${p.h})`);
    } else {
      const dx = Math.round((a.x - p.x) * 10) / 10;
      const dy = Math.round((a.y - p.y) * 10) / 10;
      const dw = Math.round((a.w - p.w) * 10) / 10;
      const dh = Math.round((a.h - p.h) * 10) / 10;
      if (
        Math.abs(dx) > GEOMETRY_TOLERANCE_PX ||
        Math.abs(dy) > GEOMETRY_TOLERANCE_PX ||
        Math.abs(dw) > GEOMETRY_TOLERANCE_PX ||
        Math.abs(dh) > GEOMETRY_TOLERANCE_PX
      ) {
        diffs.push(
          `≠ 位置・寸法差 [${key}]: dx=${dx}px, dy=${dy}px, dw=${dw}px, dh=${dh}px (proto=${p.x},${p.y} ${p.w}x${p.h} / app=${a.x},${a.y} ${a.w}x${a.h})`
        );
      }
    }
    if (diffs.length >= 12) break;
  }
  for (const [key, a] of aMap) {
    if (!pMap.has(key)) {
      diffs.push(`+ 要素追加 [${key}] (app: ${a.x},${a.y} ${a.w}x${a.h})`);
      if (diffs.length >= 12) break;
    }
  }
  return diffs;
}

function shouldSavePassingImage(sceneId: string): boolean {
  const env = process.env["PARITY_SAVE_IMAGES"];
  if (!env) return false;
  if (env === "1" || env === "all") return true;
  return env
    .split(",")
    .map((s) => s.trim())
    .includes(sceneId);
}

export type SceneReport = {
  sceneId: string;
  diffPixels: number;
  diffRatio: number;
  maxChannelDelta: number;
  textDiffs: string[];
  geomDiffs: string[];
  imagePath: string | null;
  knownDifferences: readonly KnownDifference[];
};

// 1場面ぶんのピクセル・テキスト・配置をまとめて比較する
export async function assertSceneParity(pair: ParityPair, sceneId: string): Promise<SceneReport> {
  await settleFrame(pair.proto.page);
  await settleFrame(pair.app.page);

  const known = knownDifferencesForScene(sceneId);
  const allowedSelectors = known.flatMap((k) => k.allowedSelectors);

  const [protoDom, appDom] = await Promise.all([
    captureDomSnapshot(pair.proto.page, allowedSelectors),
    captureDomSnapshot(pair.app.page, allowedSelectors).then((dom) => ({
      ...dom,
      texts: dom.texts.map((e) => ({ ...e, key: normalizeKey(e.key) })),
      geoms: dom.geoms.map((e) => ({ ...e, key: normalizeKey(e.key) }))
    }))
  ]);

  const [protoBuf, appBuf] = await Promise.all([
    pair.proto.page.screenshot({ animations: "disabled" }),
    pair.app.page.screenshot({ animations: "disabled" })
  ]);

  const protoPng = decodePng(protoBuf);
  const appPng = decodePng(appBuf);

  const masks: MaskRect[] = [WINDOW_BUTTONS_MASK, ...protoDom.allowedMasks, ...appDom.allowedMasks];
  const pixel = compareRgba(protoPng, appPng, {
    channelTolerance: PIXEL_TOLERANCE.channelTolerance,
    masks
  });

  const textDiffs = diffTexts(protoDom.texts, appDom.texts);
  const geomDiffs = diffGeoms(protoDom.geoms, appDom.geoms);

  const pixelFailed = pixel.diffPixels > PIXEL_TOLERANCE.maxDiffPixels;
  const failed = pixelFailed || textDiffs.length > 0 || geomDiffs.length > 0;

  let imagePath: string | null = null;
  if (failed || shouldSavePassingImage(sceneId)) {
    mkdirSync(REPORT_DIR, { recursive: true });
    const safeName = sceneId.replace(/[^a-zA-Z0-9_-]+/g, "_");
    imagePath = join(REPORT_DIR, `${safeName}.png`);
    const combined = composeSideBySide(protoPng, appPng, pixel.diffRgba);
    writeFileSync(imagePath, combined);
  }

  if (failed) {
    const lines = [`場面 "${sceneId}" で試作品とアプリに差分が見つかりました:`];
    if (pixelFailed) {
      const pct = (pixel.diffRatio * 100).toFixed(4);
      const box = pixel.diffBounds
        ? `範囲=(${pixel.diffBounds.minX},${pixel.diffBounds.minY})-(${pixel.diffBounds.maxX},${pixel.diffBounds.maxY})`
        : "範囲なし";
      lines.push(
        `[ピクセル] 差分=${pixel.diffPixels}px (${pct}% / 上限=${PIXEL_TOLERANCE.maxDiffPixels}px), 最大色差=${pixel.maxChannelDelta}/255, ${box}`
      );
    }
    if (textDiffs.length > 0) {
      lines.push("[テキスト]", ...textDiffs.map((d) => `  ${d}`));
    }
    if (geomDiffs.length > 0) {
      lines.push("[配置・寸法]", ...geomDiffs.map((d) => `  ${d}`));
    }
    if (imagePath) {
      lines.push(`[比較画像 (prototype | app | diff)] ${imagePath}`);
    }
    throw new Error(lines.join("\n"));
  }

  return {
    sceneId,
    diffPixels: pixel.diffPixels,
    diffRatio: pixel.diffRatio,
    maxChannelDelta: pixel.maxChannelDelta,
    textDiffs,
    geomDiffs,
    imagePath,
    knownDifferences: known
  };
}
