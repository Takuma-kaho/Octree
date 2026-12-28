// 相談（右パネル）と新しいスレッドで共通の部品と動き。見た目は styles/agent-ui.css
// - エンジンとモデル、許可の決まり
// - モデルのポップアップ（すりガラス）：左にプロバイダー、まん中にモデル、右に考える深さ、下に速さと許可
// - 考え中：ドットのくるくると、入れ替わる一言（シマー）
// - 文が少しずつ流れて出る（日本語は2文字ずつ、英数字は単語ごと）
// - 入力欄のマイク・送るボタン
// 画面ごとに別の動きは作らず、ここの部品を使う

import { effortsOf } from "@shared/engines";
import type { Effort, Engine, Permission, Speed } from "@shared/codes";
import type { ModelChoice } from "@shared/model/item";
import type { Settings } from "@shared/model/settings";
import type { EngineInfo } from "@shared/model/world";
import { ENGINE_KEYS, SOURCES } from "../data/labels";
import { store } from "../store";
import { logo } from "./brand";
import { prefs, savePrefs } from "./prefs";
import { esc, hits, near, oneOf, STREAM_UNIT, targetOf } from "./dom";

export { esc } from "./dom";

export const ic = (d: string): string => `<svg class="ak-ic" viewBox="0 0 16 16">${d}</svg>`;
export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export const IC = {
  plus: ic('<path d="M8 3v10M3 8h10"/>'),
  mic: ic(
    '<rect x="6" y="2.5" width="4" height="7" rx="2"/><path d="M3.8 8a4.2 4.2 0 0 0 8.4 0M8 12.2V14"/>'
  ),
  send: ic('<path d="M8 13V3M4 7l4-4 4 4"/>'),
  x: ic('<path d="M5 5l6 6M11 5l-6 6"/>'),
  chev: ic('<path d="M4 6l4 4 4-4"/>'),
  up: ic('<path d="M4 10l4-4 4 4"/>'),
  doc: ic('<rect x="3" y="2.5" width="10" height="11" rx="1.5"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/>'),
  chat: ic(
    '<path d="M13.5 7.8c0 2.8-2.5 5-5.5 5-.9 0-1.8-.2-2.5-.5l-3 1.2 1-2.6c-.6-.9-1-2-1-3.1 0-2.8 2.5-5 5.5-5s5.5 2.2 5.5 5Z"/>'
  ),
  search: ic('<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>'),
  star: '<svg class="ak-star" viewBox="0 0 16 16"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6Z"/></svg>',
  bolt: '<svg class="ak-bolt" viewBox="0 0 16 16"><path d="M9 1.8 3.5 9h4l-.8 5.2L12.5 7h-4Z"/></svg>'
};

// ---------- エンジンとモデル ----------
// モデルのあるもの（入っているエンジン）だけを、選べるものとして出す
const providers = (): EngineInfo[] => store.data.engines.filter((e) => e.models.length > 0);
export const engineName = (e: Engine): string => SOURCES[e].name;
export const EFFORT_NAME: Record<Effort, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  max: "Max",
  xhigh: "XHigh"
};
export const DEFAULT_EFFORT: Effort = "medium";
// エンジンの中の名前（haiku など）を、画面の名前に。見本や、もうないモデルは、残っている名前のまま
export const modelLabel = (engine: Engine, name: string): string =>
  (store.data.live && store.engine(engine)?.models.find((m) => m.name === name)?.label) || name;
type ModelInfo = EngineInfo["models"][number];
type Row = [engine: Engine, model: ModelInfo];
// お気に入りのモデル（どの入力欄でも同じ）。一覧の行に乗せると出る ☆ で入れる・外す。値は「エンジン|モデル」
const isFav = (k: string): boolean => prefs().favorite_models.includes(k);
// 設定の Providers で隠したモデルは、一覧にもお気に入りにも出さない（出すように戻せば、お気に入りにも戻る）
const rowsOf = (list: EngineInfo[]): Row[] =>
  list.flatMap((e) => e.models.filter((m) => !m.hidden).map((m): Row => [e.engine, m]));
const favRows = (): Row[] =>
  prefs().favorite_models.flatMap((k) => rowsOf(providers()).filter(([e, m]) => `${e}|${m.name}` === k));
