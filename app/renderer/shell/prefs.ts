// 設定を画面に効かせるための小さな道具。値は裏が持ち（store）、変えるときは set_setting を呼ぶ
import type { SettingKey, Settings } from "@shared/model/settings";
import { SETTING_DEFAULTS } from "@shared/model/setting-defaults";
import { store } from "../store";
import { failed } from "./failure";
import { detectLang, LANGS } from "./i18n";

// いまの値（どの画面からも同じものを見る）
export const prefs = (): Settings => store.data.settings;
// 決まった値（変えたら名前の横に ↺）。言語のはじめの値は、このパソコンの言語
export const PREF_DEFAULTS: Settings = { ...SETTING_DEFAULTS, language: detectLang() };

export const isPrefKey = (k: string | undefined): k is SettingKey =>
  k !== undefined && Object.hasOwn(PREF_DEFAULTS, k);

// 決まった値から1つ選ぶ設定と、その値
type ChoiceKey =
  | "notify"
  | "open_to"
  | "send_key"
  | "time_format"
  | "language"
  | "theme"
  | "text_size"
  | "inbox_rows"
  | "reduce_motion"
  | "fallback_model"
  | "default_mode"
  | "default_priority"
  | "show_work"
  | "keep_done";
export const PREF_CHOICES: { [K in ChoiceKey]: readonly Settings[K][] } = {
  notify: ["all", "urgent", "off"],
  open_to: ["to_decide", "last"],
  send_key: ["enter", "cmd_enter"],
  time_format: ["relative", "clock"],
  language: LANGS.map(([k]) => k),
  theme: ["system", "light", "dark"],
  text_size: ["small", "default", "large"],
  inbox_rows: ["one_line", "two_lines"],
  reduce_motion: ["system", "on", "off"],
  fallback_model: ["none", "codex", "claude"],
  default_mode: ["ask_first", "act_and_notify", "background"],
  default_priority: ["agent_decides", "urgent", "high", "medium", "low"],
  show_work: ["live", "when_done"],
  keep_done: ["30", "90", "forever"]
};

export const savePrefs = (changes: Partial<Settings>): Promise<void> =>
  store.call("set_setting", { changes }).then(() => undefined, failed("Settings"));

// Send with：Enter で送るか、⌘ Enter で送るか（返信・New thread・相談）
export function isSendKey(e: KeyboardEvent): boolean {
  if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return false;
  return prefs().send_key === "cmd_enter" ? e.metaKey || e.ctrlKey : !e.shiftKey && !e.metaKey && !e.ctrlKey;
}

// 何分前か。時計が少し先に進んでいても、0 より小さくしない
// 動きをへらす設定（アプリの設定か、Mac の設定）
export const isStill = (): boolean => {
  const { reduce_motion } = prefs();
  return (
    reduce_motion === "on" ||
    (reduce_motion === "system" && matchMedia("(prefers-reduced-motion: reduce)").matches)
  );
};
export const minutesAgo = (at: number): number => Math.max(0, Math.floor((Date.now() - at) / 60000));

// 予約は相対時刻にせず、別の日だけ日付も添える。
export function resumeTime(at: number): string {
  const d = new Date(at);
  const date =
    d.toDateString() === new Date().toDateString()
      ? ""
      : new Intl.DateTimeFormat(prefs().language, { month: "short", day: "numeric" }).format(d) + " ";
  return date + d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0");
}

// Time format：「3m」か「14:05」か。suffix は案件の画面の「40m ago」用
export function timeLabel(at: number, { suffix = "" }: { suffix?: string } = {}): string {
  const min = minutesAgo(at);
  if (prefs().time_format === "clock") {
    const d = new Date(at);
    const now = new Date();
    if (d.toDateString() === now.toDateString())
      return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
    try {
      return new Intl.DateTimeFormat(prefs().language, { month: "short", day: "numeric" }).format(d);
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
// 日付の見出し（Done）。dayKey は、同じ日かを見分ける名前
export const dayKey = (at: number): string => new Date(at).toDateString();
export function dayLabel(at: number): string {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const day = dayKey(at);
  if (day === dayKey(Date.now())) return "Today";
  if (day === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat(prefs().language, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" })
  }).format(at);
}
// 設定の中の「2h ago」。設定では、時刻の出し方に関わらずいつもこの形
export function agoLabel(at: number): string {
  const min = minutesAgo(at);
  return min < 1
    ? "just now"
    : min < 60
      ? `${min}m ago`
      : min < 1440
        ? `${Math.round(min / 60)}h ago`
        : `${Math.round(min / 1440)}d ago`;
}

// Text size・Reduce motion・Color scheme：画面全体（tokens / base.css の data-size・data-motion・data-theme）
export function applyLook(): void {
  const r = document.documentElement,
    { text_size, reduce_motion, theme } = prefs();
  r.dataset.size = text_size;
  r.dataset.motion = reduce_motion;
  // System なら OS に合わせる
  if (theme === "system") delete r.dataset.theme;
  else r.dataset.theme = theme;
}
