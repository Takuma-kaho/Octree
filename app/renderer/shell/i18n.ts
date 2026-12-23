// 画面の言語（9つ）。はじめは Mac の言語に合わせ、合わなければ English
// - ボタン・メニュー・知らせの文字だけを切り替える。人やエージェントが書いた文（日本語の中身など）はそのまま
// - 画面は英語で組み立て、出てきた文字をその場で訳す（locales/strings.ts の表。1行に9言語）
//   変わる部分がある文は {n}（数）・{t}（時刻）・{own}（人が書いた名前や文。訳さない）・{x}（なんでも）の型で書く。{x} の中身も、表にあれば訳す
// - 言語を変えたら、覚えておいた元の英語から全部訳し直す
import type { Language } from "@shared/model/settings";
import { STRINGS, COLS } from "../locales/strings";

export const LANGS: [key: Language, name: string][] = [
  ["ja", "日本語"],
  ["en", "English"],
  ["zh-Hans", "简体中文"],
  ["zh-Hant", "繁體中文"],
  ["ko", "한국어"],
  ["es", "Español"],
  ["pt", "Português"],
  ["fr", "Français"],
  ["de", "Deutsch"]
];
const TRADITIONAL = ["zh-hant", "zh-tw", "zh-hk", "zh-mo"];

// "ja-JP" や "zh-TW" から、9つのどれかを選ぶ
export function langOf(tag = ""): Language | undefined {
  const t = tag.toLowerCase();
  const base = t.split("-")[0];
  if (base === "zh") return TRADITIONAL.some((x) => t === x || t.startsWith(`${x}-`)) ? "zh-Hant" : "zh-Hans";
  return LANGS.find(([k]) => k === base)?.[0];
}
export function detectLang(): Language {
  const list =
    typeof navigator === "undefined"
      ? []
      : navigator.languages?.length
        ? navigator.languages
        : [navigator.language];
  for (const tag of list) {
    const l = langOf(tag);
    if (l) return l;
  }
  return "en";
}

// ---------- 訳す ----------
let lang: Language = "en";
let exact: Map<string, string> | null = null; // 英語 → 訳
let pats: [re: RegExp, names: string[], translated: string, fixed: number][] = []; // [正規表現, 名前の並び, 訳の型, 決まった文字の数]
const SLOT: Record<string, string> = { n: "(\\d+(?:[.,]\\d+)?)", t: "(\\d{1,2}:\\d{2})" };
const reEsc = (s: string): string => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");

function build(): void {
  exact = null;
  pats = [];
  const col = COLS.indexOf(lang);
  if (col <= 0) return;
  exact = new Map();
  for (const row of STRINGS) {
    const en = row[0],
      tr = row[col] ?? en;
    if (!en.includes("{")) {
      exact.set(en, tr);
      continue;
    }
    const names: string[] = [];
    const src = en
      .split(/(\{\w+\})/)
      .map((part) => {
        const m = /^\{(\w+)\}$/.exec(part);
        const name = m?.[1];
        if (!name) return reEsc(part);
        names.push(name);
        return SLOT[name] ?? "(.+?)";
      })
      .join("");
    pats.push([new RegExp(`^${src}$`), names, tr, en.replace(/\{\w+\}/g, "").length]);
  }
  pats.sort((a, b) => b[3] - a[3]); // 決まった文字が長い型から試す
}