const toggleFav = (k: string): Promise<void> => {
  const list = prefs().favorite_models;
  return savePrefs({ favorite_models: isFav(k) ? list.filter((x) => x !== k) : [...list, k] });
};
export const av = (e: Engine): string => `<span class="ak-pav">${logo(e)}</span>`;

// 許可（Permissions）。左から、確かめる度合いが下がる
interface Perm {
  id: Permission;
  name: string;
  desc: string;
  icon: string;
}
export const PERMS: [Perm, ...Perm[]] = [
  {
    id: "ask",
    name: "Ask first",
    desc: "Ask before commands and file changes.",
    icon: ic('<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>')
  },
  {
    id: "edits",
    name: "Accept edits",
    desc: "Auto-approve edits, ask before other actions.",
    icon: ic('<path d="m3 11.5-.6 2.6 2.6-.6 7.6-7.6a1.4 1.4 0 0 0-2-2Z"/><path d="m9.3 4.7 2 2"/>')
  },
  {
    id: "auto",
    name: "Auto",
    desc: "Approve routine actions; still ask for the rest.",
    icon: ic(
      '<path d="M8 2 13 4v3.5c0 3-2.3 5-5 6.5-2.7-1.5-5-3.5-5-6.5V4Z"/><path d="m5.8 8 1.6 1.6 2.9-3.2"/>'
    )
  },
  {
    id: "full",
    name: "Full access",
    desc: "Allow commands and edits without prompts.",
    icon: ic('<path d="M8 2 13 4v3.5c0 3-2.3 5-5 6.5-2.7-1.5-5-3.5-5-6.5V4Z"/><path d="M2.5 2.5l11 11"/>')
  }
];
export const permOf = (id: Permission): Perm => PERMS.find((p) => p.id === id) || PERMS[0];

// アイコンに乗せる（キーで移る）と、下の説明がそれに変わる。離すと、選んでいるものに戻る
const showPerm = (e: Event): void => {
  const box = document.querySelector<HTMLElement>(".ak-perm");
  if (!box) return;
  const b = near(e, ".ak-perm [data-ak-perm]");
  if (!b && near(e, ".ak-perm .ak-seg")) return; // アイコンのすき間では変えない
  const id = b?.dataset.akPerm || box.dataset.cur;
  box
    .querySelectorAll<HTMLElement>("[data-perm-d]")
    .forEach((d) => d.classList.toggle("is-on", d.dataset.permD === id));
};
document.addEventListener("pointerover", showPerm);
document.addEventListener("focusin", showPerm);

// 開いたメニューが横にはみ出すなら、入るところまで寄せる（box：はみ出してはいけない枠）
export function keepInside(m: HTMLElement, box: Element): void {
  const fit = (): void => {
    if (!m.isConnected) return;
    m.style.translate = "";
    const b = box.getBoundingClientRect();
    const k = m.getBoundingClientRect().width / m.offsetWidth || 1;
    m.style.maxWidth = `min(460px, ${Math.floor(b.width / k) - 16}px)`;
    const r = m.getBoundingClientRect();
    let dx = Math.min(0, b.right - 8 - r.right);
    if (r.left + dx < b.left + 8) dx = b.left + 8 - r.left;
    if (dx) m.style.translate = `${dx / k}px 0`;
  };
  fit();
  requestAnimationFrame(fit); // 訳したあとの幅で、もう一度
}

