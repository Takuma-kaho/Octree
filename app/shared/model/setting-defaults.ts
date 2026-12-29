import type { Settings } from "./settings";

// 画面でも使うので、zod を読み込まないファイルに分けておく（内部設計書 3-2）。
// 言語のはじめの値は OS から決めるので、ここには入れない
export const SETTING_DEFAULTS: Omit<Settings, "language"> = {
  // Mac の許可は、本人がオンにしたときに聞く
  notify: "off",
  sound: true,
  badge: true,
  quiet_hours: true,
  quiet_from: "22:00",
  quiet_to: "8:00",
  morning_summary: false,
  morning_summary_at: "9:00",
  open_at_login: true,
  open_to: "to_decide",
  send_key: "enter",
  time_format: "relative",
  theme: "system",
  text_size: "default",
  inbox_rows: "one_line",
  reduce_motion: "system",
  scenery: true,
  default_model: { engine: "claude_code", model: "Opus 5.5", effort: "medium", speed: "standard" },
  fallback_model: "none",
  default_mode: "ask_first",
  default_priority: "agent_decides",
  auto_resume: false,
  continue_on_open: true,
  show_work: "live",
  learn: true,
  auto_sort: true,
  keep_done: "90",
  allow_other_apps: true,
  favorite_models: ["claude_code|Opus 5.5", "codex|GPT-5.5"],
  sort_to_decide: "priority",
  sort_others: "newest",
  group_by: "similar",
  show_fyi: true,
  project_folder: "~/Octree/Projects"
};
