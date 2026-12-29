import { z } from "zod";
import { Effort, Engine, Mode, Priority, Speed } from "../codes";

// 設定の値（コード定義書 3-3・13章）。画面だけのもの（列の幅、書きかけ）は、ここに入れない
export const Language = z.enum(["ja", "en", "zh-Hans", "zh-Hant", "ko", "es", "pt", "fr", "de"]);
const Clock = z.string().regex(/^([01]?\d|2[0-3]):(00|30)$/);

export const Settings = z.object({
  notify: z.enum(["all", "urgent", "off"]),
  sound: z.boolean(),
  badge: z.boolean(),
  quiet_hours: z.boolean(),
  quiet_from: Clock,
  quiet_to: Clock,
  morning_summary: z.boolean(),
  morning_summary_at: Clock,
  open_at_login: z.boolean(),
  open_to: z.enum(["to_decide", "last"]),
  send_key: z.enum(["enter", "cmd_enter"]),
  time_format: z.enum(["relative", "clock"]),
  language: Language,
  theme: z.enum(["system", "light", "dark"]),
  text_size: z.enum(["small", "default", "large"]),
  inbox_rows: z.enum(["one_line", "two_lines"]),
  reduce_motion: z.enum(["system", "on", "off"]),
  scenery: z.boolean(),
  // 新しいスレッドのはじめのモデル。許可のはじめの値は、エンジンごとに持つ（EngineInfo）
  default_model: z.object({ engine: Engine, model: z.string(), effort: Effort, speed: Speed }),
  fallback_model: z.enum(["none", "codex", "claude"]),
  default_mode: Mode,
  default_priority: z.union([z.literal("agent_decides"), Priority]),
  auto_resume: z.boolean(),
  // 閉じたときに動いていた作業を、次に開いたら続ける
  continue_on_open: z.boolean(),
  show_work: z.enum(["live", "when_done"]),
  learn: z.boolean(),
  auto_sort: z.boolean(),
  keep_done: z.enum(["30", "90", "forever"]),
  allow_other_apps: z.boolean(),
  // 「エンジン|モデル」。入れた順
  favorite_models: z.array(z.string()),
  sort_to_decide: z.enum(["priority", "newest", "oldest"]),
  sort_others: z.enum(["newest", "oldest"]),
  group_by: z.enum(["similar", "none", "project", "source"]),
  show_fyi: z.boolean(),
  // 新しいプロジェクトを作る・取り込む場所
  project_folder: z.string().regex(/^(?:~?\/|[a-z]:\\)/i)
});
export type Language = z.infer<typeof Language>;
export type Settings = z.infer<typeof Settings>;
export type SettingKey = keyof Settings;

export { SETTING_DEFAULTS } from "./setting-defaults";