// ---------- モデルのボタンとポップアップ ----------
// 画面ごとに1つ作る。クリックは picker.click(t) に渡し、true が返ったら描き直す
export interface ModelPicker {
  engine: Engine;
  model: string;
  effort: Effort;
  // Fast を選んだか。選べないモデルのあいだも覚えておき、使うかどうかは speed で決める
  fast: boolean;
  readonly canFast: boolean;
  readonly speed: Speed;
  picked: Permission | null;
  readonly perm: Permission;
  permOpen: boolean;
  permShown: boolean;
  tab: Engine | "fav";
  mQuery: string;
  zap: boolean;
  // 裏に渡す形
  choice: () => ModelChoice;
  // 前に選んだものに戻す（自動の作業、スレッドを動かしているモデルなど）
  restore: (c: ModelChoice) => void;
  // 設定の「新しいスレッドのモデル」から始める。許可は、エンジンごとのはじめの値
  start: (m: Settings["default_model"]) => void;
  rows: () => string;
  html: (anim: boolean) => string;
  trigHtml: (open: boolean) => string;
  open: () => void;
  close: () => void;
  pick: (engine: Engine, name: string) => void;
  click: (t: Element, isOpen: boolean) => boolean;
  input: (t: Element, root: ParentNode) => boolean;
  afterRender: (root: ParentNode) => void;
}
export function createModelPicker(): ModelPicker {
  const m: ModelPicker = {
    engine: "claude_code",
    model: "",
    effort: DEFAULT_EFFORT,
    fast: false,
    get canFast() {
      return store.engine(this.engine)?.models.find((v) => v.name === this.model)?.fast ?? true;
    },
    get speed() {
      return this.fast && this.canFast ? "fast" : "standard";
    },
    picked: null, // 入力欄で選んだ権限。なければエンジンごとのはじめの値
    get perm() {
      return this.picked ?? store.engine(this.engine)?.default_permission ?? "ask";
    },
    permOpen: false,
    permShown: false,
    tab: "claude_code", // 一覧で見ているプロバイダー（fav はお気に入り）
    mQuery: "",
    zap: false, // Fast にした直後だけ、稲妻を跳ねさせる

    choice: () => ({
      engine: m.engine,
      model: m.model,
      effort: m.effort,
      speed: m.speed,
      permission: m.perm
    }),
    restore: (c) => {
      m.start(c);
      m.picked = c.permission;
    },
    start: ({ engine, model, effort, speed }) => {
      const provider = store.engine(engine);
      if (store.data.live && !provider?.models.some((v) => v.name === model && !v.hidden))
        model = provider?.models.find((v) => !v.hidden)?.name ?? "";
      m.effort = effort;
      m.pick(engine, model);
      m.fast = speed === "fast";
      m.picked = null;
    },

    rows: () => {
      const q = m.mQuery.trim().toLowerCase(),
        tab = m.tab;
      const all = tab === "fav" ? favRows() : rowsOf(providers().filter((e) => e.engine === tab));
      const list = all.filter(([, x]) => x.label.toLowerCase().includes(q));
      if (!list.length)
        return `<div class="ak-mnone">${all.length ? "No models found" : "No favorites yet"}</div>`;
      return list
        .map(([e, x], i) => {
          const on = m.engine === e && m.model === x.name;
          const key = `${e}|${x.name}`,
            fav = isFav(key),
            tip = fav ? "Remove from favorites" : "Add to favorites";
          return `<div class="ak-mline"><button type="button" class="ak-mrow" role="option" aria-selected="${on}" data-ak-pick="${esc(key)}"><span class="glyph">${logo(e)}</span><span class="mn">${esc(x.label)}</span>${on ? '<span class="chk">✓</span>' : ""}<kbd>⌘${i + 1}</kbd></button><button type="button" class="ak-fav${fav ? " is-on" : ""}" data-ak-fav="${esc(key)}" aria-pressed="${fav}" aria-label="${tip}">${IC.star}</button></div>`;
        })
        .join("");
    },

    // anim：開いたときだけ動かす（中を押して描き直すたびには動かさない）
    html: (anim) => {
      const pm = permOf(m.perm);
      const permAnim = m.permOpen && !m.permShown;
      m.permShown = m.permOpen;
      return `<div class="ak-pop${anim ? " is-new" : ""}" role="dialog" aria-label="Model">
      <nav class="rail" data-seg="ak-rail" data-axis="y" aria-label="Providers">
        <button type="button" class="${m.tab === "fav" ? "is-on" : ""}" data-ak-tab="fav" aria-label="Favorites">${IC.star}</button>
        <span class="hr"></span>
        ${providers()
          .map(
            ({ engine: e }) =>
              `<button type="button" class="${m.tab === e ? "is-on" : ""}" data-ak-tab="${e}" aria-label="${engineName(e)}">${av(e)}</button>`
          )
          .join("")}
      </nav>
      <section class="ml"><label class="ms">${IC.search}<input type="search" placeholder="Search models…" value="${esc(m.mQuery)}" data-ak-mq></label><div class="mr" role="listbox">${m.rows()}</div></section>
      <section class="rs"><div class="rh">Reasoning<span>${esc(modelLabel(m.engine, m.model))}</span></div><div class="rr">${effortsOf(
        store.engine(m.engine),
        m.model
      )
        .map(
          (e) =>
            `<button type="button" class="ak-rrow" data-ak-effort="${e}">${EFFORT_NAME[e]}${e === DEFAULT_EFFORT ? '<span class="d">Default</span>' : ""}${m.effort === e ? '<span class="chk">✓</span>' : ""}</button>`
        )
        .join("")}</div></section>
      <div class="bar">
        ${m.canFast ? `<div class="ak-seg" data-seg="ak-speed"><button type="button" class="${m.fast ? "" : "is-on"}" data-ak-speed="standard">Standard</button><button type="button" class="${m.fast ? "is-on" : ""}" data-ak-speed="fast">${IC.bolt}Fast</button></div>` : ""}
        <div class="perm">
          <button type="button" class="permbtn${m.permOpen ? " is-on" : ""}" data-ak-permbtn aria-expanded="${m.permOpen}">${pm.icon}<span>${pm.name}</span>${IC.up}</button>
          ${m.permOpen ? `<div class="ak-perm${permAnim ? " is-new" : ""}" data-cur="${m.perm}" role="dialog" aria-label="Permissions"><h5>Permissions</h5><div class="ak-seg is-icons" data-seg="ak-perm">${PERMS.map((p) => `<button type="button" class="${p.id === m.perm ? "is-on" : ""}" data-ak-perm="${p.id}" aria-label="${p.name}">${p.icon}</button>`).join("")}</div><div class="ak-perm-d">${PERMS.map((p) => `<div class="${p.id === m.perm ? "is-on" : ""}" data-perm-d="${p.id}"><div class="pname">${p.name}</div><div class="pdesc">${p.desc}</div></div>`).join("")}</div></div>` : ""}
        </div>
      </div>
    </div>`;
    },

    // 入力欄の中のモデルのボタン
    trigHtml: (open) => {
      const e = store.engine(m.engine);
      const model = store.data.live
        ? (e?.models.find((v) => v.name === m.model)?.label ?? engineName(m.engine))
        : m.model;
      const effort = effortsOf(e, m.model).includes(m.effort) ? EFFORT_NAME[m.effort] : "";
      return `<button type="button" class="ak-trig${open ? " is-on" : ""}" data-ak-model aria-expanded="${open}" aria-label="${esc(`${engineName(m.engine)} · ${model}${effort ? " · " + effort : ""}${m.speed === "fast" ? " · Fast" : ""}`)}">${av(m.engine)}${m.speed === "fast" ? IC.bolt : ""}<span class="nm" data-full>${esc(model)}</span><span class="ef">${effort}</span>${IC.chev}</button>`;
    },

    open: () => {
      m.tab = m.engine;
      m.mQuery = "";
    },
    close: () => {
      m.permOpen = m.permShown = false;
    },
    pick: (engine, name) => {
      const efforts = effortsOf(store.engine(engine), name);
      if (!efforts.includes(m.effort))
        m.effort = efforts.includes(DEFAULT_EFFORT) ? DEFAULT_EFFORT : (efforts[0] ?? DEFAULT_EFFORT);
      m.engine = m.tab = engine;
      m.model = name;
    },

    // ポップアップの中のクリック。描き直すときは true
    click: (t, isOpen) => {
      const tb = t.closest<HTMLElement>("[data-ak-tab]");
      if (tb) {
        m.tab = oneOf(["fav", ...ENGINE_KEYS], tb.dataset.akTab) ?? m.tab;
        return true;
      }
      const fv = t.closest<HTMLElement>("[data-ak-fav]");
      if (fv) {
        // 残ったら settings.changed で描き直す
        void toggleFav(fv.dataset.akFav ?? "");
        return true;
      }
      const pk = t.closest<HTMLElement>("[data-ak-pick]");
      if (pk) {
        const row = rowsOf(providers()).find(([e, x]) => `${e}|${x.name}` === pk.dataset.akPick);
        if (row) m.pick(row[0], row[1].name);
        return true;
      }
      const ef = t.closest<HTMLElement>("[data-ak-effort]");
      if (ef) {
        m.effort = oneOf(effortsOf(store.engine(m.engine), m.model), ef.dataset.akEffort) ?? m.effort;
        return true;
      }
      const sp = t.closest<HTMLElement>("[data-ak-speed]");
      if (sp) {
        const next = sp.dataset.akSpeed === "fast";
        m.zap = next && !m.fast;
        m.fast = next;
        return true;
      }
      if (t.closest("[data-ak-permbtn]")) {
        m.permOpen = !m.permOpen;
        return true;
      }
      const pm = t.closest<HTMLElement>("[data-ak-perm]");
      if (pm) {
        m.picked =
          oneOf(
            PERMS.map((p) => p.id),
            pm.dataset.akPerm
          ) ?? m.picked;
        return true;
      }
      if (m.permOpen && isOpen && !t.closest(".ak-perm")) {
        m.permOpen = false;
        return true;
      }
      return false;
    },

    // モデルの検索
    input: (t, root) => {
      if (!(t instanceof HTMLInputElement) || !t.matches("[data-ak-mq]")) return false;
      m.mQuery = t.value;
      const box = root.querySelector<HTMLElement>(".ak-pop .mr");
      if (box) box.innerHTML = m.rows();
      return true;
    },

    // 描き直したあと：Fast にした直後だけ稲妻を跳ねさせる
    afterRender: (root) => {
      if (!m.zap) return;
      m.zap = false;
      root.querySelectorAll<HTMLElement>(".ak-bolt").forEach((b) => b.classList.add("is-zap"));
    }
  };

  return m;
}

