// 設定の値（S04 の設定で変える）。ほかの画面は読むだけ
// この Mac に残す（閉じても、再読み込みしても戻らない）
import type { Mode } from "@shared/codes";
import type { Language } from "@shared/model/settings";
import type { PriKey } from "../data/demo";
import { detectLang, LANGS } from "./i18n";

const KEY = "octree.settings.v1";

export interface Prefs {
  notify: "all" | "urgent" | "off";
  sound: boolean;
  badge: boolean;
  quiet: boolean;
  qFrom: string;
  qTo: string;
  digest: boolean;
  digestAt: string;
  login: boolean;
  openTo: "decide" | "last";
  send: "enter" | "cmd";
  time: "relative" | "clock";
  lang: Language;
  askQuit: boolean;
  theme: "system" | "light" | "dark";
  size: "s" | "m" | "l";
  rows: "one" | "two";
  motion: "system" | "on" | "off";
  scenery: boolean;
  fallback: "none" | "codex" | "claude";
  defMode: Mode;
  pri: PriKey | "agent";
  stream: "live" | "done";
  learn: boolean;
  autoSort: boolean;
  keep: "30" | "90" | "forever";
  favModels: string[];
  ibxSort: "pri" | "new" | "old";
  ibxSortOther: "new" | "old";
  ibxGroup: "none" | "project" | "source";
  ibxFyi: boolean;
}
export type PrefKey = keyof Prefs;

export const PREF_DEFAULTS: Prefs = {
  notify: "all",
  sound: true,
  badge: true,
  quiet: true,
  qFrom: "22:00",
  qTo: "8:00",
  digest: false,
  digestAt: "9:00",
  login: true,
  openTo: "decide",
  send: "enter",
  time: "relative",
  lang: detectLang(),
  askQuit: true,
  theme: "system",
  size: "m",
  rows: "one",
  motion: "system",
  scenery: true,
  fallback: "none",
  defMode: "ask_first",
  pri: "agent",
  stream: "live",
  learn: true,
  autoSort: true,
  keep: "90",
  // モデルのお気に入り（入れた順）。値は「プロバイダー|モデル」
  favModels: ["claude|Opus 5.5", "codex|GPT-5.5"],
  // Inbox の Sort and view（To decide の並べ方 / ほかのタブの並べ方 / まとめ方 / FYI を出すか）
  ibxSort: "pri",
  ibxSortOther: "new",
  ibxGroup: "none",
  ibxFyi: true
};

// 設定か（部品に書いておいた文字から戻すとき）
export const isPrefKey = (k: string | undefined): k is PrefKey =>
  k !== undefined && Object.hasOwn(PREF_DEFAULTS, k);
// 決まった値から1つ選ぶ設定と、その値
type ChoiceKey =
  | "notify"
  | "openTo"
  | "send"
  | "time"
  | "lang"
  | "theme"
  | "size"
  | "rows"
  | "motion"
  | "fallback"
  | "defMode"
  | "pri"
  | "stream"
  | "keep";
export const PREF_CHOICES: { [K in ChoiceKey]: readonly Prefs[K][] } = {
  notify: ["all", "urgent", "off"],
  openTo: ["decide", "last"],
  send: ["enter", "cmd"],
  time: ["relative", "clock"],
  lang: LANGS.map(([k]) => k),
  theme: ["system", "light", "dark"],
  size: ["s", "m", "l"],
  rows: ["one", "two"],
  motion: ["system", "on", "off"],
  fallback: ["none", "codex", "claude"],
  defMode: ["ask_first", "act_and_notify", "background"],
  pri: ["agent", "urgent", "high", "mid", "low"],
  stream: ["live", "done"],
  keep: ["30", "90", "forever"]
};

function read(): Prefs {
  let p: Prefs;
  try {
    p = { ...PREF_DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<Prefs>) };
  } catch {
    p = { ...PREF_DEFAULTS };
  }
  // 前の版の値を、いまの選びかたに合わせる
  if (p.rows !== "one" && p.rows !== "two") p.rows = "one";
  if (!Array.isArray(p.favModels)) p.favModels = PREF_DEFAULTS.favModels;
  if (!LANGS.some(([k]) => k === p.lang)) p.lang = PREF_DEFAULTS.lang;
  p.scenery = p.scenery !== false; // オフにしたときだけ消す
  return p;
}

// いまの値（どの画面からも同じものを見る）
export const prefs: Prefs = read();

export function savePrefs(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // 保存できなくても、いまの画面の操作は続ける
  }
}

// ---------- 設定を画面に効かせるための小さな道具 ----------

// Send with：Enter で送るか、⌘ Enter で送るか（返信・New thread・相談）
export function isSendKey(e: KeyboardEvent): boolean {
  if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return false;
  return prefs.send === "cmd" ? e.metaKey || e.ctrlKey : !e.shiftKey && !e.metaKey && !e.ctrlKey;
}
export const sendKbd = (): string => (prefs.send === "cmd" ? "⌘↵" : "↵");

// Time format：「3m」か「14:05」か。min は何分前か。suffix は案件の画面の「40m ago」用
export function timeLabel(min: number, { suffix = "" }: { suffix?: string } = {}): string {
  if (prefs.time === "clock") {
    const d = new Date(Date.now() - min * 60000);
    const now = new Date();
    if (d.toDateString() === now.toDateString())
      return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
    try {
      return new Intl.DateTimeFormat(prefs.lang, { month: "short", day: "numeric" }).format(d);
    } catch {
      return `${d.getMonth() + 1}/${d.getDate()}`;
    }
  }
  const s =
    min < 1
      ? "now"
      : min < 60
        ? `${min}m`
        : min < 1440
          ? `${Math.round(min / 60)}h`
          : `${Math.round(min / 1440)}d`;
  return min < 1 || !suffix ? s : s + suffix;
}

// Text size と Reduce motion：画面全体（tokens / base.css の data-size・data-motion）
export function applyLook(): void {
  const r = document.documentElement;
  r.dataset.size = prefs.size;
  r.dataset.motion = prefs.motion;
}