// 1つの文を訳す：そのまま → 型 → 「 · 」で区切ったそれぞれ。表になければ英語のまま
function tr1(s: string, depth = 0): string {
  if (!exact || !s) return s;
  const hit = exact.get(s);
  if (hit !== undefined) return hit;
  if (depth > 3) return s;
  // 「 · 」で区切った文は、先にそれぞれを訳す（型の {x} が区切りをまたいで取りすぎないように）
  if (s.includes(" · "))
    return s
      .split(" · ")
      .map((p) => tr1(p, depth + 1))
      .join(" · ");
  for (const [re, names, tpl] of pats) {
    const m = re.exec(s);
    if (!m) continue;
    const val: Record<string, string> = {};
    names.forEach((n, i) => {
      const part = m[i + 1] ?? "";
      val[n] = ["n", "t", "own"].includes(n) ? part : tr1(part, depth + 1);
    });
    return tpl.replace(/\{(\w+)\}/g, (_, n: string) => val[n] ?? "");
  }
  // 「考え中…」のように、最後に … がついたもの
  if (s.endsWith("…") && s.length > 1) {
    const r = tr1(s.slice(0, -1), depth + 1);
    if (r !== s.slice(0, -1)) return r + "…";
  }
  return s;
}
// 前後の空白や「· 」は残して、中身だけ訳す（ボタンの吹き出しの「Mark done  E」のキーも残す）
export function t(s: string): string {
  if (!exact) return s;
  const m = /^(\s*(?:·\s+)?)(.*?)(\s*)$/s.exec(s);
  const [, pre = "", core = "", post = ""] = m ?? [];
  const key = /^(.*?)(\s{2,}\S.*)$/.exec(core);
  if (key) return pre + tr1(key[1] ?? "") + (key[2] ?? "") + post;
  return pre + tr1(core) + post;
}
export const currentLang = (): Language => lang;

// ---------- 画面に効かせる ----------
// data-text は、考え中の光が文字の上に重ねる文字。訳さないと、光が通るところだけ英語に変わって見える
const ATTRS = ["title", "aria-label", "placeholder", "data-text"] as const;
type Attr = (typeof ATTRS)[number];
const SKIP =
  "textarea, input, [contenteditable='true'], [contenteditable=''], script, style, kbd, code, pre, .st-mono, .st-mask, [translate='no']";
const textOrig = new WeakMap<Node, string>(); // 文字 → 元の英語
const textSet = new WeakMap<Node, string>(); // 文字 → こちらで入れた訳（自分の書きかえを、新しい元と取りちがえない）
const attrOrig = new WeakMap<Element, Partial<Record<Attr | `_${Attr}`, string>>>(); // 要素 → { 属性: 元の英語, _属性: 入れた訳 }
const latin = /[A-Za-z]/;

function doText(node: Node): void {
  const p = node.parentElement;
  if (!p || p.closest<HTMLElement>(SKIP)) return;
  const cur = node.nodeValue ?? "";
  let orig = textOrig.get(node);
  if (orig === undefined || cur !== textSet.get(node)) {
    orig = cur;
    textOrig.set(node, orig);
  }
  if (!latin.test(orig)) return;
  const out = t(orig);
  textSet.set(node, out);
  if (out !== cur) node.nodeValue = out;
}
function doAttrs(el: Element): void {
  let o = attrOrig.get(el);
  for (const a of ATTRS) {
    const cur = el.getAttribute(a);
    if (cur == null) continue;
    if (!o) {
      o = {};
      attrOrig.set(el, o);
    }
    let orig = o[a];
    if (orig === undefined || cur !== o[`_${a}`]) o[a] = orig = cur;
    if (!latin.test(orig)) continue;
    const out = t(orig);
    o[`_${a}`] = out;
    if (out !== cur) el.setAttribute(a, out);
  }
}
function walk(node: Node): void {
  if (node.nodeType === Node.TEXT_NODE) return doText(node);
  if (!(node instanceof Element)) return;
  if (node.matches("script, style")) return;
  doAttrs(node);
  for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
}

let obs: MutationObserver | null = null;
let rootEl: Element | null = null;
const OPTS: MutationObserverInit = {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: [...ATTRS]
};
function flush(list: MutationRecord[]): void {
  obs?.disconnect();
  for (const m of list) {
    if (m.type === "childList") m.addedNodes.forEach(walk);
    else if (m.type === "characterData") doText(m.target);
    else if (m.target instanceof Element) doAttrs(m.target);
  }
  if (rootEl) obs?.observe(rootEl, OPTS);
}

// はじめに1回：表を作り、画面全体を訳し、そのあと増えたり変わったりした文字も訳し続ける
export function startI18n(l: Language, root: Element = document.body): void {
  rootEl = root;
  setLang(l);
  obs = new MutationObserver(flush);
  obs.observe(root, OPTS);
}
// 言語を変える：元の英語から全部訳し直す
export function setLang(l: Language): void {
  lang = LANGS.some(([k]) => k === l) ? l : "en";
  document.documentElement.lang = lang;
  build();
  if (!rootEl) return;
  obs?.disconnect();
  walk(rootEl);
  obs?.observe(rootEl, OPTS);
}