// ⌘1〜3 で一覧の上から選ぶ（モデルのポップアップを開いているとき）
export function pickByNumber(e: KeyboardEvent, root: ParentNode): boolean {
  if (!(e.metaKey || e.ctrlKey) || !/^[1-9]$/.test(e.key)) return false;
  const row = root.querySelectorAll<HTMLElement>(".ak-mrow")[Number(e.key) - 1];
  if (!row) return false;
  e.preventDefault();
  row.click();
  return true;
}

// ---------- 入力欄のボタン ----------
export const micHtml = (rec: boolean): string =>
  `<button type="button" class="ak-tb ak-mic${rec ? " is-rec" : ""}" data-ak-mic aria-label="${rec ? "Stop and insert" : "Talk"}">${IC.mic}<span class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i></span></button>`;
// 止める（■）・続ける（▶）。動いているものがある場所には必ず置く（進行中の一覧・スレッド・相談で同じもの）
// key：キーのある場所では、ほかの丸いボタンと同じ吹き出し（shell/tip）で名前と一緒に出す（相談・練習・Inbox の行にはない）
export const haltBtn = (stopped: boolean, cls: string, attr: string, key = ""): string => {
  const name = stopped ? "Continue" : "Stop";
  const mark = stopped
    ? '<path d="M5.8 4.2v7.6L12 8Z"/>'
    : '<rect x="4.5" y="4.5" width="7" height="7" rx="1.4"/>';
  return `<button type="button" class="${cls} is-halt" ${attr} ${key ? `data-tip="${name}|${key}" ` : ""}aria-label="${name}"><svg viewBox="0 0 16 16" aria-hidden="true">${mark}</svg></button>`;
};
export const sendHtml = (enabled: boolean): string =>
  `<button type="button" class="ak-send" data-ak-send aria-label="Send"${enabled ? "" : " disabled"}>${IC.send}</button>`;

// 動きが終わったら印を外す（稲妻・聞き取った文が入った直後）
export function bindMotionCleanup(root: HTMLElement): void {
  root.addEventListener("animationend", (e) => {
    if (hits(e, ".ak-bolt.is-zap")) targetOf(e)?.classList.remove("is-zap");
    if (hits(e, "textarea.is-popin")) targetOf(e)?.classList.remove("is-popin");
  });
}

// ---------- ドットのローダー（4×4） ----------
const RING = [1, 2, 7, 11, 14, 13, 8, 4];
const TWINKLE = [7, 2, 11, 5, 14, 9, 0, 12, 3, 15, 6, 10, 13, 1, 8, 4];
export function matrix(variant: "orbit" | "twinkle" = "orbit", cycle = 1200): string {
  const dots = Array.from({ length: 16 }, (_, i) => {
    if (variant === "orbit") {
      const k = RING.indexOf(i);
      return k === -1
        ? '<i style="animation:none"></i>'
        : `<i style="--d:${Math.round(k * (cycle / 8))}"></i>`;
    }
    return `<i style="--d:${Math.round((TWINKLE[i] ?? 0) * (cycle / 16))}"></i>`;
  }).join("");
  return `<span class="t-matrix" role="status" aria-label="Thinking">${dots}</span>`;
}

// ---------- 考え中：ドットと、入れ替わる一言 ----------
export function thinkHtml(states: string[], i = 0): string {
  const longest = states.reduce((a, b) => (b.length > a.length ? b : a), "");
  const s = states[i % states.length] ?? "";
  return `<div class="ak-think">${matrix("orbit")}<span class="t-think"><span class="t-think-sizer" aria-hidden="true">${esc(longest)}</span><span class="t-think-text" data-text="${esc(s)}">${esc(s)}</span></span></div>`;
}
// 一言を入れ替える（上へ消えて、下から出る）。box は .t-think
export function swapThinkText(box: Element, text: string): void {
  const out = box.querySelector<HTMLElement>(".t-think-text:not(.is-exit)");
  if (out) {
    out.classList.add("is-exit");
    setTimeout(() => out.remove(), 220);
  }
  const n = document.createElement("span");
  n.className = "t-think-text is-enter-start";
  n.dataset.text = text;
  n.textContent = text;
  box.appendChild(n);
  void n.offsetWidth;
  setTimeout(() => n.classList.remove("is-enter-start"), 50);
}

// ---------- 絵ができるまで：ドットがきらめき、できたら（is-revealed）まるく広がって見える ----------
// ドットのずれは、はじめに1回だけ決める（描き直すたびに変わると、きらめきが途切れる）
const DOTS = Array.from(
  { length: 36 * 27 },
  () => `<i style="--d:${Math.round(Math.random() * 1800)}"></i>`
).join("");
export const drawingLabel = (): string => `${matrix("twinkle")}<span>Drawing…</span>`;
// .ak-gen の中身。label：左下の一言（なければ空）
export const genHtml = (img: string, label: string): string =>
  `<div class="dots">${DOTS}</div><div class="img">${img}</div>${label && `<div class="lab">${label}</div>`}`;

// ---------- 文を少しずつ出す（atomic に当たるもの＝表・数式・コードなどはまとめて） ----------
export function prepStream(root: Element, atomic = ""): HTMLElement[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      atomic && n.parentElement?.closest(atomic)
        ? NodeFilter.FILTER_REJECT
        : n.nodeValue?.trim()
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) if (walker.currentNode instanceof Text) nodes.push(walker.currentNode);
  nodes.forEach((n) => {
    const parts = n.data.match(STREAM_UNIT) || [];
    const frag = document.createDocumentFragment();
    parts.forEach((p) => {
      if (/^\s+$/.test(p)) return void frag.appendChild(document.createTextNode(p));
      const s = document.createElement("span");
      s.className = "t-stream-w";
      s.textContent = p;
      frag.appendChild(s);
    });
    n.replaceWith(frag);
  });
  if (atomic)
    root.querySelectorAll<HTMLElement>(atomic).forEach((el) => {
      if (!el.parentElement?.closest(atomic)) el.classList.add("t-stream-w");
    });
  return [...root.querySelectorAll<HTMLElement>(".t-stream-w")];
}
// 流して出す。slow に当たるもの（表・絵など）は少し間をあける。scroller を渡すと、ときどき下まで送る
// from：ここまでは出し終えたものとして、続きから。onStep(n)：n 個まで出した。alive()：false になったら、そこで止める
export interface StreamOptions {
  atomic?: string;
  slow?: string;
  scroller?: HTMLElement | null;
  from?: number;
  onStep?: (shown: number) => void;
  alive?: () => boolean;
}
export async function streamIn(
  node: Element,
  { atomic = "", slow = "", scroller = null, from = 0, onStep, alive }: StreamOptions = {}
): Promise<void> {
  const units = prepStream(node, atomic);
  units.slice(0, from).forEach((u) => u.classList.add("is-in"));
  for (const [i, u] of units.entries()) {
    if (i < from) continue;
    if (!node.isConnected || (alive && !alive())) break;
    u.classList.add("is-in");
    onStep?.(i + 1);
    await wait(slow && u.matches(slow) ? 140 : 16);
    if (scroller && Math.random() < 0.1) scroller.scrollTop = scroller.scrollHeight;
  }
}
