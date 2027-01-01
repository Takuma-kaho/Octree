// S04 設定（アプリの上に大きく開く小窓）
// - サイドバーの Settings か ⌘, で開く。周りはぼかし、周りを押すか × か Esc で閉じる
// - 左に目次：上に検索、見出しで分ける（Agents / Inbox / Connections）。選んでいるところへ下じきが滑る
// - 右は「見出し → 枠 → 行」。行は左に名前と説明、右に選ぶ箱かスイッチ。変えた行だけ名前の横に ↺
// - たくさん並ぶもの（Providers・Apps）は、左に一覧・右に中身。折りたたみは使わない
// - つながる先は Connections の Apps に1つにまとめる（MCP サーバーも同じ一覧）。つないだものは、どのエンジンでも使える
// - 外のアプリから Octree を使う設定は、Providers の一覧のいちばん下
// - メニュー・考え中・モデルのポップアップ・切り替えの下じきは shell/agent-ui.ts と seg.ts（右パネルと共通）
// - 値はどれも裏が持つ。ここが持つのは、開いているページやメニューと、書きかけだけ
import { fold } from "../shell/search";
import { OpError } from "../api";
import { dictate, type Dictation } from "../shell/voice";
import type { AppLevel, Mode, Priority, Service, Source } from "@shared/codes";
import { CONNECT_FIELDS, CONNECT_METHOD, GOOGLE_API_URL, X_CALLBACK_URL } from "@shared/model/connect";
import type { ModelChoice } from "@shared/model/item";
import type { SettingKey, Settings } from "@shared/model/settings";
import type {
  Automation,
  ClientApp,
  Connector,
  EngineInfo,
  FoundMcpServer,
  McpServer,
  Policy,
  Rule
} from "@shared/model/world";
import type { OpInput, OpOutput } from "@shared/ops";
import {
  APP_KINDS,
  APP_LOGO,
  APPS,
  AUTOMATION_EXAMPLES,
  DEFAULT_ENDPOINT,
  HOWTO,
  KEY_FORMS,
  LICENSES,
  OPENCODE_LOGIN,
  NEWS,
  SOURCES,
  type HowtoKind,
  type KeyedApp
} from "../data/labels";
import { isRunning, once, store } from "../store";
import { appIcon, sourceMark } from "../shell/item-source";
import { logo } from "../shell/brand";
import { copyText, esc, fieldAt, inputAt, hits, keysOf, must, need, oneOf, targetOf } from "../shell/dom";
import { failText } from "../shell/failure";
import { attachTo } from "../shell/attach";
import { confirm, type Question } from "../shell/confirm";
import { FIELD, front, onKeys } from "../shell/front";
import { letGo } from "../shell/previews";
import { isReading, press, wrote, type Box } from "../shell/send";
import { showToast, toast as screenToast } from "../shell/toast";
import { tries } from "../shell/tries";
import { keepFocus, paint, repaint, whenTyped } from "../shell/paint";
import { agoLabel, isPrefKey, prefs, PREF_CHOICES, PREF_DEFAULTS } from "../shell/prefs";
import { APP_NAME, appMark } from "../shell/app-mark";
import {
  REPEAT,
  DAYS,
  TIMES,
  DATES,
  EVERY,
  freshRepeat,
  repeatLabel,
  nextLabel,
  dateShort,
  everyName,
  toggleDay,
  trimRepeat,
  timeFromKeys,
  centerCurrent,
  type RepeatDraft
} from "../shell/repeat";
import { captureSegs, playSegs, captureSwitches, playSwitches } from "../shell/seg";
import { LANGS, t as tr } from "../shell/i18n";
import { folderHtml } from "../shell/folder-path";
import { projMark } from "../shell/project-mark";
import {
  ic,
  IC as BASE_IC,
  av,
  createModelPicker,
  engineName,
  bindMotionCleanup,
  matrix,
  PERMS,
  keepInside,
  type ModelPicker
} from "../shell/agent-ui";
import { priBars, priItems } from "../shell/pri-menu";
import { SEND_LEVELS } from "../shell/sending";
import {
  composerHtml as composer,
  fitInput,
  trayHtml as tray,
  type FileRef,
  type Ref
} from "../shell/composer";

const IC = {
  ...BASE_IC,
  general: ic(
    '<path d="M2.5 5H9M12 5h1.5M2.5 11H4M7 11h6.5"/><circle cx="10.5" cy="5" r="1.5"/><circle cx="5.5" cy="11" r="1.5"/>'
  ),
  look: ic(
    '<circle cx="8" cy="8" r="5.5"/><circle cx="6" cy="6.3" r=".8" fill="currentColor"/><circle cx="9.6" cy="5.8" r=".8" fill="currentColor"/><circle cx="10.6" cy="9" r=".8" fill="currentColor"/>'
  ),
  prov: ic('<rect x="3" y="5" width="10" height="8" rx="2.5"/><path d="M8 5V2.8M6 9h.01M10 9h.01"/>'),
  thread: ic('<path d="M3 4.5h10M3 8h10M3 11.5h6"/>'),
  repeat: ic('<path d="M3 7V6a2 2 0 0 1 2-2h7.5M10.5 2l2 2-2 2M13 9v1a2 2 0 0 1-2 2H3.5M5.5 14l-2-2 2-2"/>'),
  rules: ic('<path d="M8 2.5 9.2 6.8 13.5 8 9.2 9.2 8 13.5 6.8 9.2 2.5 8 6.8 6.8Z"/>'),
  folder: ic(
    '<path d="M2.5 4.8a1.2 1.2 0 0 1 1.2-1.2h2.6l1.4 1.5h4.6a1.2 1.2 0 0 1 1.2 1.2v5.4a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2Z"/>'
  ),
  apps: appIcon,
  mcp: ic(
    '<path d="M3 9.5 9.5 3a2 2 0 0 1 2.8 2.8L6.5 11.6"/><path d="M5.5 7 10 2.5a2 2 0 0 1 2.8 2.8M8.3 13.4 12 9.7a2 2 0 0 0-2.8-2.8"/>'
  ),
  inbox: ic(
    '<path d="M2 9.5 3.8 3.6A1 1 0 0 1 4.8 3h6.4a1 1 0 0 1 1 .6L14 9.5V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z"/><path d="M2 9.5h3.2l1 1.6h3.6l1-1.6H14"/>'
  ),
  data: ic(
    '<ellipse cx="8" cy="4" rx="5" ry="1.8"/><path d="M3 4v8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V4M3 8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8"/>'
  ),
  info: ic('<circle cx="8" cy="8" r="5.5"/><path d="M8 7.2v3.6M8 5.2h.01"/>'),
  more: ic(
    '<circle cx="4" cy="8" r=".9" fill="currentColor"/><circle cx="8" cy="8" r=".9" fill="currentColor"/><circle cx="12" cy="8" r=".9" fill="currentColor"/>'
  ),
  reset: ic('<path d="M3.5 8a4.5 4.5 0 1 0 1.4-3.3"/><path d="M4.5 2.5v2.5H7"/>'),
  refresh: ic('<path d="M12.5 8A4.5 4.5 0 1 1 11.1 4.7"/><path d="M11.5 2.5v2.5H9"/>'),
  update: ic('<circle cx="8" cy="8" r="5.5"/><path d="M8 10.8V5.4M5.8 7.4 8 5.2l2.2 2.2"/>'),
  copy: ic(
    '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/>'
  ),
  ok: ic('<path d="M3.5 8.5 6.5 11.5 12.5 4.5"/>'),
  ext: ic('<path d="M5.5 10.5 10.5 5.5M6.5 5.5h4v4"/>'),
  fwd: ic('<path d="M6 3.5 10.5 8 6 12.5"/>'),
  laptop: ic('<rect x="3" y="3.5" width="10" height="7" rx="1"/><path d="M1.5 12.5h13"/>'),
  play: ic('<path d="M5.5 3.8v8.4L12 8Z"/>'),
  open: ic('<path d="M9 3h4v4M13 3 7.5 8.5M11 9.5V13H3V5h3.5"/>'),
  trash: ic('<path d="M3.5 4.5h9M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>'),
  pen: ic('<path d="M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-2.7.7.7-2.7Z"/>'),
  eye: ic(
    '<path d="M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8Z"/><circle cx="8" cy="8" r="1.9"/>'
  ),
  bell: ic('<path d="M4.5 11V7.6a3.5 3.5 0 0 1 7 0V11l1 1.1h-9Z"/><path d="M6.8 13.7a1.3 1.3 0 0 0 2.4 0"/>'),
  bellOff: ic(
    '<path d="M4.5 11V7.6a3.5 3.5 0 0 1 7 0V11l1 1.1h-9Z"/><path d="M6.8 13.7a1.3 1.3 0 0 0 2.4 0M2.5 2.5l11 11"/>'
  ),
  pause: ic('<path d="M6 4v8M10 4v8"/>'),
  arch: ic('<rect x="2.5" y="3" width="11" height="3" rx="1"/><path d="M3.5 6v6.5h9V6M6.5 8.5h3"/>'),
  out: ic('<path d="M8 10V2.5M5 5.5 8 2.5l3 3M3 10v2.5h10V10"/>'),
  clock: ic('<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.5"/>'),
  bolt: ic('<path d="M9 1.8 3.5 9h4l-.8 5.2L12.5 7h-4Z"/>'),
  back: ic('<path d="M10 3.5 5.5 8l4.5 4.5"/>')
};

// 目次（いちばん上と下は見出しなし）
export type SettingsPage =
  | "general"
  | "appearance"
  | "providers"
  | "threads"
  | "automations"
  | "rules"
  | "projects"
  | "apps"
  | "data"
  | "about";
const TOC: [heading: string | null, pages: [page: SettingsPage, name: string, icon: string][]][] = [
  [
    null,
    [
      ["general", "General", IC.general],
      ["appearance", "Appearance", IC.look]
    ]
  ],
  [
    "Agents",
    [
      ["providers", "Providers", IC.prov],
      ["threads", "Threads", IC.thread],
      ["automations", "Automations", IC.repeat]
    ]
  ],
  [
    "Inbox",
    [
      ["rules", "Rules", IC.rules],
      ["projects", "Projects", IC.folder]
    ]
  ],
  ["Connections", [["apps", "Apps", IC.apps]]],
  [
    null,
    [
      ["data", "Data", IC.data],
      ["about", "About", IC.info]
    ]
  ]
];
// ページの名前（TOC には、全部のページがある）
export const NAME = Object.fromEntries(TOC.flatMap((g) => g[1]).map(([id, n]) => [id, n])) as Record<
  SettingsPage,
  string
>;

// Providers の一覧のいちばん下（外のアプリから使う設定）と、Apps の一覧の MCP サーバー
const OUTSIDE = "outside",
  MCP = "mcp";
// 設定の検索（ページ・行・言いかえ・そのページで選んでおくもの）
export const INDEX: [page: SettingsPage, name: string, keywords: string, pick?: string][] = [
  ["general", "Notifications", "alert 通知", "notifications"],
  ["general", "Notify me about", "notification 通知", "notify"],
  ["general", "Sound", "notification 音", "sound"],
  ["general", "Count on the Dock icon", "badge 件数", "badge"],
  ["general", "Quiet hours", "night do not disturb 夜", "quiet"],
  ["general", "Morning summary", "digest 朝 まとめ", "digest"],
  ["general", "Send with", "enter keyboard 送信"],
  ["general", "Open at login", "startup 起動"],
  ["appearance", "Time format", "clock relative 時刻"],
  ["general", "Language", "english 日本語 中文 한국어 español português français deutsch 言語"],
  ["appearance", "Color scheme", "theme dark light テーマ"],
  ["appearance", "Text size", "font 文字"],
  ["appearance", "Inbox rows", "density compact 行"],
  ["appearance", "Reduce motion", "animation 動き"],
  ["appearance", "Forest on New thread", "scenery pixel 森 ドット絵 飾り"],
  [
    "providers",
    "Providers",
    "claude code codex opencode antigravity gemini grok engine version sign in エンジン"
  ],
  ["providers", "Usage", "limit plan 使用量"],
  ["providers", "Permissions", "ask before allow access install delete command 権限 許可 確認"],
  ["providers", "Models", "opus gpt hide モデル"],
  ["threads", "Model for new threads", "default モデル"],
  ["threads", "Fallback model", "usage limit 代わり"],
  ["threads", "Continue after limits reset", "usage auto resume 使用量 自動再開", "auto-resume"],
  ["threads", "Continue work after reopening", "quit restart resume 再起動 再開"],
  ["threads", "When it’s done", "mode review notify background 任せ方"],
  ["threads", "Priority", "agent decides 優先度"],
  ["automations", "Automations", "schedule repeat 自動"],
  ["rules", "Learn from what I do", "learning 学習"],
  ["rules", "New rule", "add write 決まり 書く"],
  ["projects", "Save location", "folder path directory octree 保存先 場所 フォルダ"],
  ["projects", "Projects", "color icon folder rename archive 色 アイコン フォルダ 名前"],
  ["apps", "Apps", "gmail slack github x connect reconnect つながる 接続 連携"],
  ["apps", "MCP servers", "custom tools import 自分 取り込む", MCP],
  [
    "providers",
    "Use Octree from outside",
    "cursor claude code desktop codex opencode terminal mcp connect 外 ターミナル つなぐ 接続 権限",
    OUTSIDE
  ],
  ["data", "Export", "backup 書き出し"],
  ["data", "Delete all data", "reset 消去"],
  ["about", "Check for updates", "version 更新"]
];

// 任せ方（New thread と同じ）
const MODES: [value: Mode, name: string, desc: string, icon: string][] = [
  [
    "ask_first",
    "Review first",
    "Waits for your OK in To decide",
    ic('<circle cx="8" cy="8" r="5.6"/><path d="M5.6 8.2 7.3 9.9 10.5 6.3"/>')
  ],
  [
    "act_and_notify",
    "Just notify",
    "Finishes, then leaves a summary",
    ic('<path d="M4.5 11V7.6a3.5 3.5 0 0 1 7 0V11l1 1.1h-9Z"/><path d="M6.8 13.7a1.3 1.3 0 0 0 2.4 0"/>')
  ],
  [
    "background",
    "Background",
    "Finishes quietly. Shows up in Done",
    ic('<path d="M12.8 9.9A5.2 5.2 0 1 1 6.1 3.2a4.2 4.2 0 0 0 6.7 6.7Z"/>')
  ]
];
// 選ぶ箱の1行：[値, 名前, 印, 説明]
type PickItem<V extends string = string> = [value: V, name: string, icon?: string, desc?: string];
const modeItems = MODES.map(([v, n, d, i]): PickItem<Mode> => [v, n, i, d]);
// 時刻はどこでも 0:00〜23:30 の30分刻み（数字を打つとそこへ飛ぶ）
const HOURS = TIMES.map((h): PickItem => [h, h]);
const MORN = HOURS;
const TIME_KEYS = ["quiet_from", "quiet_to", "morning_summary_at"] as const;
const TIME_MENUS = new Set<string>([...TIME_KEYS, "ed-time"]);
// スイッチの設定と、決まった値から選ぶ設定
const SWITCH_KEYS = [
  "auto_resume",
  "sound",
  "badge",
  "quiet_hours",
  "morning_summary",
  "open_at_login",
  "continue_on_open",
  "scenery",
  "learn",
  "auto_sort",
  "allow_other_apps"
] as const;
type SwitchKey = (typeof SWITCH_KEYS)[number];
type ChoiceKey = keyof typeof PREF_CHOICES;

// 決まった値（変えたら名前の横に ↺。値は shell/prefs.ts）。ページごとに「元に戻す」の対象
const DEF = PREF_DEFAULTS;
const PAGE_KEYS: Partial<Record<SettingsPage, SettingKey[]>> = {
  general: [
    "notify",
    "sound",
    "badge",
    "quiet_hours",
    "quiet_from",
    "quiet_to",
    "morning_summary",
    "morning_summary_at",
    "open_at_login",
    "open_to",
    "send_key",
    "language"
  ],
  appearance: ["theme", "text_size", "inbox_rows", "time_format", "reduce_motion", "scenery"],
  threads: [
    "auto_resume",
    "continue_on_open",
    "fallback_model",
    "default_mode",
    "default_priority",
    "show_work"
  ]
};

// onOpenThread(id)：自動の作業の最初のスレッドを開く（New thread の Automate で作ったもの）
// onAddProject・onProjectMenu：プロジェクトを足す小窓と、変えるメニュー（サイドバーと同じもの）を開く
export interface SettingsOptions {
  root: HTMLElement;
  onOpenThread: (id: string) => void;
  onAddProject: () => void;
  onProjectMenu: (id: string, button: HTMLElement) => void;
}
export interface SettingsScreen {
  open: (o?: { page?: SettingsPage | undefined; pick?: string | undefined; add?: boolean }) => void;
  connectApp: (src: Service) => void;
  reconnect: (id: string) => void;
  close: () => void;
  isOpen: () => boolean;
  flash: (id: string) => void;
  refresh: () => void;
  // 裏からできごとが届いたとき。変わったところだけを直す
  update: () => void;
}
const DIALOGS = [
  "addApp",
  "appKey",
  "github",
  "addMcp",
  "rule",
  "connect",
  "howto",
  "allow",
  "addProvider",
  "news",
  "licenses"
] as const;
type Dialog = (typeof DIALOGS)[number];
// MCP サーバーを足す・直す小窓の中身。edit：直しているもの
interface McpForm {
  name: string;
  how: "url" | "cmd";
  where: string;
  auth: "auto" | "key";
  // auth が key のときの鍵。残すのは裏だけ
  secret: string;
  edit?: McpServer;
  bad?: string | undefined;
}
const freshForm = (): McpForm => ({ name: "", how: "url", where: "", auth: "auto", secret: "" });
// 書いている決まり。rule：直しているもの
interface RuleForm {
  rule: Rule | undefined;
  text: string;
}
// 作っている・直している自動の作業
interface AutoDraft {
  // 直しているもの。新しく作るときはない
  old?: Automation;
  // 作るのを待つあいだに書き足していた。old は、そのときできたもの
  grown?: boolean;
  text: string;
  refs: FileRef[];
  // 直すとき、残す添付（もう裏にあるもの）
  kept: Automation["attachments"];
  repeat: RepeatDraft;
  mode: Mode;
  // マイクで聞き取っている
  rec?: boolean;
  choice?: ModelChoice;
}
interface RowOptions {
  id?: string;
  lead?: string;
  t: string;
  // t は人が書いた名前（訳さない）
  own?: boolean;
  d?: string;
  c?: string;
  // 設定のキー。変えてあれば、名前の横に ↺ を出す
  k?: SettingKey;
  cls?: string;
}
interface SectionOptions {
  act?: string;
  p?: string;
  card?: boolean;
  cls?: string;
  id?: string;
  fill?: boolean;
}
interface PickOptions {
  sm?: boolean;
  wide?: boolean;
  left?: boolean;
}
type MoreItem = [act: string, name: string, icon: string, danger?: boolean] | "hr";
// 外枠の部品。開いたときに1回だけ作る
interface Frame {
  modal: HTMLElement;
  q: HTMLInputElement;
  nav: HTMLElement;
  head: HTMLElement;
  scroll: HTMLElement;
  doc: HTMLElement;
  toasts: HTMLElement;
  dlg: HTMLElement;
}
export function initSettings({
  root,
  onOpenThread,
  onAddProject,
  onProjectMenu
}: SettingsOptions): SettingsScreen {
  const picker = createModelPicker();
  const autoPicker = createModelPicker(); // 自動の作業を作る画面のモデル
  const P = (): ModelPicker => (newAuto ? autoPicker : picker);

  let page: SettingsPage = "general";
  let menu: string | null = null; // 開いている小さいメニュー
  let shownMenu: string | null = null;
  let entering = false;
  let q = ""; // 目次の検索
  let flash: string | null = null; // 検索や知らせの帯から来たとき、少し光らせる行
  let busy: string | null = null; // 「考え中」を出している相手
  let copied: string | null = null;
  let toastHtml = "";
  let toastTimer = 0;
  let keyFor: {
    src: KeyedApp;
    v: string[];
    bad?: string;
    api?: boolean;
    only?: boolean;
    retry?: boolean;
  } | null = null; // 鍵を入れているアプリ。only：はじめての画面から来た
  let browserWait: { src: Service; retryId?: string | undefined } | null = null;
  let github: { code?: string; url?: string; copied?: boolean; only: boolean; retry: boolean } | null = null;
  let dlg: Dialog | null = null; // 開いている小窓
  let form = freshForm();
  let appSel = store.data.connectors[0]?.id;
  let provSel = store.data.engines[0]?.id;
  let client: HowtoKind = "claude_code"; // つなぎ方を見せているアプリ
  // ログインしに来るのを待っているアプリ。同じ相手なら、写し直しても待ち直さない
  let made: { kind: HowtoKind; id: string; url: string } | null = null;
  // つなごうとしているアプリと、選んでいる「どこまでできるか」
  let allow: { id: string; level: AppLevel } | null = null;
  const asked = new Set<string>(); // つなごうとしていると、もう伝えたもの
  let autoVoice: Dictation | null = null;
  let newAuto: AutoDraft | null = null; // 作っている・直している自動の作業（書きかけ）。ここで作ったものは今すぐは動かない
  let updateState: "idle" | "busy" | "done" | "restart" = "idle";
  let ruleForm: RuleForm | null = null; // 決まりを書く・直す小窓
  let autoKeep: AutoDraft | null = null; // 途中で閉じた、書きかけの自動の作業
  let lastFocus: HTMLElement | null = null;
  let closing = false;
  let closeAfter = false; // はじめての画面から、鍵の要らないアプリをつないでいる。つながったら設定も閉じる
  const known = new Set(store.data.rules.map((r) => r.id)); // 開いたときからある決まり。ほかは New の印を付ける
  let sizes: OpOutput<"get_storage"> | null = null;
  // いまの版と、いちばん新しい版（Check for updates で調べたもの）
  let version = NEWS.version,
    latest = NEWS.version;
  let mdDetail = false; // 狭いとき（左に一覧・右に中身が並ばない）：中身を出しているか
  let navOpen = false; // 狭いとき：アイコンだけの目次を広げているか
  const shownMail = new Set<string>(); // 押して見せているメールアドレス（閉じると、また隠す）

  const isOpen = (): boolean => !root.hidden;
  const v = (): Settings => prefs();
  const installed = (): EngineInfo[] => store.data.engines.filter((g) => g.state !== "not_installed");
  const liveEngines = (): EngineInfo[] => installed().filter((g) => g.enabled);
  function fallbackName(engine: "codex" | "claude_code") {
    if (!store.data.live) return engine === "codex" ? "GPT-5.5" : "Claude Sonnet 5.5";
    return store.engine(engine)?.models.find((m) => !m.hidden)?.label ?? engineName(engine);
  }
  const engName = (g: EngineInfo): string => engineName(g.engine);
  const behind = (g: EngineInfo): boolean => !!g.latest_version && g.version !== g.latest_version;
  // 押したボタンに書いてある id から、もとのものを探す
  const engineBy = (id: string | undefined): EngineInfo | undefined =>
    store.data.engines.find((g) => g.id === id);
  const connBy = (id: string | undefined): Connector | undefined => store.connector(id);
  const mcpBy = (id: string | undefined): McpServer | undefined =>
    store.data.mcp_servers.find((m) => m.id === id);
  const autoBy = (id: string | undefined): Automation | undefined => store.automation(id);
  const ruleBy = (id: string | undefined): Rule | undefined => store.data.rules.find((r) => r.id === id);
  // つながる先ごとの、任せる範囲
  const policyOf = (c: Connector, kind: Policy["kind"], target: string | null): Policy["level"] =>
    store.data.policies.find((q) => q.connector_id === c.id && q.kind === kind && q.target === target)
      ?.level ?? "human_first";

  // ---------- 裏に頼む ----------
  // いまの画面のまま頼んで、できごとで描き直す。終わったら true。同じ相手の、前の仕事の途中なら false
  // after の here：頼んだときの場所を、まだ見ているか。よそへ移っていたら、画面はそのままにする
  type After<T> = (out: T, here: boolean) => void;
  async function run<T>(key: string, work: () => Promise<T>, after?: After<T>): Promise<boolean> {
    const still = place();
    const out = await once(key, work);
    if (out === undefined) return false;
    const here = still();
    after?.(out, here);
    if (!here) quiet();
    // 中身の変わりは、できごとでもう描き直してある。目立たせる行や小窓があるときだけ、はじめから描く
    else
      whenTyped(() => {
        if (!isOpen()) return;
        if (!flash && !entering && shownDlg === dlg) quiet();
        else render();
      });
    return true;
  }
  // 断られたら、理由を設定の中の知らせに出す
  function ask<T>(key: string, title: string, work: () => Promise<T>, after?: After<T>): void {
    run(key, work, after).catch((error: unknown) => sorry(title, error));
  }
  // 消す・外す前に、1枚はさむ。閉じたら、開いたボタン（from のセレクタ）に戻る。なくなっていたら、設定の小窓に
  function sure<T>(
    q: Pick<Question, "title" | "act" | "forever" | "name">,
    from: string,
    key: string,
    work: () => Promise<T>,
    after?: After<T>
  ): void {
    confirm({
      ...q,
      aim: { at: q.name },
      work: () => run(key, work, after),
      back: () => root.querySelector<HTMLElement>(from) ?? el?.modal ?? null
    });
  }
  // いま見ている場所。終わるまでに時間のかかる仕事は、頼んだ場所にまだいるときだけ画面を変える
  let visit = 0;
  function place(): () => boolean {
    const now = (): unknown[] => [visit, page, dlg, keyFor, form, ruleForm, newAuto];
    const from = now();
    return () => isOpen() && !closing && now().every((x, i) => x === from[i]);
  }
  // いま書いている欄
  const inField = (): Element | null =>
    document.activeElement?.matches("input, textarea") ? document.activeElement : null;
  // 書いている途中の欄を触らずに描き直す
  const quiet = (): void =>
    whenTyped(() => {
      if (isOpen() && !closing) keepFocus(root, () => render(true));
    });
  function sorry(title: string, error: unknown, at?: string): void {
    toast(`<b>${esc(title)}</b><div class="tr">${esc(failText(error, { at: at ?? title }))}</div>`);
    quiet();
  }

  // ---------- 部品 ----------
  const rsBtn = (k: SettingKey): string =>
    v()[k] !== DEF[k]
      ? `<button type="button" class="st-rs" data-st-reset="${k}" aria-label="Reset to default">${IC.reset}</button>`
      : "";
  const row = ({ id, lead = "", t, own, d = "", c = "", k, cls = "" }: RowOptions): string =>
    `<div class="st-row${cls ? " " + cls : ""}${flash && flash === id ? " is-flash" : ""}"${id ? ` data-st-row="${esc(id)}"` : ""}>${lead ? `<span class="lead">${lead}</span>` : ""}<div class="tx"><div class="st-tt"${own ? ' translate="no"' : ""}>${t}${k ? rsBtn(k) : ""}</div>${d ? `<div class="st-ds">${d}</div>` : ""}</div>${c ? `<div class="ctl">${c}</div>` : ""}</div>`;
  const sec = (
    title: string,
    body: string,
    { act = "", p = "", card = true, cls = "", id = "", fill = false }: SectionOptions = {}
  ): string =>
    `<section class="st-sec${fill ? " is-fill" : ""}"${id ? ` data-st-row="${esc(id)}"` : ""}>${title ? `<div class="st-sec-h"><h2>${title}</h2><span class="grow"></span>${act}</div>` : ""}${p ? `<p class="st-sec-p">${p}</p>` : ""}${card ? `<div class="st-card${cls ? " " + cls : ""}">${body}</div>` : body}</section>`;
  const sw = (k: string, on: boolean, label: string): string =>
    `<button type="button" class="st-sw${on ? " is-on" : ""}" data-st-sw="${esc(k)}" role="switch" aria-checked="${on}" aria-label="${esc(label)}"><i></i></button>`;
  const swv = (k: SwitchKey, label: string): string => sw(k, v()[k], label);
  function dd(
    id: string,
    items: PickItem[],
    cur: string,
    anim: boolean,
    { sm = false, wide = false, left = false }: PickOptions = {}
  ): string {
    const open = menu === id;
    const c = must(items.find((x) => x[0] === cur) || items[0], id);
    return `<span class="st-anc"><button type="button" class="st-dd${sm ? " is-sm" : ""}${open ? " is-on" : ""}" data-st-menu="${esc(id)}" aria-expanded="${open}"><span class="v">${c[2] || ""}${esc(c[1])}</span>${IC.chev}</button>${open ? `<div class="ak-menu${left ? "" : " is-right"}${wide ? " is-wide" : ""}${items.length > 12 ? " is-scroll" : ""}${anim ? " is-new" : ""}" role="menu"${wide ? "" : ' style="min-width:100%"'}>${items.map(([val, n, pre, d]) => `<button type="button" class="ak-mi${cur === val ? " is-cur" : ""}" role="menuitem" data-st-pick="${esc(`${id}|${val}`)}">${pre || ""}<span class="tx">${esc(n)}${d ? `<small>${esc(d)}</small>` : ""}</span>${cur === val ? '<span class="chk">✓</span>' : ""}</button>`).join("")}</div>` : ""}</span>`;
  }
  const ddv = <K extends ChoiceKey>(
    k: K,
    items: PickItem<Settings[K]>[],
    anim: boolean,
    o?: PickOptions
  ): string => dd(k, items, v()[k], anim, o);
  // いくつでも選べるメニュー（押しても閉じない）
  function multi(id: string, label: string, items: string[], sel: string[], anim: boolean): string {
    const open = menu === id;
    const txt =
      sel.length === items.length
        ? `All ${label.toLowerCase()}`
        : !sel.length
          ? "None"
          : sel.slice(0, 2).join(", ") + (sel.length > 2 ? ` +${sel.length - 2}` : "");
    const search = items.length > 8;
    const selected = new Set(sel);
    const rows = open
      ? items
          .map((x, i) => {
            const on = selected.has(x);
            return `<button type="button" id="st-scope-${i}" class="ak-mi" role="menuitemcheckbox" aria-checked="${on}" data-st-multi="${esc(x)}">${search ? "" : `<span class="st-check${on ? " is-on" : ""}">${IC.ok}</span>`}<span class="tx" translate="no">${esc(x)}</span>${search && on ? IC.ok : ""}</button>`;
          })
          .join("")
      : "";
    const list = search
      ? `<label class="st-find">${IC.search}<input data-st-find="${esc(id)}" placeholder="Search ${label.toLowerCase()}" aria-label="Search ${label.toLowerCase()}" autocomplete="off" spellcheck="false"></label>
      <div class="st-scopes">${rows}<div class="st-empty-scope" hidden>No matches</div></div>`
      : `<h5>${label}</h5>${rows}`;
    return `<span class="st-anc"><button type="button" class="st-dd${open ? " is-on" : ""}" data-st-menu="${esc(id)}" aria-expanded="${open}"><span class="v">${esc(txt)}</span>${IC.chev}</button>${open ? `<div class="ak-menu is-right${search ? " st-scope-menu" : ""}${anim ? " is-new" : ""}" role="menu" style="min-width:210px">${list}</div>` : ""}</span>`;
  }
  function filterScopes(input: HTMLInputElement, active?: string): void {
    const needle = fold(input.value.trim());
    let count = 0;
    root.querySelectorAll<HTMLElement>("[data-st-multi]").forEach((row) => {
      row.hidden = !fold(row.dataset.stMulti ?? "").includes(needle);
      row.classList.toggle("is-active", row.id === active && !row.hidden);
      if (!row.hidden) count++;
    });
    need(root, ".st-empty-scope").hidden = count !== 0;
    if (!active) need(root, ".st-scopes").scrollTop = 0;
  }
  function scopeKey(e: KeyboardEvent, field: HTMLInputElement): boolean {
    if (e.isComposing) return true;
    if (e.key === "Escape" && field.value) {
      e.preventDefault();
      field.value = "";
      filterScopes(field);
      return true;
    }
    if (!["ArrowUp", "ArrowDown", "Enter"].includes(e.key)) return false;
    e.preventDefault();
    const rows = [...root.querySelectorAll<HTMLElement>("[data-st-multi]:not([hidden])")];
    if (!rows.length) return true;
    const at = rows.findIndex((r) => r.classList.contains("is-active"));
    if (e.key === "Enter") rows[Math.max(0, at)]?.click();
    else {
      const next = e.key === "ArrowUp" ? (at <= 0 ? rows.length - 1 : at - 1) : (at + 1) % rows.length;
      rows[at]?.classList.remove("is-active");
      rows[next]?.classList.add("is-active");
      rows[next]?.scrollIntoView({ block: "nearest" });
    }
    return true;
  }
  function more(id: string, items: MoreItem[], anim: boolean): string {
    const open = menu === id;
    return `<span class="st-anc"><button type="button" class="st-ib${open ? " is-on" : ""}" data-st-menu="${esc(id)}" aria-label="More" aria-expanded="${open}">${IC.more}</button>${open ? `<div class="ak-menu is-right${anim ? " is-new" : ""}" role="menu" style="min-width:170px">${items.map((it) => (it === "hr" ? '<div class="hr"></div>' : `<button type="button" class="ak-mi" role="menuitem" data-st-act="${it[0]}"${it[3] ? ' style="color:var(--st-danger)"' : ""}>${it[2]}<span class="tx">${it[1]}</span></button>`)).join("")}</div>` : ""}</span>`;
  }
  // メールアドレスはぼかして出す。押すと見える（もう一度押すと隠す）
  const mail = (key: string, m: string): string => {
    const on = shownMail.has(key);
    return `<button type="button" class="st-mask${on ? " is-shown" : ""}" data-st-reveal="${esc(key)}" aria-label="${on ? esc(m) : "Email hidden. Click to show"}"><span aria-hidden="true">${esc(m)}</span></button>`;
  };
  // 一覧の中（押すと行を選ぶ）では、ぼかしだけ。見せるのは右の中身で
  const mailText = (key: string, m: string): string =>
    `<span class="st-mask is-text${shownMail.has(key) ? " is-shown" : ""}"><span aria-hidden="true">${esc(m)}</span></span>`;
  // 狭いときだけ出る「← 一覧へ戻る」
  const backBtn = (name: string): string =>
    `<button type="button" class="st-back" data-st-mdback>${IC.back}${name}</button>`;
  const think = (t: string): string => `<span class="ak-think sm">${matrix("orbit")}${t}…</span>`;
  const mark = (src: Source): string => `<span class="st-mark">${sourceMark(src)}</span>`;
  const pav = (g: EngineInfo): string => `<span class="st-pav">${logo(g.engine)}</span>`;
  const usedBy = (): string =>
    `<div class="st-used"><span class="av">${liveEngines()
      .map((g) => av(g.engine))
      .join(
        ""
      )}</span><span class="st-ds" style="margin:0">${liveEngines().map(engName).join(", ")}</span></div>`;
  const copyBtn = (k: string): string =>
    `<button type="button" class="st-ib" data-st-copy="${esc(k)}" aria-label="Copy">${copied === k ? IC.ok : IC.copy}</button>`;

  // ---------- General ----------
  function general(anim: boolean): string {
    return (
      sec(
        "Language",
        row({
          id: "lang",
          t: "Display language",
          d: "Buttons, menus, and notices. What people and agents write stays as it is.",
          k: "language",
          c: ddv("language", LANGS, anim)
        })
      ) +
      sec(
        "Notifications",
        row({
          id: "notifications",
          t: "Notifications",
          d: store.notificationBlocked ? "Turned off in macOS" : "When something lands in To decide.",
          k: "notify",
          c:
            (store.notificationBlocked
              ? '<button type="button" class="st-btn is-sm" data-st-notification-settings>Open settings</button>'
              : "") + sw("notify", v().notify !== "off", "Notifications")
        }) +
          (v().notify === "off"
            ? ""
            : row({
                id: "notify",
                t: "Notify me about",
                c: ddv(
                  "notify",
                  [
                    ["all", "Anything that needs me", IC.bell],
                    ["urgent", "Only Urgent and High", priBars("high")]
                  ],
                  anim
                )
              }) +
              row({
                id: "sound",
                t: "Sound",
                d: "Play a sound with each notification.",
                k: "sound",
                c: swv("sound", "Sound")
              }) +
              row({
                id: "badge",
                t: "Count on the Dock icon",
                d: "How many items are waiting in To decide.",
                k: "badge",
                c: swv("badge", "Count on the Dock icon")
              }) +
              row({
                id: "quiet",
                t: "Quiet hours",
                d: "No notifications at night. Urgent still comes through.",
                k: "quiet_hours",
                c: `${v().quiet_hours ? `${dd("quiet_from", HOURS, v().quiet_from, anim, { sm: true })}<span style="color:var(--muted)">–</span>${dd("quiet_to", MORN, v().quiet_to, anim, { sm: true })}` : ""}${swv("quiet_hours", "Quiet hours")}`
              }) +
              row({
                id: "digest",
                t: "Morning summary",
                d: "One notification with what’s waiting.",
                k: "morning_summary",
                c: `${v().morning_summary ? dd("morning_summary_at", MORN, v().morning_summary_at, anim, { sm: true }) : ""}${swv("morning_summary", "Morning summary")}`
              })),
        { cls: "st-notifications" }
      ) +
      sec(
        "Startup",
        row({
          id: "login",
          t: "Open at login",
          d: "Start the app when you log in to your Mac.",
          k: "open_at_login",
          c: swv("open_at_login", "Open at login")
        }) +
          row({
            t: "Open to",
            d: "What you see first when the app opens.",
            k: "open_to",
            c: ddv(
              "open_to",
              [
                ["to_decide", "To decide"],
                ["last", "Where I left off"]
              ],
              anim
            )
          })
      ) +
      sec(
        "Writing",
        row({
          id: "send",
          t: "Send with",
          d:
            v().send_key === "enter"
              ? "Enter sends. Shift + Enter adds a new line."
              : "⌘ + Enter sends. Enter adds a new line.",
          k: "send_key",
          c: ddv(
            "send_key",
            [
              ["enter", "Enter"],
              ["cmd_enter", "⌘ Enter"]
            ],
            anim
          )
        })
      )
    );
  }

  // ---------- Appearance ----------
  function appearance(anim: boolean): string {
    const pane = (c: string): string =>
      `<div class="p ${c}"><div class="s"><i style="width:80%"></i><i></i><i style="width:60%"></i></div><div class="m"><i style="width:55%"></i><i style="width:80%"></i><i style="width:40%"></i><div class="cmp"><b></b></div></div></div>`;
    const win = (k: Settings["theme"]): string =>
      k === "system" ? pane("lt") + pane("dk half") : pane(k === "light" ? "lt" : "dk");
    return (
      sec(
        `Color scheme${rsBtn("theme")}`,
        `<div class="st-schemes">${(
          [
            ["system", "System"],
            ["light", "Light"],
            ["dark", "Dark"]
          ] as const
        )
          .map(
            ([k, n]) =>
              `<button type="button" class="st-scheme${v().theme === k ? " is-on" : ""}" data-st-set="theme|${k}" aria-pressed="${v().theme === k}"><span class="st-win">${win(k)}</span>${n}</button>`
          )
          .join("")}</div>`,
        { card: false, id: "theme" }
      ) +
      sec(
        "Interface",
        row({
          id: "size",
          t: "Text size",
          d: "Everywhere in the app.",
          k: "text_size",
          c: ddv(
            "text_size",
            [
              ["small", "Small"],
              ["default", "Default"],
              ["large", "Large"]
            ],
            anim
          )
        }) +
          row({
            id: "rows",
            t: "Inbox rows",
            d:
              v().inbox_rows === "two_lines"
                ? "Title on top, what it needs below."
                : "Everything on one line. More fit on screen.",
            k: "inbox_rows",
            c: ddv(
              "inbox_rows",
              [
                ["one_line", "One line"],
                ["two_lines", "Two lines"]
              ],
              anim
            )
          }) +
          row({
            id: "time",
            t: "Time format",
            d: v().time_format === "relative" ? "Shown like “3m”." : "Shown like “14:05”.",
            k: "time_format",
            c: ddv(
              "time_format",
              [
                ["relative", "Relative"],
                ["clock", "Clock"]
              ],
              anim
            )
          }) +
          row({
            id: "motion",
            t: "Reduce motion",
            d: "System follows your Mac.",
            k: "reduce_motion",
            c: ddv(
              "reduce_motion",
              [
                ["system", "System"],
                ["on", "On"],
                ["off", "Off"]
              ],
              anim
            )
          }) +
          row({
            id: "scenery",
            t: "Forest on New thread",
            d: "A small pixel-art forest at the bottom.",
            k: "scenery",
            c: swv("scenery", "Forest on New thread")
          })
      )
    );
  }

  // ---------- Agents › Providers（左に一覧・右に中身） ----------
  function providers(anim: boolean): string {
    const engines = store.data.engines;
    // エンジンが1つもなくても、見出しと「Add provider」は出す
    const outside = provSel === OUTSIDE;
    const g = outside
      ? undefined
      : (engineBy(provSel) ?? engines.find((e) => e.state !== "not_installed") ?? engines[0]);
    const list =
      engines
        // まだ入っていないものは「Add provider」の中に並べる。選んだときだけ、入れ方をここに出す
        .filter((e) => e.state !== "not_installed" || e.id === g?.id)
        .map((e) => {
          const on = g?.id === e.id ? " is-on" : "";
          if (e.state === "not_installed")
            return `<div class="st-mi${on}" data-st-prov="${esc(e.id)}"><span class="st-pav is-miss">${logo(e.engine)}</span><div class="tx"><div class="nm">${engName(e)}</div><div class="st-ds">Not installed</div></div></div>`;
          const out = e.state === "signed_out";
          return `<div class="st-mi${on}" data-st-prov="${esc(e.id)}">${pav(e)}<div class="tx"><div class="nm">${engName(e)}<span class="st-mono">v${esc(e.version ?? "")}</span>${behind(e) ? `<span class="up" role="img" aria-label="Update available">${IC.update}</span>` : ""}</div><div class="st-ds${out ? " is-warn" : ""}">${out ? "Signed out" : e.engine === "opencode" ? `${e.models.length} models` : `Signed in · ${esc(e.plan ?? "")}`}</div></div>${sw("eng-" + e.id, e.enabled, `Use ${engName(e)}`)}</div>`;
        })
        .join("") +
      `<button type="button" class="st-md-add" data-st-addprov>${IC.plus}Add provider</button>${outsideItem()}`;
    const det = outside
      ? outsideHtml(anim)
      : !g
        ? ""
        : g.state === "not_installed"
          ? missingHtml(g)
          : engineHtml(g, anim);
    const checked = Math.max(0, ...engines.map((e) => e.checked_at ?? 0));
    const act = `${installed().some(behind) ? '<button type="button" class="st-tb" data-st-updall>Update all</button>' : ""}${busy === "checkall" ? `<span class="st-tb">${think("Checking")}</span>` : `<button type="button" class="st-tb" data-st-checkall>${IC.refresh}${engines.length ? `Checked ${agoLabel(checked)}` : "Check again"}</button>`}`;
    return sec(
      "Providers",
      `<div class="st-md${mdDetail ? " show-detail" : ""}"><div class="st-md-list">${list}</div><div class="st-md-detail${detailCls("prov:" + (g?.id ?? provSel ?? ""))}">${det}</div></div>`,
      { card: false, act, fill: true }
    );
  }
  function missingHtml(g: EngineInfo): string {
    return `${backBtn("Providers")}<div class="st-dh"><span class="st-pav is-miss">${logo(g.engine)}</span><b>${engName(g)}</b></div>
        <div class="st-dsec"><h3>Install</h3><div class="st-drow"><div class="tx"><div class="st-ds">Run this in Terminal, then check again.</div></div><div class="ctl">${busy === g.id ? think("Checking") : `<button type="button" class="st-btn is-sm" data-st-recheck="${esc(g.id)}">${IC.refresh}Check again</button>`}</div></div><div class="st-code"><span class="st-mono">${esc(g.install_command ?? "")}</span>${copyBtn("inst-" + g.id)}</div></div>`;
  }
  function engineHtml(g: EngineInfo, anim: boolean): string {
    const id = esc(g.id),
      plan = esc(g.plan ?? ""),
      account = mail("acct-" + g.id, g.account ?? "");
    const hidden = g.models.filter((m) => m.hidden).length;
    const tools = [
      ...store.data.connectors
        .filter((c) => c.agents_allowed && c.enabled && c.state === "connected")
        .map((c) => `<span class="st-chip">${sourceMark(c.service)}${esc(SOURCES[c.service].name)}</span>`),
      ...store.data.mcp_servers
        .filter((m) => m.enabled && m.state !== "needs_sign_in")
        .map((m) => `<span class="st-chip">${IC.mcp}${esc(m.name)}</span>`)
    ];
    // 使い切ったときの代わり（Threads › Fallback model）
    const fb = {
      none: "It waits until it resets",
      codex: "New threads switch to " + fallbackName("codex"),
      claude: "New threads switch to " + fallbackName("claude_code")
    }[v().fallback_model];
    const meter = ({ window: n, percent, resets }: EngineInfo["usage"][number]): string =>
      `<div class="st-drow is-use"><div class="tx"><div class="st-use-h"><span class="st-tt">${esc(n)}</span><span class="st-ds">${percent}% used${resets ? " · " + esc(resets) : percent ? "" : " · Not used yet"}</span></div><div class="st-meter${percent >= 80 ? " is-hi" : ""}"><i style="width:${Math.min(100, percent)}%"></i></div></div></div>`;
    const update =
      busy === g.id
        ? think("Updating")
        : behind(g)
          ? `<button type="button" class="st-btn is-sm is-pri" data-st-update="${id}">${IC.out}Update now</button>`
          : '<span class="st-state">Up to date</span>';
    // OpenCode は、アカウントも使用量も教えてくれない。相手や鍵を足すのは、ターミナルの中
    const own =
      g.engine === "opencode"
        ? `<div class="st-dsec"><h3>Status</h3><div class="st-drow"><div class="tx">${g.state === "signed_out" ? '<div class="st-tt">Signed out</div>' : `<div class="st-ds">${g.models.length} models</div>`}${behind(g) ? `<div class="st-ds" style="color:color-mix(in srgb,var(--accent) 85%,var(--fg))">v${esc(g.latest_version ?? "")} is available</div>` : ""}</div><div class="ctl">${update}</div></div></div>
        <div class="st-dsec"><h3>Account</h3><div class="st-drow"><div class="tx"><div class="st-ds">To add an account or a key, run this in Terminal, then check again.</div></div><div class="ctl">${busy === g.id ? think("Checking") : `<button type="button" class="st-btn is-sm" data-st-recheck="${id}">${IC.refresh}Check again</button>`}</div></div><div class="st-code"><span class="st-mono">${OPENCODE_LOGIN}</span>${copyBtn("login-" + g.id)}</div></div>`
        : "";
    const status =
      g.state === "signed_out"
        ? `<div class="st-dsec"><h3>Status</h3><div class="st-drow"><div class="tx"><div class="st-tt">Signed out</div><div class="st-ds">New threads can’t use it until you sign in.</div></div><div class="ctl">${busy === "in-" + g.id ? think("Waiting for your browser") : `<button type="button" class="st-btn is-sm is-pri" data-st-engin="${id}">Sign in</button>`}</div></div></div>`
        : `<div class="st-dsec"><h3>Status</h3><div class="st-drow"><div class="tx"><div class="st-ds">${g.account ? `Signed in as ${account}` : "Signed in"}${plan ? ` · ${plan}` : ""}</div>${behind(g) ? `<div class="st-ds" style="color:color-mix(in srgb,var(--accent) 85%,var(--fg))">v${esc(g.latest_version ?? "")} is available</div>` : ""}</div><div class="ctl">${update}</div></div></div>
        ${g.usage.length || plan ? `<div class="st-dsec"><h3>Usage${plan ? ` <small>· ${plan}</small>` : ""}</h3>${g.usage.map(meter).join("")}<div class="st-drow"><div class="tx"><div class="st-ds">When it runs out: ${esc(fb)}</div></div><div class="ctl"><button type="button" class="st-btn is-sm is-ghost" data-st-page="threads">Fallback${IC.fwd}</button></div></div></div>` : ""}
        <div class="st-dsec"><h3>Account</h3><div class="st-drow"><div class="tx">${g.account ? `<div class="st-tt">${account}</div>` : ""}<div class="st-ds">Uses the plan you already pay for. To use another account, sign out and sign in again.</div></div><div class="ctl"><button type="button" class="st-btn is-sm is-ghost" data-st-engout="${id}">Sign out</button></div></div></div>`;
    return `${backBtn("Providers")}<div class="st-dh">${pav(g)}<b>${engName(g)}</b><span class="grow"></span><span class="st-mono" style="color:var(--muted)">v${esc(g.version ?? "")}</span></div>
        ${own || status}
        <div class="st-dsec"><h3>Permissions</h3><div class="st-drow is-inline"><div class="tx"><div class="st-tt">New threads</div></div><div class="ctl">${dd(
          "perm-" + g.id,
          PERMS.map((x): PickItem => [x.id, x.name, x.icon, x.desc]),
          g.default_permission,
          anim,
          { wide: true }
        )}</div></div></div>
        <div class="st-dsec"><h3>Models <small>· ${g.models.length} models${hidden ? ` · ${hidden} hidden` : ""}</small></h3>${g.models
          .map(
            (m) =>
              `<div class="st-drow is-model${m.hidden ? " is-off" : ""}"><div class="tx"><div class="st-tt">${esc(m.label)}</div></div><div class="ctl">${sw(`model|${g.id}|${m.name}`, !m.hidden, `Show ${m.name}`)}</div></div>`
          )
          .join("")}</div>
        <div class="st-dsec"><h3>What it can use</h3><div class="st-drow"><div class="tx"><div class="st-ds">From Connections. Its own settings stay as they are.</div><div class="st-chips">${tools.join("") || '<span class="st-ds">Nothing yet</span>'}</div></div><div class="ctl"><button type="button" class="st-btn is-sm is-ghost" data-st-page="apps">Connections${IC.fwd}</button></div></div></div>`;
  }

  // ---------- Agents › Threads ----------
  function threads(anim: boolean): string {
    return (
      sec(
        "New threads",
        row({
          id: "model",
          t: "Model",
          d: "Where new threads start. You can change it in the box.",
          c: `<span class="st-anc" style="position:static">${picker.trigHtml(menu === "model")}</span>${menu === "model" ? picker.html(anim) : ""}`,
          cls: "has-pop"
        }) +
          row({
            id: "fallback",
            t: "Fallback model",
            d: "Used when the main model’s plan runs out.",
            k: "fallback_model",
            c: ddv(
              "fallback_model",
              [
                ["none", "None"],
                ["codex", fallbackName("codex"), av("codex")],
                ["claude", fallbackName("claude_code"), av("claude_code")]
              ],
              anim
            )
          }) +
          row({
            id: "defMode",
            t: "When it’s done",
            d: "How much it checks with you before finishing.",
            k: "default_mode",
            c: ddv("default_mode", modeItems, anim, { wide: true })
          }) +
          row({
            id: "pri",
            t: "Priority",
            d: "Agent decides sets it from what you write.",
            k: "default_priority",
            c: ddv("default_priority", priItems, anim)
          })
      ) +
      sec(
        "While it works",
        row({
          id: "auto-resume",
          t: "Continue after limits reset",
          d: "Resume paused threads when the reset time is known.",
          k: "auto_resume",
          c: swv("auto_resume", "Continue after limits reset")
        }) +
          row({
            t: "Continue work after reopening",
            k: "continue_on_open",
            c: swv("continue_on_open", "Continue work after reopening")
          }) +
          row({
            id: "stream",
            t: "Show the work",
            d:
              v().show_work === "live"
                ? "Steps and text appear while the agent works."
                : "Only the result appears.",
            k: "show_work",
            c: ddv(
              "show_work",
              [
                ["live", "As it happens"],
                ["when_done", "When it’s finished"]
              ],
              anim
            )
          })
      )
    );
  }

  // ---------- Agents › Automations ----------
  // 作る・直すページ：書く欄と、いつ・終わったら
  function autoForm(a: AutoDraft, anim: boolean): string {
    const r = a.repeat,
      o = { sm: true };
    const f = (t: string, c: string): string =>
      `<div class="st-row"><div class="tx"><div class="st-tt">${t}</div></div><div class="ctl">${c}</div></div>`;
    return (
      composer({
        cls: "nt-cmp is-hero st-cmp",
        input: "data-st-autoin",
        text: a.text,
        placeholder: "What should it do?",
        aria: "What should it do?",
        refs: [...a.kept, ...a.refs],
        unrefAttr: "data-st-unref",
        rec: !!a.rec,
        tray: menu === "autotray" ? tray({ anim }) : "",
        trayOn: menu === "autotray",
        picker: autoPicker,
        modelOn: menu === "model",
        anim,
        noSend: true
      }) +
      `<div class="st-card st-autorows">
        ${f(
          "Repeat",
          dd(
            "ed-freq",
            REPEAT.map(([k, n]): PickItem => [k, n]),
            r.kind,
            anim,
            o
          )
        )}
        ${r.kind === "weekly" ? f("Days", `<span class="nt-days">${DAYS.map(([k, n]) => `<button type="button" class="${r.days.includes(k) ? "is-on" : ""}" aria-pressed="${r.days.includes(k)}" data-st-day="${k}">${n}</button>`).join("")}</span>`) : ""}
        ${
          r.kind === "monthly"
            ? f(
                "Date",
                dd(
                  "ed-date",
                  DATES.map((d): PickItem => [String(d), dateShort(d)]),
                  String(r.date),
                  anim,
                  o
                )
              )
            : ""
        }
        ${
          r.kind === "hourly"
            ? f(
                "Interval",
                dd(
                  "ed-every",
                  EVERY.map((n): PickItem => [String(n), everyName(n)]),
                  String(r.every),
                  anim,
                  o
                )
              )
            : ""
        }
        ${r.kind !== "similar" && r.kind !== "hourly" ? f("Time", dd("ed-time", HOURS, r.time, anim, o)) : ""}
        ${f("When it’s done", dd("ed-mode", modeItems, a.mode, anim, o))}
      </div>`
    );
  }
  // 読んでいる途中のファイルがあれば、まだ何も書いていなくても書きかけ
  const canSave = (a: AutoDraft): boolean =>
    !!a.text.trim() || a.refs.length > 0 || a.kept.length > 0 || isReading(a.refs);
  const autoKey = (a: AutoDraft): string => (a.old ? `auto:${a.old.id}` : "auto");
  // 書く欄。残したあとをどうするかは saveAuto が決めるので、ここでは何も消さない
  const autoBox = (a: AutoDraft): Box => ({
    key: autoKey(a),
    owner: a.refs,
    read: () => ({ text: a.text, refs: a.refs }),
    write: () => {},
    filled: () => a.kept.length > 0
  });
  const noteAuto = (a: AutoDraft): void =>
    wrote(autoKey(a), a, a.refs.length > 0 || a.kept.length > 0 || isReading(a.refs));
  const autoBtns = (a: AutoDraft): string =>
    `<button type="button" class="st-btn" data-st-autocancel>Cancel</button><button type="button" class="st-btn is-pri" data-st-autosave${canSave(a) ? "" : " disabled"}>${a.old ? "Save" : "Schedule"}</button>`;
  // old があれば直す。なければ新しく作る（途中で閉じたものがあれば、その続き）
  function openAuto(old?: Automation): void {
    // 書きかけを閉じているあいだに、できたものを一覧で変えていることがある
    const was = autoKeep?.old,
      now = store.data.automations.find((a) => a.id === was?.id);
    if (autoKeep && was && now) {
      if (autoKeep.mode === was.mode) autoKeep.mode = now.mode;
      autoKeep.old = now;
    } else if (autoKeep && was) {
      // 消していたら、新しく作るものに戻す
      delete autoKeep.old;
      Object.assign(autoKeep, { kept: [], grown: false });
    }
    const kept = !old || autoKeep?.old?.id === old.id ? autoKeep : null,
      choice = kept?.choice ?? old?.choice;
    if (choice) autoPicker.restore(choice);
    else autoPicker.start(v().default_model);
    newAuto =
      kept ??
      (old
        ? {
            old,
            text: old.text,
            refs: [],
            kept: old.attachments,
            repeat: freshRepeat(old.repeat),
            mode: old.mode
          }
        : { text: "", refs: [], kept: [], repeat: freshRepeat(), mode: v().default_mode });
    if (kept) autoKeep = null;
    // 続きでなければ、前に送ったものとは別のもの
    else {
      wrote(autoKey(newAuto), { text: "", refs: [] });
      tries.forget(autoKey(newAuto));
    }
    menu = null;
    entering = true;
    render();
    const t = root.querySelector<HTMLTextAreaElement>("[data-st-autoin]");
    t?.focus();
    t?.setSelectionRange(t.value.length, t.value.length);
  }
  // 閉じる。keep：書きかけを残す（Esc・一覧に戻る・別のページを押したとき）。Cancel なら捨てる
  function closeAuto(keep: boolean): void {
    autoVoice?.cancel();
    if (keep && newAuto && (!newAuto.old || newAuto.grown) && canSave(newAuto))
      autoKeep = Object.assign(newAuto, { rec: false, choice: autoPicker.choice() });
    else if (newAuto) {
      letGo(newAuto.refs);
      wrote(autoKey(newAuto), { text: "", refs: [] });
    }
    newAuto = null;
    menu = null;
    entering = true;
  }
  function saveAuto(): void {
    const a = newAuto;
    if (!a || isRunning("auto")) return;
    if (a.rec) {
      autoVoice?.keep();
      render();
    }
    const { old, text, kept } = a,
      sent = press(autoBox(a));
    // 待っているあいだに変えたものを、混ぜない
    const made = {
      id: old?.id ?? null,
      text: text.trim(),
      keep_attachments: kept.map((f) => f.src),
      repeat: trimRepeat(a.repeat),
      match_text: a.repeat.kind === "similar" ? (old?.match_text ?? null) : null,
      mode: a.mode,
      choice: autoPicker.choice(),
      project_id: old?.project_id ?? null,
      // オンとオフは、一覧で変える。ここでは、いまのまま
      enabled: (store.data.automations.find((x) => x.id === old?.id) ?? old)?.enabled ?? true
    };
    // 文とファイルのほかに、変えられるもの
    const rest = (): string =>
      JSON.stringify([
        a.kept.map((f) => f.src),
        trimRepeat(a.repeat),
        a.mode,
        newAuto === a ? autoPicker.choice() : a.choice
      ]);
    const before = rest();
    let files: Ref[] = [];
    ask(
      "auto",
      "Automations",
      () =>
        sent.send("save_automation", (refs) => {
          files = refs;
          return { ...made, attachments: refs.filter((r) => "data" in r) };
        }),
      (out, here) => {
        if (!out) return;
        const same =
          a.text === text &&
          rest() === before &&
          a.refs.length === files.length &&
          a.refs.every((r, i) => r === files[i]) &&
          !isReading(a.refs) &&
          !(sent.rewritten && !old);
        if (same) {
          // 一覧に戻っていたら、残した書きかけも、もう要らない
          if (autoKeep === a) {
            letGo(a.refs);
            autoKeep = null;
          }
          if (newAuto === a) closeAuto(false);
          if (here) flash = "auto" + out.automation.id;
          return;
        }
        // 待っているあいだに直していたら、閉じずに残す。続きの直しは、いま作ったものへの直し
        // （全部消して書き直していたら、これから作る別のもの）
        const all = out.automation.attachments,
          left = [...kept, ...files].flatMap((f, i) => {
            const now = all[i];
            return now &&
              (kept.some((k) => k === f) ? a.kept.some((k) => k === f) : a.refs.some((r) => r === f))
              ? [now]
              : [];
          });
        const gone = a.refs.filter((r) => files.includes(r));
        letGo(gone);
        a.refs.splice(0, a.refs.length, ...a.refs.filter((r) => !gone.includes(r)));
        if (sent.rewritten && !old) return;
        // 一覧に戻っていても、書き足した分は書きかけ（autoKeep）に残っている
        Object.assign(a, { old: out.automation, kept: left, grown: !old || a.grown });
      }
    );
  }
  // スイッチや任せ方だけを変える
  function changeAuto(a: Automation, change: Partial<Pick<Automation, "mode" | "enabled">>): void {
    const { id, text, attachments, repeat, match_text, mode, choice, project_id, enabled } = a;
    ask(`auto:${id}`, text, () =>
      store.call("save_automation", {
        id,
        text,
        attachments: [],
        keep_attachments: attachments.map((f) => f.src),
        repeat,
        match_text,
        mode,
        choice,
        project_id,
        enabled,
        ...change
      })
    );
  }
  // いつ動くか（メールや通知が届いたときは、その条件の文）と、前に動いた・次に動くとき
  const whenOf = (a: Pick<Automation, "repeat" | "match_text">): string =>
    (a.repeat.kind === "similar" && a.match_text) || repeatLabel(a.repeat);
  const statusOf = (a: Automation): string =>
    [a.last_run_at === null ? "" : `Last ran ${agoLabel(a.last_run_at)}`, nextLabel(a.repeat, a.next_run_at)]
      .filter(Boolean)
      .join(" · ") || "Never run";
  const kindMark = (a: Pick<Automation, "repeat">): string =>
    `<span class="st-mark">${a.repeat.kind === "similar" ? IC.bolt : IC.clock}</span>`;

  function automations(anim: boolean): string {
    if (newAuto)
      return `<div class="st-compose">${autoForm(newAuto, anim)}<div class="st-compose-f">${autoBtns(newAuto)}</div></div>`;
    const rows = store.data.automations
      .map((a) =>
        row({
          id: "auto" + a.id,
          lead: kindMark(a),
          t: esc(a.text),
          own: true,
          d: `${esc(whenOf(a))} · ${busy === "auto" + a.id ? "Running…" : esc(statusOf(a))}`,
          c: `${dd("am" + a.id, modeItems, a.mode, anim, { sm: true })}${sw("auto" + a.id, a.enabled, "Turn on")}${more("ax" + a.id, [["edit", "Edit", IC.pen], ["run", "Run now", IC.play], ...(a.first_item_id && store.item(a.first_item_id) ? [["open", "Open first thread", IC.open] satisfies MoreItem] : []), "hr", ["del", "Delete", IC.trash, true]], anim)}`,
          cls: a.enabled ? "" : "is-off"
        })
      )
      .join("");
    // もう作ったものは、例から外す
    const ex = AUTOMATION_EXAMPLES.filter((t) => !store.data.automations.some((a) => a.text === t.text));
    return (
      `<section class="st-sec"><div class="st-sec-h"><h2>Your automations</h2><span class="grow"></span><button type="button" class="st-btn is-sm" data-st-newauto>${IC.plus}New automation</button></div><div class="st-card">${rows || row({ t: '<span style="color:var(--muted);font-weight:400">No automations yet</span>' })}</div></section>` +
      (ex.length
        ? sec(
            "Start from an example",
            ex
              .map((t) =>
                row({
                  lead: kindMark(t),
                  t: esc(t.text),
                  d: esc(whenOf(t)),
                  c: `<button type="button" class="st-btn is-sm" data-st-use="${t.id}">Use</button>`
                })
              )
              .join("")
          )
        : "")
    );
  }

  // ---------- Inbox › Rules ----------
  // 非表示の理由・優先度の変え方・決め方から増える。何回効いたかを出す。⋯ から文を直せる
  // 「高橋さんは「低」で届く」のように、名前にも同じ字が入る。かぎかっこの中を先に見る
  const levelOf = (text: string): Priority => {
    // 英語は文の終わり（… are Low）。中身の名詞にも High や Low が入ることがある
    const t = (/「(緊急|高|中|低)」/.exec(text) ?? / (Urgent|High|Medium|Low)$/.exec(text))?.[1] ?? text;
    return /Urgent|緊急/i.test(t)
      ? "urgent"
      : /High|高/i.test(t)
        ? "high"
        : /Low|低/i.test(t)
          ? "low"
          : "medium";
  };
  function rules(anim: boolean): string {
    const K: [kind: Rule["kind"], name: string, desc: string][] = [
      ["hide", "Hide", "Kept out of To decide"],
      ["priority", "Priority", "Moved up or down"],
      ["recommendation", "Recommendations", "What the AI suggests first"]
    ];
    const used = (r: Rule): string =>
      r.hits
        ? `Applied ${r.hits} time${r.hits > 1 ? "s" : ""} · last ${agoLabel(r.last_hit_at ?? r.created_at)}`
        : "Not applied yet";
    const rr = (r: Rule): string =>
      row({
        id: "rule" + r.id,
        lead: r.kind === "priority" ? `<span class="st-mark">${priBars(levelOf(r.text))}</span>` : "",
        t: `<span translate="no">${esc(r.text)}</span>${r.source !== "written" && !known.has(r.id) ? '<span class="st-new">New</span>' : ""}`,
        d: `${esc(r.origin)} · ${used(r)}`,
        c: `${sw("rule" + r.id, r.enabled, "Turn on")}${more("rm-" + r.id, [["edit", "Edit", IC.pen], "hr", ["delete", "Delete", IC.trash, true]], anim)}`,
        cls: r.enabled ? "" : "is-off"
      });
    return (
      sec(
        "Learning",
        row({
          id: "learn",
          t: "Learn from what I do",
          d: v().learn
            ? "New rules are added from what you hide, how you change priority, and what you decide."
            : "Paused. The rules below still apply.",
          k: "learn",
          c: swv("learn", "Learn from what I do")
        }),
        { act: `<button type="button" class="st-btn is-sm" data-st-newrule>${IC.plus}New rule</button>` }
      ) +
      K.map(([k, n, d]) => {
        const L = store.data.rules.filter((r) => r.kind === k);
        return L.length ? sec(`${n} <small>${d}</small>`, L.map(rr).join("")) : "";
      }).join("")
    );
  }

  // ---------- Inbox › Projects ----------
  // 足す・変えるのは、サイドバーと同じ部品。ここは一覧と、アーカイブから戻すところ
  function projects(): string {
    const live = store.data.projects.filter((p) => !p.archived);
    const arch = store.data.projects.filter((p) => p.archived);
    return (
      sec(
        "Sorting",
        row({
          id: "autoSort",
          t: "Sort new items into projects",
          d: "Decides from the sender and what it’s about.",
          k: "auto_sort",
          c: swv("auto_sort", "Sort new items into projects")
        })
      ) +
      sec(
        "Save location",
        row({
          id: "projectFolder",
          t: "New projects",
          d: folderHtml(v().project_folder),
          k: "project_folder",
          c: '<button type="button" class="st-btn is-sm" data-st-saveto>Change</button>'
        }) + row({ id: "threadFolder", t: "Work without a project", d: folderHtml("~/Octree/Threads") })
      ) +
      sec(
        "Projects",
        live
          .map((p) =>
            row({
              id: "proj-" + p.id,
              lead: `<span class="st-pm">${projMark(p)}</span>`,
              t: esc(p.name),
              own: true,
              d: p.folders[0]
                ? `${folderHtml(p.folders[0].path)}${p.folders.length > 1 ? ` · ${p.folders.length - 1} more` : ""}`
                : "No folder yet",
              c: `<button type="button" class="st-ib" data-st-proj="${esc(p.id)}" aria-label="More" aria-haspopup="menu">${IC.more}</button>`
            })
          )
          .join(""),
        {
          act: `<button type="button" class="st-btn is-sm" data-st-newproj>${IC.plus}New project</button>`,
          p: "You can also add one with + next to Projects in the sidebar, and right-click a project to edit it."
        }
      ) +
      (arch.length
        ? sec(
            "Archived",
            arch
              .map((p) =>
                row({
                  lead: `<span class="st-pm" style="opacity:.5">${projMark(p)}</span>`,
                  t: esc(p.name),
                  own: true,
                  c: `<button type="button" class="st-btn is-sm" data-st-unarch="${esc(p.id)}">Restore</button>`
                })
              )
              .join("")
          )
        : "")
    );
  }

  // ---------- Connections › Apps（左に一覧・右に中身） ----------
  // もう1つアカウントをつなげるか
  const roomFor = (src: Service): boolean =>
    store.data.connectors.filter((c) => c.service === src).length < (APPS[src].many ? 2 : 1);
  function apps(anim: boolean): string {
    const all = store.data.connectors,
      servers = store.data.mcp_servers;
    if (!connBy(appSel) && !mcpBy(appSel)) appSel = all[0]?.id ?? servers[0]?.id;
    const add = `<button type="button" class="st-md-add" data-st-dlg="addApp">${IC.plus}Add</button>`;
    const heading = (name: string, body: string): string =>
      body && `<div class="st-md-h">${name}</div>${body}`;
    const mine = servers
      .map(
        (m) =>
          `<div class="st-mi${appSel === m.id ? " is-on" : ""}" data-st-app="${esc(m.id)}">${mcpMark(m)}<div class="tx"><div class="nm" translate="no">${esc(m.name)}</div><div class="st-ds${mcpBad(m) ? " is-warn" : ""}">${mcpState(m)}</div></div>${m.enabled && m.state === "needs_sign_in" ? "" : sw("mcp-" + m.id, m.enabled, "Agents can use it")}</div>`
      )
      .join("");
    const list =
      heading(
        "Apps",
        all
          .map((c) => {
            const name = esc(SOURCES[c.service].name),
              feed = APPS[c.service].feeds.find((f) => f[0] === c.feed)?.[1] ?? "";
            const ds =
              c.state === "expired"
                ? '<div class="st-ds is-warn">Reconnect needed</div>'
                : !c.enabled
                  ? '<div class="st-ds">Paused</div>'
                  : `<div class="st-ds">${c.feed === "off" ? "Nothing comes in" : esc(feed)}</div>`;
            return `<div class="st-mi${appSel === c.id ? " is-on" : ""}" data-st-app="${esc(c.id)}">${mark(c.service)}<div class="tx"><div class="nm">${name}</div><div class="st-ds">${mailText("app-" + c.id, c.account)}</div>${ds}</div>${c.state === "expired" ? "" : sw("on-" + c.id, c.enabled, `Bring in from ${SOURCES[c.service].name}`)}</div>`;
          })
          .join("")
      ) +
      heading("MCP servers", mine) +
      add;
    const page = (key: string, det: string): string =>
      sec(
        "Apps",
        `<div class="st-md${mdDetail ? " show-detail" : ""}"><div class="st-md-list">${list}</div><div class="st-md-detail${detailCls("app:" + key)}">${det}</div></div>`,
        { card: false, p: "Bring things into Inbox, and let agents use them.", fill: true }
      );
    const m = mcpBy(appSel);
    if (m) return page(m.id, mcpDetail(m));
    const c = connBy(appSel);
    if (!c)
      return sec(
        "Apps",
        `<div class="st-card">${row({ t: '<span style="color:var(--muted);font-weight:400">No apps yet</span>', c: `<button type="button" class="st-btn is-sm" data-st-dlg="addApp">${IC.plus}Add</button>` })}</div>`,
        { card: false }
      );
    const A = APPS[c.service],
      id = esc(c.id);
    const status =
      browserWait?.retryId === c.id
        ? browserWaiting()
        : busy === c.id || (github?.retry && c.service === "github")
          ? think("Checking")
          : c.state === "expired"
            ? `<button type="button" class="st-btn is-sm is-pri" data-st-reconnect="${id}">Reconnect</button>`
            : busy === "chk-" + c.id
              ? think("Checking")
              : `<button type="button" class="st-btn is-sm" data-st-check="${id}">${IC.refresh}Check now</button>`;
    // 相手ごとの段階。アカウントがちがえば、同じ相手でも別のもの
    const people = store.data.policies.filter((q) => q.connector_id === c.id && q.target !== null);
    const level = (key: string, cur: string): string =>
      dd(key, SEND_LEVELS, cur, anim, { sm: true, wide: true });
    const det = `${backBtn("Apps")}<div class="st-dh">${mark(c.service)}<b>${esc(SOURCES[c.service].name)}</b><span class="acct">${mail("app-" + c.id, c.account)}</span><span class="grow"></span>${c.state === "expired" ? '<span class="st-state is-warn">Reconnect needed</span>' : c.enabled ? '<span class="st-state">Connected</span>' : '<span class="st-state is-off">Paused</span>'}</div>
      <div class="st-dsec"><h3>Status</h3><div class="st-drow"><div class="tx"><div class="st-ds">${c.state === "expired" ? "Signed out. Nothing comes in until you reconnect." : c.checked_at === null ? "" : `Last checked ${agoLabel(c.checked_at)}`}</div></div><div class="ctl">${status}</div></div></div>
      <div class="st-dsec"><h3>Inbox</h3>
        <div class="st-drow"><div class="tx"><div class="st-tt">Bring into Inbox</div><div class="st-ds">What lands in To decide</div></div><div class="ctl">${dd("feed-" + c.id, A.feeds, c.feed, anim)}</div></div>
        ${
          A.scope && c.scopes.length
            ? `<div class="st-drow"><div class="tx"><div class="st-tt">From</div><div class="st-ds">Only these ${A.scope.toLowerCase()}</div></div><div class="ctl">${multi(
                "scope-" + c.id,
                A.scope,
                c.scopes.map((x) => x.name),
                c.scopes.filter((x) => x.selected).map((x) => x.name),
                anim
              )}</div></div>`
            : ""
        }
        ${c.archive_done === null ? "" : `<div class="st-drow"><div class="tx"><div class="st-tt">Also archive in Gmail when marked done</div><div class="st-ds">Undo to move it back to the inbox</div></div><div class="ctl">${sw("archive-" + c.id, c.archive_done, "Also archive in Gmail when marked done")}</div></div>`}
      </div>
      <div class="st-dsec"><h3>Agents</h3><div class="st-drow"><div class="tx"><div class="st-tt">Agents can use it</div><div class="st-ds">${esc(A.can)}</div>${usedBy()}</div><div class="ctl">${sw("ag-" + c.id, c.agents_allowed, "Agents can use it")}</div></div></div>
      <div class="st-dsec"><h3>Sending</h3>
        ${A.own ? `<div class="st-drow is-inline"><div class="tx"><div class="st-tt">${A.own.name}</div></div><div class="ctl">${level("own-" + c.id, policyOf(c, A.own.kind, null))}</div></div>` : ""}
        ${people
          .map(
            (q) =>
              `<div class="st-drow is-inline" data-st-row="snd-${esc(q.id)}"><div class="tx"><div class="st-tt">${esc(q.target ?? "")}</div><div class="st-ds">Replies</div></div><div class="ctl">${level("snd-" + q.id, q.level)}</div></div>`
          )
          .join("")}
        <div class="st-drow is-inline"><div class="tx"><div class="st-tt">${people.length ? "Everyone else" : "Everyone"}</div><div class="st-ds">Replies</div></div><div class="ctl"><span class="st-ds" style="margin:0">Ask me first</span></div></div>
      </div>
      <div class="st-dsec"><h3>Account</h3><div class="st-drow"><div class="tx"><div class="st-tt">${mail("app-" + c.id, c.account)}</div><div class="st-ds">Kept in your Mac’s Keychain</div></div><div class="ctl">${A.many && roomFor(c.service) ? `<button type="button" class="st-btn is-sm" data-st-another="${c.service}">${IC.plus}Another account</button>` : ""}<button type="button" class="st-btn is-sm is-ghost is-danger" data-st-off="${id}">Disconnect</button></div></div></div>`;
    return page(c.id, det);
  }

  // MCP サーバーの中身。アプリと同じ場所に出す
  function mcpDetail(m: McpServer): string {
    const id = esc(m.id),
      waits = m.enabled && m.state === "needs_sign_in";
    const act =
      busy === m.id
        ? think("Waiting for your browser")
        : `${waits ? `<button type="button" class="st-btn is-sm is-pri" data-st-signin="${id}">Sign in</button>` : ""}<button type="button" class="st-btn is-sm" data-st-editmcp="${id}">Edit</button>`;
    return `${backBtn("Apps")}<div class="st-dh">${mcpMark(m)}<b translate="no">${esc(m.name)}</b><span class="grow"></span><span class="st-state${mcpBad(m) ? " is-warn" : m.enabled ? "" : " is-off"}">${mcpState(m)}</span></div>
      <div class="st-dsec"><h3>Status</h3><div class="st-drow"><div class="tx"><div class="st-tt">Address</div><div class="st-ds">${mcpWhere(m)}</div></div><div class="ctl">${act}</div></div></div>
      <div class="st-dsec"><h3>Agents</h3><div class="st-drow"><div class="tx"><div class="st-tt">Agents can use it</div><div class="st-ds">Every agent gets it. Nothing comes into Inbox from it.</div>${usedBy()}</div><div class="ctl">${sw("mcp-" + m.id, m.enabled, "Agents can use it")}</div></div></div>
      <div class="st-dsec"><h3>This server</h3><div class="st-drow"><div class="tx"><div class="st-ds">Without it here, no agent can use it.</div></div><div class="ctl"><button type="button" class="st-btn is-sm is-ghost is-danger" data-st-rmmcp="${id}">Remove</button></div></div></div>`;
  }
  const mcpMark = (m: { local: boolean }): string =>
    `<span class="st-mark">${m.local ? IC.laptop : IC.mcp}</span>`;
  const mcpBad = (m: McpServer): boolean =>
    m.enabled && !m.local && (m.state === "needs_sign_in" || m.state === "off");
  const mcpState = (m: McpServer): string =>
    !m.enabled
      ? "Turned off"
      : m.state === "needs_sign_in"
        ? "Needs sign-in"
        : m.local
          ? "Runs on this Mac"
          : m.state === "off"
            ? "Can’t be reached"
            : "Signed in";
  const mcpWhere = (m: { local: boolean; address: string }): string =>
    m.local ? "Runs on this Mac" : `<span class="st-mono">${esc(m.address)}</span>`;

  // ---------- Providers › Use Octree from outside ----------
  // 中で動くエージェントには、作業ごとに自動で渡る。ここは、自分のターミナルやほかのアプリから使うときだけ
  // つないだアプリごとに、どこまでできるかを選ぶ。スイッチを切ると、そのアプリはすぐ何もできなくなる
  const LEVELS: [value: AppLevel, name: string, icon: string, desc: string][] = [
    ["view", "View only", IC.eye, "Read items and history"],
    ["suggest", "Can suggest", IC.inbox, "Add to To decide, write drafts"],
    ["work", "Can work", IC.play, "Start threads, tidy up items"]
  ];
  // まだログインしに来ていないものは出さない
  const clients = (): ClientApp[] => store.data.client_apps.filter((c) => c.state !== "waiting");
  const clientMark = (c: ClientApp): string => {
    const l = APP_LOGO[c.kind];
    return `<span class="st-mark">${l ? logo(l) : IC.apps}</span>`;
  };
  function outsideItem(): string {
    const n = clients().filter((c) => c.state !== "asking").length,
      asks = clients().some((c) => c.state === "asking");
    const ds = asks
      ? '<div class="st-ds is-warn">An app wants to connect</div>'
      : `<div class="st-ds">${!v().allow_other_apps ? "Off" : n === 1 ? "1 app connected" : n ? `${n} apps connected` : "No apps yet"}</div>`;
    return `<div class="st-md-foot"><div class="st-mi${provSel === OUTSIDE ? " is-on" : ""}" data-st-prov="${OUTSIDE}"><span class="st-mark">${IC.open}</span><div class="tx"><div class="nm">Use Octree from outside</div>${ds}</div></div></div>`;
  }
  function outsideHtml(anim: boolean): string {
    const allowed = v().allow_other_apps;
    // 1日前は「yesterday」と出す（設定のほかの場所より、ゆっくり変わるもの）
    const used = (at: number | null): string => {
      const label = at === null ? "just now" : agoLabel(at);
      return label === "1d ago" ? "yesterday" : label;
    };
    const rows = clients().map((c) => {
      const asks = c.state === "asking",
        on = c.state === "connected" && allowed;
      const ds = asks ? "Wants to connect" : on ? `Last used ${used(c.last_used_at)}` : "Paused";
      const ctl = asks
        ? `<button type="button" class="st-btn is-sm is-pri" data-st-review="${esc(c.id)}"${allowed ? "" : " disabled"}>Review</button>`
        : `${dd("lv-" + c.id, LEVELS, c.level, anim, { sm: true, wide: true, left: true })}${sw("cl-" + c.id, on, `Let ${c.name} use Octree`)}${more("ox-" + c.id, [["remove", "Remove", IC.trash, true]], anim)}`;
      return `<div class="st-drow is-app${asks || on ? "" : " is-off"}${flash === "cl-" + c.id ? " is-flash" : ""}" data-st-row="cl-${esc(c.id)}">${clientMark(c)}<div class="tx"><div class="st-tt" translate="no">${esc(c.name)}</div><div class="st-ds">${ds}</div></div><div class="ctl">${ctl}</div></div>`;
    });
    return `${backBtn("Providers")}<div class="st-dh"><span class="st-mark">${IC.open}</span><b>Use Octree from outside</b><span class="grow"></span>${swv("allow_other_apps", "Use Octree from outside")}</div>
      <p class="st-sec-p">Ask from Codex in your own Terminal, or from Cursor: “Add this to To decide.” Agents inside Octree can already do this.</p>
      <div class="st-dsec"><h3>Connected<span class="grow"></span><button type="button" class="st-btn is-sm" data-st-dlg="connect"${allowed ? "" : " disabled"}>${IC.plus}Connect</button></h3>${rows.join("") || '<div class="st-drow"><div class="tx"><div class="st-ds">No apps yet</div></div></div>'}</div>`;
  }

  // ---------- Data・About ----------
  function data(anim: boolean): string {
    const s = sizes ?? { items: 0, logs: 0, settings: 0 };
    const total = s.items + s.logs + s.settings;
    const mb = (n: number): string => {
      const x = n / 1024 / 1024;
      return `${x >= 10 || x === 0 ? Math.round(x) : Math.max(0.1, Math.round(x * 10) / 10)} MB`;
    };
    // 棒の右は、まだ空いていることが分かるように残す
    const part = (n: number, look: string): string =>
      `<i style="width:${total ? Math.round((n / total) * 72) : 0}%;background:${look}"></i>`;
    return (
      sec(
        "Storage",
        row({
          id: "storage",
          t: "On this computer",
          d: `Items ${mb(s.items)} · Logs ${mb(s.logs)} · Settings ${mb(s.settings)}`,
          c: `<span class="st-bar">${part(s.items, "var(--fg);opacity:.7")}${part(s.logs, "var(--fg);opacity:.35")}${part(s.settings, "var(--accent)")}</span><span class="st-ds" style="margin:0">${mb(total)}</span>`
        }) +
          row({
            id: "keep",
            t: "Keep done items",
            d: "Older ones are removed from Done.",
            k: "keep_done",
            c: ddv(
              "keep_done",
              [
                ["30", "30 days"],
                ["90", "90 days"],
                ["forever", "Forever"]
              ],
              anim
            )
          }) +
          row({
            id: "export",
            t: "Export",
            d: "Items, decisions, rules, and settings as one file.",
            c: `<button type="button" class="st-btn is-sm" data-st-export>${IC.out}Export</button>`
          })
      ) +
      sec(
        "Danger zone",
        row({
          id: "delete",
          t: "Delete all data",
          d: "Removes items, decisions, and learned rules from this computer.",
          c: '<button type="button" class="st-btn is-sm is-danger" data-st-del>Delete</button>'
        }),
        { cls: "is-danger" }
      )
    );
  }
  function about(): string {
    const logo = appMark(30);
    // 裏で落とし終えていたら、押さなくても出す
    const ready = store.updateReady;
    const upd =
      updateState === "busy"
        ? think("Checking")
        : updateState === "restart"
          ? think("Updating")
          : ready !== null
            ? `<span class="st-state">v${esc(ready)} is available</span><button type="button" class="st-btn is-sm" data-st-restart>Restart to update</button>`
            : updateState === "done"
              ? `<span class="st-state">${version === latest ? "Up to date" : `v${esc(latest)} is available`}</span>${version === latest ? "" : '<button type="button" class="st-btn is-sm" data-st-restart>Restart to update</button>'}`
              : '<button type="button" class="st-btn is-sm" data-st-checkupd>Check for updates</button>';
    return sec(
      "",
      row({ id: "version", lead: logo, t: APP_NAME, d: `Version ${esc(version)}`, c: upd }) +
        row({
          t: "What’s new",
          d: `Version ${NEWS.version}`,
          c: `<button type="button" class="st-ib" data-st-dlg="news" aria-label="What’s new">${IC.fwd}</button>`
        }) +
        row({
          t: "Open source licenses",
          c: `<button type="button" class="st-ib" data-st-dlg="licenses" aria-label="Open source licenses">${IC.fwd}</button>`
        })
    );
  }
  const PAGES: Record<SettingsPage, (anim: boolean) => string> = {
    general,
    appearance,
    providers,
    threads,
    automations,
    rules,
    projects,
    apps,
    data,
    about
  };

  // ---------- 小窓の中の小窓 ----------
  // Claude Code や Codex の設定に、もう入っている MCP サーバー。足すと、どのエージェントも使える（元の設定は変えない）
  function foundHtml(): string {
    const L = store.data.found_mcp_servers;
    return L.length
      ? `<h4>Found on this Mac</h4><div class="st-found">${L.map((f) => `<div class="st-drow is-inline">${mcpMark(f)}<div class="tx"><div class="st-tt" translate="no">${esc(f.name)}</div><div class="st-ds">In ${f.found_in.map(engineName).join(", ")}</div></div><div class="ctl"><button type="button" class="st-btn is-sm" data-st-import="${esc(f.name)}">Add</button></div></div>`).join("")}</div>`
      : "";
  }
  function dlgHtml(same: boolean): string {
    const still = same ? " is-static" : "";
    if (dlg === "addApp") {
      const tiles = keysOf(APPS)
        .map((src) => {
          const mine = store.data.connectors.some((c) => c.service === src),
            full = !roomFor(src);
          const sub =
            github && src === "github"
              ? think("Checking")
              : busy === "add-" + src
                ? think("Waiting for your browser")
                : full
                  ? "Connected"
                  : mine
                    ? `${IC.plus}Add another account`
                    : esc(APPS[src].feeds[0][1]);
          return `<button type="button" class="st-tile" data-st-connect="${src}"${full || github || browserWait || busy === "add-" + src ? " disabled" : ""}>${mark(src)}<span class="tx"><b>${esc(SOURCES[src].name)}</b><small>${sub}</small></span></button>`;
        })
        .join("");
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg" role="dialog" aria-label="Add"><div class="st-dlg-h"><b>Add</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div>
        <div class="st-dlg-b"><h4>Brings things into Inbox, and agents can use it</h4><div class="st-tiles">${tiles}</div>
        <h4>Something else?</h4><div class="st-tiles"><button type="button" class="st-tile" style="grid-column:1/-1" data-st-dlg="addMcp"><span class="st-mark">${IC.mcp}</span><span class="tx"><b>Custom MCP server</b><small>Agents only. A URL, or a command that runs on this Mac</small></span>${IC.fwd}</button></div>${foundHtml()}</div></div></div>`;
    }
    if (dlg === "github" && github?.code) {
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg is-key" role="dialog" aria-label="Connect GitHub">
        <div class="st-dlg-h">${mark("github")}<b>Connect GitHub</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div>
        <div class="st-form"><div class="st-login-code" translate="no">${esc(github.code)}</div>
        <button type="button" class="st-btn" data-st-github${github.copied ? " disabled" : ""}>${github.copied ? "Waiting in your browser…" : "Copy code and open GitHub" + IC.open}</button></div>
        <div class="st-dlg-f"><small></small><button type="button" class="st-btn is-sm" data-st-keyback>${github.only || github.retry ? "Cancel" : "Back"}</button></div></div></div>`;
    }
    const kf = keyFor,
      K = kf && KEY_FORMS[kf.src];
    if (dlg === "appKey" && kf && K) {
      const google = kf.src === "google_calendar",
        x = kf.src === "x",
        stepped = google || x || kf.src === "slack",
        name = SOURCES[kf.src].name,
        ok = K.labels.every((_, i) => kf.v[i]?.trim()),
        wait = busy === "add-" + kf.src;
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg is-key" role="dialog" aria-label="Connect ${name}"><div class="st-dlg-h">${mark(kf.src)}<b>Connect ${name}</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div><div class="st-form">
        ${google ? `<div class="st-step"><i>1</i><div><b>Create a personal key in Google</b><small>Click “Continue” to see two values</small><button type="button" class="st-btn is-sm" data-st-keylink>${K.link}${IC.open}</button></div></div><div class="st-step"><i>2</i><div class="st-google"><b>Paste both values</b>` : kf.src === "slack" ? `<div class="st-step"><i>1</i><div><b>Create a Slack app</b><small>Click “Create”, then “Install”</small><button type="button" class="st-btn is-sm" data-st-keylink>${K.link}${IC.open}</button></div></div><div class="st-step"><i>2</i>` : x ? `<div class="st-step"><i>1</i><div><b>Create an ID in X</b><small>Choose “Native App” and paste this as the callback URL</small><div class="st-copyrow"><span translate="no">${X_CALLBACK_URL}</span><button type="button" class="st-ib" data-st-callback aria-label="Copy">${copied === "callback" ? IC.ok : IC.copy}</button></div><button type="button" class="st-btn is-sm" data-st-keylink>${K.link}${IC.open}</button></div></div><div class="st-step"><i>2</i>` : ""}
        ${K.labels
          .map(([n, ph], i) => [n, ph, CONNECT_FIELDS[kf.src][i]?.secret ?? true] as const)
          .map(
            ([n, ph, secret], i) =>
              `<label>${google ? "" : x || kf.src === "slack" ? `<b>${n}</b>` : n}<input class="st-inp${secret ? " st-mono" : ""}" type="${secret ? "password" : "text"}" data-st-key="${i}" ${google ? `aria-label="${n}"` : ""} placeholder="${google ? n : ph}"${browserWait ? " disabled" : ""} value="${esc(kf.v[i] || "")}" autocomplete="off"${kf.bad ? ' aria-invalid="true"' : ""}></label>`
          )
          .join("")}
        ${google ? "</div></div>" : stepped ? "</div>" : ""}
        ${kf.bad ? `<div class="st-err">${esc(kf.bad)}${kf.api ? ` <button type="button" class="st-btn is-sm" data-st-google-api>Open Google${IC.open}</button>` : ""}</div>` : ""}
        ${stepped ? "" : `<button type="button" class="st-link" data-st-keylink>${K.link}${IC.open}</button>`}
      </div><div class="st-dlg-f"><small>${K.note || ""}</small>${browserWait ? browserWaiting() : wait ? think("Checking") : `<button type="button" class="st-btn is-sm" data-st-keyback>${kf.only || kf.retry ? "Cancel" : "Back"}</button><button type="button" class="st-btn is-sm is-pri" data-st-keyok${ok ? "" : " disabled"}>Connect</button>`}</div></div></div>`;
    }
    if (dlg === "addMcp") {
      const ok = mcpReady();
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg" role="dialog" aria-label="Add an MCP server"><div class="st-dlg-h"><b>${form.edit ? "Edit MCP server" : "Add an MCP server"}</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div><div class="st-form">
        <label>Name<input class="st-inp" data-st-f="name" placeholder="my-tools" value="${esc(form.name)}"></label>
        <label>How to reach it<div class="ak-seg" data-seg="how"><button type="button" class="${form.how === "url" ? "is-on" : ""}" data-st-how="url">URL</button><button type="button" class="${form.how === "cmd" ? "is-on" : ""}" data-st-how="cmd">Command on this Mac</button></div></label>
        <label>${form.how === "url" ? "URL" : "Command"}<input class="st-inp st-mono" data-st-f="where" placeholder="${form.how === "url" ? "https://mcp.example.com/mcp" : "npx -y @me/my-tools"}" value="${esc(form.where)}"></label>
        ${form.how === "url" ? `<label>Sign-in<div class="ak-seg" data-seg="auth"><button type="button" class="${form.auth === "auto" ? "is-on" : ""}" data-st-auth="auto">Automatic</button><button type="button" class="${form.auth === "key" ? "is-on" : ""}" data-st-auth="key">API key</button></div><small>${form.auth === "auto" ? "If the server asks, you sign in with your browser." : "Sent with every request. Kept in your Mac’s Keychain."}</small></label>` : ""}
        ${needsSecret() ? `<label>API key<input class="st-inp st-mono" type="password" data-st-f="secret" value="${esc(form.secret)}" autocomplete="off"></label>` : ""}
        ${form.bad ? `<div class="st-err">${esc(form.bad)}</div>` : ""}
      </div><div class="st-dlg-f"><small>Every agent gets it. Their own settings stay as they are.</small><button type="button" class="st-btn is-sm" data-st-dlgclose>Cancel</button><button type="button" class="st-btn is-sm is-pri" data-st-addmcp${ok ? "" : " disabled"}>${form.edit ? "Save" : "Add server"}</button></div></div></div>`;
    }
    if (dlg === "rule" && ruleForm) {
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg" role="dialog" aria-label="New rule"><div class="st-dlg-h"><b>${ruleForm.rule ? "Edit rule" : "New rule"}</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div><div class="st-form"><textarea class="st-inp st-ta" data-st-rulein rows="2" placeholder="例：広告のメールは出さない" aria-label="Rule">${esc(ruleForm.text)}</textarea></div><div class="st-dlg-f"><span class="grow"></span><button type="button" class="st-btn" data-st-dlgclose>Cancel</button><button type="button" class="st-btn is-pri" data-st-addrule${ruleForm.text.trim() ? "" : " disabled"}>${ruleForm.rule ? "Save" : "Add"}</button></div></div></div>`;
    }
    const box = (title: string, body: string, foot = ""): string =>
      `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg" role="dialog" aria-label="${title}"><div class="st-dlg-h"><b>${title}</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div>${body}${foot && `<div class="st-dlg-f">${foot}</div>`}</div></div>`;
    if (dlg === "addProvider") {
      const tiles = store.data.engines
        .map((g) => {
          const has = ["available", "update_available"].includes(g.state);
          return `<button type="button" class="st-tile" data-st-newprov="${esc(g.id)}"${has ? " disabled" : ""}><span class="st-mark">${logo(g.engine)}</span><span class="tx"><b>${engName(g)}</b><small>${has ? "Connected" : g.state === "signed_out" ? "Signed out" : "Run once in Terminal"}</small></span></button>`;
        })
        .join("");
      return box("Add provider", `<div class="st-dlg-b"><div class="st-tiles">${tiles}</div></div>`);
    }
    if (dlg === "connect") {
      const tiles = APP_KINDS.map((k) => {
        const { name, sub } = HOWTO[k],
          has = store.data.client_apps.some((c) => c.kind === k && c.state !== "waiting");
        return `<button type="button" class="st-tile" data-st-client="${k}"${has ? " disabled" : ""}><span class="st-mark">${logo(APP_LOGO[k])}</span><span class="tx"><b>${name}</b><small>${has ? "Connected" : sub}</small></span></button>`;
      }).join("");
      return box("Connect to Octree", `<div class="st-dlg-b"><div class="st-tiles">${tiles}</div></div>`);
    }
    if (dlg === "howto") {
      if (client === "cursor")
        return box(
          "Connect Cursor",
          `<div class="st-cursor">${logo("cursor")}<button type="button" class="st-btn is-pri" data-st-cursor>Open Cursor</button></div>`,
          `<span class="grow">${think("Waiting for Cursor")}</span><button type="button" class="st-btn is-sm" data-st-cancelcursor data-st-dlgclose>Cancel</button>`
        );
      const { name, where, code } = HOWTO[client];
      return box(
        `Connect ${name}`,
        `<div class="st-form"><div class="st-fl"><span>${where}</span><div class="st-code"><span class="st-mono">${esc(code.replace("{url}", made?.url ?? DEFAULT_ENDPOINT))}</span>${copyBtn("howto-" + client)}</div></div></div>`,
        `<span class="grow">${think(`Waiting for ${name}`)}</span>`
      );
    }
    const asks = allow && store.data.client_apps.find((c) => c.id === allow?.id && c.state === "asking");
    if (dlg === "allow" && allow && asks) {
      const { level } = allow;
      return box(
        `${esc(asks.name)} wants to connect`,
        `<div class="st-form"><div class="st-fl"><span>What it can do</span><div class="st-levels" role="radiogroup" aria-label="What it can do">${LEVELS.map(([k, n, i, d]) => `<button type="button" class="ak-mi${level === k ? " is-cur" : ""}" role="radio" aria-checked="${level === k}" data-st-level="${k}">${i}<span class="tx">${n}<small>${d}</small></span>${level === k ? '<span class="chk">✓</span>' : ""}</button>`).join("")}</div></div></div>`,
        `<small>You can change this later.</small><button type="button" class="st-btn is-sm" data-st-refuse>Don’t allow</button><button type="button" class="st-btn is-sm is-pri" data-st-allow>Allow</button>`
      );
    }
    if (dlg === "news") {
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg" role="dialog" aria-label="What’s new"><div class="st-dlg-h"><b>What’s new</b><span class="st-ds" style="margin:0 0 0 8px">Version ${NEWS.version} · ${NEWS.date}</span><span class="grow"></span><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div>
        <div class="st-dlg-b"><ul class="st-news">${NEWS.items.map(([t, d]) => `<li><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join("")}</ul></div></div></div>`;
    }
    if (dlg === "licenses") {
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg" role="dialog" aria-label="Open source licenses"><div class="st-dlg-h"><b>Open source licenses</b><span class="grow"></span><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div>
        <div class="st-dlg-b"><ul class="st-news">${LICENSES.map((l) => `<li><b>${esc(l.name)} <small>${esc(l.license)}</small></b><span>${esc(l.note)}</span><span class="st-mono">${esc(l.url)}</span></li>`).join("")}</ul></div></div></div>`;
    }
    return "";
  }

  // ---------- 画面 ----------
  const hit = (s: string, qq: string): string => {
    const i = s.toLowerCase().indexOf(qq.toLowerCase());
    return i < 0
      ? esc(s)
      : `${esc(s.slice(0, i))}<mark>${esc(s.slice(i, i + qq.length))}</mark>${esc(s.slice(i + qq.length))}`;
  };
  function navHtml(): string {
    const qq = q.trim();
    if (qq) {
      // 英語と、いまの言語の名前の両方で探す。見せるのはいまの言語（光らせた文字のところで訳が切れないように、先に訳す）
      const L = INDEX.filter(([p, t, kw]) =>
        `${t} ${tr(t)} ${kw} ${NAME[p]} ${tr(NAME[p])}`.toLowerCase().includes(qq.toLowerCase())
      );
      return `<div class="st-res">${L.length ? L.map(([p, t, , pick]) => `<button type="button" class="st-nv" data-st-page="${p}"${pick ? ` data-st-with="${pick}"` : ""}>${hit(tr(t), qq)}<small>${NAME[p]}</small></button>`).join("") : '<div class="none">No settings found</div>'}</div>`;
    }
    const warn = store.data.connectors.some((c) => c.state === "expired");
    return `<nav class="st-toc" data-seg="st-toc" data-axis="y" aria-label="Settings sections">${TOC.map(([h, items], gi) => `${h ? `<div class="st-toc-h">${h}</div>` : gi ? '<div class="st-toc-gap"></div>' : ""}${items.map(([id, n, i]) => `<button type="button" class="st-nv${page === id ? " is-on" : ""}" data-st-page="${id}" aria-label="${n}"${page === id ? ' aria-current="page"' : ""}>${i}${n}${id === "apps" && warn ? '<span class="dot" role="img" aria-label="Needs attention"></span>' : id === "about" && store.updateReady !== null ? '<span class="dot" role="img" aria-label="Update ready"></span>' : ""}</button>`).join("")}`).join("")}</nav>`;
  }
  // 外枠（ぼかし・小窓・目次の検索）は開いたときに1回だけ作る。あとは中身だけ入れ替える
  // （毎回まるごと作り直すと、小窓が出てくる動きとぼかしがやり直しになってチカチカする）
  let el: Frame | null = null;
  function mount(): Frame {
    root.innerHTML = `<div class="st-scrim" data-st-out></div>
      <div class="st-modal" role="dialog" aria-modal="true" aria-label="Settings" tabindex="-1">
        <aside class="st-nav"><label class="st-search">${IC.search}<input data-st-q placeholder="Search" aria-label="Search settings" autocomplete="off" spellcheck="false"></label><div class="st-navlist"></div></aside>
        <section class="st-main">
          <header class="st-head"></header>
          <div class="st-scroll"><div class="st-doc"></div></div>
          <div class="st-toasts"></div>
        </section>
        <div class="st-dlgslot"></div>
      </div>`;
    const f: Frame = {
      modal: need(root, ".st-modal"),
      q: need<HTMLInputElement>(root, "[data-st-q]"),
      nav: need(root, ".st-navlist"),
      head: need(root, ".st-head"),
      scroll: need(root, ".st-scroll"),
      doc: need(root, ".st-doc"),
      toasts: need(root, ".st-toasts"),
      dlg: need(root, ".st-dlgslot")
    };
    el = f;
    shownToast = null;
    shownDlg = null;
    shownDetail = null;
    // 幅に合わせる：目次をアイコンだけに（is-compact）・行を縦に積む（is-stack）・一覧と中身を切り替える（is-drill）
    new ResizeObserver(() => {
      const mw = f.modal.clientWidth;
      const compact = mw > 0 && mw < 780;
      f.modal.classList.toggle("is-compact", compact);
      if (!compact && navOpen) setNav(false);
      const dw = root.querySelector<HTMLElement>(".st-main")?.clientWidth || 0;
      f.modal.classList.toggle("is-stack", dw > 0 && dw < 560);
      f.modal.classList.toggle("is-drill", dw > 0 && dw < 640);
      playSegs(root); // 目次の形が変わると、選んでいる下じきの位置も変わる
    }).observe(f.modal);
    return f;
  }
  function setNav(open: boolean): void {
    navOpen = open;
    el?.modal.classList.toggle("is-navopen", open);
    playSegs(root);
  }
  let shownToast: string | null = null;
  let shownDlg: Dialog | null = null;
  let shownDetail: string | null = null;
  // 右の中身がふわっと出るのは、選ぶものを変えたときだけ
  const detailCls = (key: string): string => {
    const fresh = key !== shownDetail;
    shownDetail = key;
    return fresh ? " is-in" : "";
  };
  const FILL = new Set<SettingsPage>(["providers", "apps"]); // 一覧と中身が、それぞれ別にスクロールするページ

  // quiet：できごとで描き直すとき。開いているメニュー、入力中の文、スクロールの位置、動きの途中を触らない
  function render(quiet = false): void {
    if (!el) return;
    const draw = quiet ? repaint : paint;
    if (page === "threads" && menu !== "model") {
      picker.start(v().default_model);
    }
    const { modal, scroll, doc } = el;
    const anim = !quiet && menu !== shownMenu;
    shownMenu = menu;
    if (menu !== "model") P().close();
    const top = entering ? 0 : scroll.scrollTop;
    const fField =
      document.activeElement instanceof HTMLElement ? document.activeElement.dataset.stF : undefined;
    const keepScroll = [...root.querySelectorAll<HTMLElement>(".st-md-list, .st-md-detail")].map(
      (x) => x.scrollTop
    );
    const prev = captureSegs(root),
      prevSw = captureSwitches(root);
    const changed = (PAGE_KEYS[page] || []).some((k) => v()[k] !== DEF[k]);
    if (el.q.value !== q) el.q.value = q;
    draw(el.nav, navHtml());
    const sub = page === "automations" && newAuto ? (newAuto.old ? "Edit automation" : "New automation") : "";
    draw(
      el.head,
      `<div class="st-crumb"><span class="c1">Settings</span><span class="sep">/</span>${sub ? `<button type="button" class="c1 is-link" data-st-autoback>${NAME[page]}</button><span class="sep">/</span><span>${sub}</span>` : `<span>${NAME[page]}</span>`}</div><span class="grow"></span>${changed ? `<button type="button" class="st-tb" data-st-restore>${IC.reset}Restore defaults</button>` : ""}<button type="button" class="st-ib" data-st-close aria-label="Close">${IC.x}</button>`
    );
    scroll.classList.toggle("is-fill", FILL.has(page));
    const body = PAGES[page](anim),
      dialog = dlgHtml(dlg === shownDlg);
    const oldHeight = doc.querySelector<HTMLElement>(".st-notifications")?.offsetHeight;
    // 選び直したときも検索欄と一覧の位置を保つ
    const oldFind = doc.querySelector<HTMLInputElement>("[data-st-find]");
    const active = doc.querySelector(".st-scopes .is-active")?.id;
    const listTop = doc.querySelector(".st-scopes")?.scrollTop ?? 0;
    draw(doc, body);
    const find = doc.querySelector<HTMLInputElement>("[data-st-find]");
    if (find) {
      if (oldFind && oldFind.dataset.stFind === find.dataset.stFind && oldFind !== find) {
        find.replaceWith(oldFind);
      }
      const field = need<HTMLInputElement>(doc, "[data-st-find]");
      filterScopes(field, active);
      need(doc, ".st-scopes").scrollTop = listTop;
      if (field !== find || !oldFind) field.focus({ preventScroll: true });
    }
    const card = doc.querySelector<HTMLElement>(".st-notifications");
    if (card && oldHeight && !entering && prevSw.get("notify") !== (v().notify !== "off")) {
      card.style.setProperty("--from", oldHeight + "px");
      card.style.setProperty("--to", card.offsetHeight + "px");
      card.classList.remove("is-resizing");
      void card.offsetHeight;
      card.classList.add("is-resizing");
    }
    if (entering) {
      doc.classList.remove("is-entering");
      void doc.offsetWidth;
      doc.classList.add("is-entering");
    }
    if (toastHtml !== shownToast) {
      el.toasts.innerHTML = toastHtml;
      shownToast = toastHtml;
    }
    draw(el.dlg, dialog);
    shownDlg = dlg;
    playSegs(root, prev);
    playSwitches(root, prevSw);
    P().afterRender(root);
    if (quiet) return;
    root.querySelectorAll<HTMLElement>("[data-st-autoin]").forEach((t) => fitInput(t, 300));
    scroll.scrollTop = top;
    if (!entering)
      root.querySelectorAll<HTMLElement>(".st-md-list, .st-md-detail").forEach((x, i) => {
        const kept = keepScroll[i];
        if (kept !== undefined && !x.classList.contains("is-in")) x.scrollTop = kept;
      });
    // 開いたメニューが下にはみ出すなら上に開く。上も足りなければ、広いほうに開いて中をスクロール（言語の一覧など長いもの）
    root.querySelectorAll<HTMLElement>(".st-doc .ak-menu, .st-dlg .ak-menu").forEach((m) => {
      const boxEl = must(m.closest(".st-md-detail, .st-md-list, .st-scroll, .st-dlg-scrim"), "menu frame");
      const box = boxEl.getBoundingClientRect();
      keepInside(m, boxEl);
      const r = m.getBoundingClientRect();
      if (r.bottom <= box.bottom - 8) return;
      const k = r.height / m.offsetHeight || 1;
      const btn = must(m.parentElement, "menu anchor").getBoundingClientRect();
      const below = box.bottom - btn.bottom - 14,
        above = btn.top - box.top - 14;
      if (above >= r.height) return m.classList.add("is-up");
      if (above > below) m.classList.add("is-up");
      m.style.maxHeight = `${Math.max(below, above) / k}px`;
      m.style.overflowY = "auto";
    });
    // 時刻などの長い一覧は、今の値を真ん中に
    root.querySelectorAll<HTMLElement>(".ak-menu.is-scroll").forEach(centerCurrent);
    if (flash) {
      const r = root.querySelector<HTMLElement>(`[data-st-row="${flash}"]`);
      if (r) scroll.scrollTop = Math.max(0, r.offsetTop - 80);
      setTimeout(() => {
        flash = null;
      }, 0);
    }
    if (fField) {
      const i = root.querySelector<HTMLInputElement>(`[data-st-f="${fField}"]`);
      if (i) {
        i.focus();
        i.setSelectionRange(i.value.length, i.value.length);
      }
    } else if (front() === "settings" && !root.contains(document.activeElement))
      modal.focus({ preventScroll: true });
    entering = false;
  }
  // pick：左に一覧があるページで、選んでおくもの
  function goPage(p: SettingsPage, pick?: string): void {
    page = p;
    if (pick && p === "providers") provSel = pick;
    if (pick && p === "apps") appSel = pick === MCP ? (store.data.mcp_servers[0]?.id ?? appSel) : pick;
    menu = null;
    entering = true;
    q = "";
    if (newAuto) closeAuto(true);
    mdDetail = pick === OUTSIDE || pick === MCP;
    if (navOpen) setNav(false);
    flash = p === "general" && pick ? (v().notify === "off" ? "notifications" : pick) : null;
    if (p === "threads" && pick === "auto-resume") flash = pick;
    if (p === "data")
      store.call("get_storage", {}).then(
        (out) => {
          sizes = out;
          if (isOpen() && page === "data") render(true);
        },
        () => {} // 大きさが分からなくても、ほかの設定は使える
      );
  }
  function toast(html: string): void {
    // 設定を閉じたあとに終わった仕事は、窓の知らせで伝える
    if (!isOpen() || closing) return void showToast(`<div class="itm-toast">${html}</div>`);
    toastHtml = `<div class="st-toast">${html}<span class="line"></span></div>`;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastHtml = "";
      quiet();
    }, 4000);
  }
  // 考え中を少し見せてから、裏に頼む（ブラウザを待つ、調べる、更新する）
  // here：頼んだときの場所を、まだ見ているか（ask と同じ）
  function later<T>(
    key: string,
    title: string,
    work: () => Promise<T>,
    after?: (out: T, here: boolean) => void,
    ms = 1400,
    onFail: (error: unknown, here: boolean) => void = (error) => sorry(title, error)
  ): void {
    if (busy === key) return;
    busy = key;
    const still = place();
    render();
    const opened = menu,
      writing = inField();
    setTimeout(() => {
      let here = false;
      work()
        .then(
          (out) => {
            here = still();
            after?.(out, here);
          },
          (error: unknown) => {
            here = still();
            onFail(error, here);
          }
        )
        .finally(() => {
          if (busy === key) busy = null;
          // 待っているあいだに開いたメニューと、書いている途中の欄は、そのまま
          whenTyped(() => {
            if (!here || menu !== opened || inField() !== writing) quiet();
            else if (isOpen()) render();
          });
        });
    }, ms);
  }
  function change(changes: Partial<Settings>): void {
    store.call("set_setting", { changes }).then(
      () => isOpen() && render(true),
      (error: unknown) => sorry("Settings", error)
    );
  }
  const resetPrefs = (keys: SettingKey[]): void => change(Object.fromEntries(keys.map((k) => [k, DEF[k]])));
  // 押した行の値で変える（知らない値なら、何もしない）
  function pickPref<K extends ChoiceKey>(k: K, val: string): void {
    const to = PREF_CHOICES[k].find((c) => c === val);
    if (to !== undefined) change({ [k]: to });
  }
  // 新しいスレッドのモデル。許可だけは、エンジンごとのはじめの値として残す
  function saveModel(): void {
    const { engine, model, effort, speed, permission } = picker.choice(),
      now = v().default_model;
    if (JSON.stringify({ engine, model, effort, speed }) !== JSON.stringify(now))
      change({ default_model: { engine, model, effort, speed } });
    const g = store.engine(engine);
    if (picker.picked && g && g.default_permission !== permission) {
      picker.picked = null;
      saveEngine(g, { default_permission: permission });
    }
  }
  const saveEngine = (g: EngineInfo, changes: Omit<OpInput<"save_engine">, "engine_id">): void =>
    ask(`eng:${g.id}`, engName(g), () => store.call("save_engine", { engine_id: g.id, ...changes }));
  const saveConn = (c: Connector, changes: Omit<OpInput<"save_connector">, "connector_id">): void =>
    ask(`con:${c.id}`, SOURCES[c.service].name, () =>
      store.call("save_connector", { connector_id: c.id, ...changes })
    );
  // API key を選んだときだけ、鍵の欄を出す
  const needsSecret = (): boolean => form.how === "url" && form.auth === "key";
  const mcpReady = (): boolean =>
    !!form.name.trim() && !!form.where.trim() && (!needsSecret() || form.secret.trim().length >= 4);

  function close(): void {
    if (!isOpen() || closing) return;
    resetLogin();
    returnAfterReview = false;
    closing = true;
    menu = null;
    root.classList.add("is-closing");
    setTimeout(() => {
      root.hidden = true;
      root.classList.remove("is-closing", "is-lone");
      root.innerHTML = "";
      shownMail.clear();
      made = null;
      closing = false;
      lastFocus?.focus({ preventScroll: true });
    }, 170);
  }
  const ruleKey = (f: RuleForm): string => (f.rule ? `rule:${f.rule.id}` : "rule");
  // 決まりを足す・直す。どの組に入るかは、書いた文から裏が決める
  function saveRule(): void {
    const f = ruleForm,
      text = f?.text.trim();
    if (!f || !text || isRunning("rule")) return;
    const sent = press({ key: ruleKey(f), read: () => ({ text: f.text, refs: [] }), write: () => {} }),
      made = { id: f.rule?.id ?? null, text, enabled: f.rule?.enabled ?? true };
    ask(
      "rule",
      "Rules",
      () => sent.send("save_rule", () => made),
      (out, here) => {
        // もう閉じていたら、そのまま
        if (!out || ruleForm !== f) return;
        const other = sent.rewritten && !made.id;
        if (f.text === sent.text && !other) {
          closeRule();
          if (here) flash = "rule" + out.rule.id;
        }
        // 待っているあいだに書き足していたら、閉じずに残す。続きは、いま作ったものへの直し
        // （全部消して書き直していたら、これから足す別のもの）
        else if (!other) f.rule = out.rule;
      }
    );
  }
  function openRule(r?: Rule): void {
    ruleForm = { rule: r, text: r?.text || "" };
    // 前に開いたときの番号は、アプリを開き直したあとにも残っている
    tries.forget(ruleKey(ruleForm));
    menu = null;
    dlg = "rule";
    render();
    const t = root.querySelector<HTMLTextAreaElement>("[data-st-rulein]");
    t?.focus();
    t?.setSelectionRange(t.value.length, t.value.length);
  }
  // 小窓を閉じると、書いた文もなくなる。次に書くものは、同じ文でも別のもの
  function closeRule(): void {
    const only = keyFor?.only || github?.only || returnAfterReview;
    resetLogin();
    if (only) close();
    if (ruleForm) wrote(ruleKey(ruleForm), { text: "", refs: [] });
    ruleForm = dlg = null;
  }
  async function copied1(k: string, text: string): Promise<void> {
    await copyText(text);
    copied = k;
    quiet();
    setTimeout(() => {
      copied = null;
      quiet();
    }, 1500);
  }
  function copyIt(k: string): void {
    const kind = oneOf(APP_KINDS, k.replace(/^howto-/, ""));
    const engine = store.data.engines.find((g) => "inst-" + g.id === k);
    if (k.startsWith("login-"))
      copied1(k, OPENCODE_LOGIN).catch((error: unknown) => sorry("OpenCode", error));
    if (engine)
      copied1(k, engine.install_command ?? "").catch((error: unknown) => sorry(engName(engine), error));
    if (!kind) return;
    if (kind === "cursor") return;
    connectClient(kind, ({ url }) => copied1(k, HOWTO[kind].code.replace("{url}", url)));
  }
  let cursorAttempt = 0;
  function connectClient(
    kind: HowtoKind,
    use: (app: NonNullable<typeof made>) => void | Promise<void>
  ): void {
    const waits = (id: string | undefined): boolean =>
      store.data.client_apps.some((c) => c.id === id && c.state === "waiting");

    // ボタンを押したときから10分のあいだ、このアプリがログインしに来るのを待つ。相手を選び直したら、前のものは待たない
    const old = made,
      attempt = cursorAttempt;
    ask("app", HOWTO[kind].name, async () => {
      if (old?.kind === kind && waits(old.id)) return use(old);
      const out = await store.call("connect_app", { kind });
      if (kind === "cursor" && attempt !== cursorAttempt) {
        await store.call("remove_app", { app_id: out.app.id });
        return;
      }
      if (old && waits(old.id)) await store.call("remove_app", { app_id: old.id });
      made = { kind, id: out.app.id, url: out.endpoint };
      await use(made);
    });
  }
  // 設定を閉じていたときだけ、許可のあと元の画面に戻す
  let returnAfterReview = false;
  function appAsks(): void {
    for (const c of clients()) {
      if (c.state !== "asking" || asked.has(c.id)) continue;
      asked.add(c.id);
      const go = (): void => {
        if (!clients().some((x) => x.id === c.id && x.state === "asking")) return;
        if (!isOpen()) {
          open({ page: "providers", pick: OUTSIDE });
          returnAfterReview = true;
        }
        review(c.id);
      };
      const at = front();
      if (
        !document.activeElement?.matches(FIELD) &&
        (at === "screen" ||
          (at === "settings" && !closing && !menu && (!dlg || dlg === "howto" || dlg === "connect")))
      ) {
        go();
        continue;
      }
      const notice = screenToast(c.name, "Wants to connect", {
        over: true,
        button: '<button type="button" data-sendopen><kbd>O</kbd>Open</button>',
        open: () => {
          notice.close();
          go();
        }
      });
    }
  }
  function review(id: string): void {
    allow = { id, level: "suggest" };
    dlg = "allow";
    menu = null;
    render();
  }
  function answerApp(yes: boolean): void {
    const c = store.data.client_apps.find((x) => x.id === allow?.id),
      level = allow?.level;
    if (!c || !level) return;
    ask(
      `app:${c.id}`,
      c.name,
      () =>
        yes
          ? store.call("allow_app", { app_id: c.id, level }).then(() => true)
          : store.call("remove_app", { app_id: c.id }).then(() => false),
      (_, here) => {
        if (allow?.id === c.id) allow = null;
        if (here) {
          dlg = null;
          if (returnAfterReview) close();
        }
        if (!yes) return;
        if (here) flash = "cl-" + c.id;
        const name = LEVELS.find(([k]) => k === level)?.[1] ?? "";
        toast(`<b>${esc(c.name)} connected</b><div class="tr">${name}</div>`);
      }
    );
  }

  function resetLogin(): void {
    keyFor = null;
    closeAfter = false;
    if (!github && !browserWait) return;
    browserWait = null;
    github = null;
    void store.call("stop_github_login", {}).catch(() => {});
  }
  function begin(src: Service, only = false, retry = false): void {
    resetLogin();
    if (src === "github") {
      void loginGitHub(only, retry);
      return;
    }
    if (!isKeyed(src)) {
      closeAfter = only;
      if (only) dlg = "addApp";
      return connect(src);
    }
    showKey(src, only, retry);
  }
  function showKey(src: KeyedApp, only: boolean, retry: boolean): void {
    keyFor = { src, v: [], only, retry };
    dlg = "appKey";
    render();
    root.querySelector<HTMLElement>("[data-st-key]")?.focus();
  }
  async function loginGitHub(only: boolean, retry: boolean): Promise<void> {
    const attempt = (github = { only, retry });
    if (isOpen()) render();
    try {
      const { state, code, url } = await store.call("start_github_login", {});
      if (github !== attempt) return;
      // 手元でログイン済みなら設定画面も開かない
      if (state !== "signed_in" && !isOpen()) {
        github = null;
        open({ page: "apps" });
        root.classList.toggle("is-lone", only);
        github = attempt;
      }
      if (state === "unavailable") {
        github = null;
        return showKey("github", only, retry);
      }
      if (state === "waiting") {
        if (!code || !url) throw new Error("Missing GitHub login code");
        Object.assign(attempt, { code, url });
        dlg = "github";
      }
      if (isOpen()) render();
      const { connector } = await store.call("connect", {
        service: "github",
        method: state === "waiting" ? "browser_login" : "cli_login",
        fields: {}
      });
      if (github !== attempt) return;
      github = null;
      connected(
        connector,
        true,
        only,
        !retry && store.data.connectors.some((c) => c.service === "github" && c.id !== connector.id)
      );
    } catch (error) {
      if (github !== attempt) return;
      resetLogin();
      if (dlg === "github") dlg = only || retry ? null : "addApp";
      if (only) close();
      connectError("github", error);
    }
    if (isOpen() && !closing) render();
  }
  function connected(connector: Connector, here: boolean, only: boolean, another: boolean): void {
    if (here) {
      dlg = null;
      keyFor = null;
      page = "apps";
      appSel = connector.id;
      flash = null;
      closeAfter = false;
      if (only) return close();
    }
    toast(
      `<b>${esc(SOURCES[connector.service].name)} connected</b><div class="tr">${another ? "Another account added" : "Things start coming into Inbox"}</div>`
    );
  }
  function browserWaiting(): string {
    return `<span>Waiting in your browser…</span><button type="button" class="st-btn is-sm" data-st-login-stop>Cancel</button>`;
  }
  // 自分用に作った ID で、いつものブラウザから許可するもの（Google カレンダー、X）
  const byBrowser = (src: Service): src is "google_calendar" | "x" =>
    isKeyed(src) && CONNECT_METHOD[src] === "browser_login";
  async function loginInBrowser(src: "google_calendar" | "x", retryId?: string): Promise<void> {
    if (browserWait) return;
    const attempt = (browserWait = { src, retryId });
    const form = keyFor,
      name = SOURCES[src].name;
    if (form) {
      delete form.bad;
      delete form.api;
    }
    render();
    try {
      if (retryId) {
        await store.call("reconnect", { connector_id: retryId });
        if (browserWait !== attempt) return;
        toast(`<b>${esc(name)} reconnected</b><div class="tr">Things come into Inbox again</div>`);
      } else if (form) {
        const another = store.data.connectors.some((c) => c.service === src);
        const { connector } = await store.call("connect", {
          service: src,
          method: "browser_login",
          fields: Object.fromEntries(CONNECT_FIELDS[src].map((f, i) => [f.name, form.v[i]?.trim() ?? ""]))
        });
        if (browserWait !== attempt) return;
        browserWait = null;
        connected(connector, true, !!form.only, another);
        render();
      }
    } catch (error) {
      if (browserWait !== attempt) return;
      if (src === "google_calendar" && form && error instanceof OpError && error.code === "not_allowed") {
        form.bad = "Turn on the Google Calendar API";
        form.api = true;
      } else connectError(src, error, form);
    } finally {
      if (browserWait === attempt) {
        browserWait = null;
        render();
      }
    }
  }
  function reconnect(rcn: Connector): void {
    if (byBrowser(rcn.service)) return void loginInBrowser(rcn.service, rcn.id);
    later(
      rcn.id,
      SOURCES[rcn.service].name,
      () => store.call("reconnect", { connector_id: rcn.id }),
      () =>
        toast(
          `<b>${esc(SOURCES[rcn.service].name)} reconnected</b><div class="tr">Things come into Inbox again</div>`
        ),
      0,
      (error, here) => {
        if (
          here &&
          error instanceof OpError &&
          error.code === "auth_expired" &&
          (isKeyed(rcn.service) || rcn.service === "github")
        )
          return begin(rcn.service, false, true);
        connectError(rcn.service, error);
        quiet();
      }
    );
  }
  function connectError(src: Service, error: unknown, form?: typeof keyFor): void {
    const name = SOURCES[src].name;
    const code = error instanceof OpError ? error.code : null;
    const message =
      code === "auth_expired" && form
        ? `Couldn’t sign in to ${name}. Check the key and try again.`
        : code === "usage_exhausted"
          ? `Add credits on ${name}, then try again.`
          : code === "rate_limited" || code === "over_limit"
            ? "Limit reached. Try again later."
            : code === "timeout" || code === "not_connected"
              ? failText(error, { at: name })
              : "Couldn’t connect";
    if (form) form.bad = message;
    else toast(`<b>${esc(name)}</b><div class="tr">${esc(message)}</div>`);
  }
  function connect(src: Service, keys: string[] = []): void {
    if (byBrowser(src)) return void loginInBrowser(src);
    const kf = keyFor,
      only = kf?.only || closeAfter,
      another = !kf?.retry && store.data.connectors.some((c) => c.service === src),
      name = SOURCES[src].name;
    const names = isKeyed(src) ? CONNECT_FIELDS[src].map((f) => f.name) : [];
    const fields = Object.fromEntries(names.map((n, i) => [n, keys[i] ?? ""]));
    later(
      "add-" + src,
      name,
      () =>
        store.call("connect", {
          service: src,
          method: src === "github" ? "api_key" : CONNECT_METHOD[src],
          fields
        }),
      ({ connector }, here) => connected(connector, here, only, another),
      store.data.live ? 0 : isKeyed(src) ? 900 : 1400,
      (error, here) => {
        if (here && !kf && only) close();
        connectError(src, error, here ? kf : null);
      }
    );
  }
  const isKeyed = (src: Service): src is KeyedApp => Object.hasOwn(KEY_FORMS, src);

  // 選ぶ箱（dd）で選んだとき。id は箱の名前
  function pickValue(id: string, val: string): void {
    const time = oneOf(TIME_KEYS, id),
      choice = oneOf(keysOf(PREF_CHOICES), id),
      mode = oneOf(
        MODES.map(([k]) => k),
        val
      ),
      level = oneOf(
        SEND_LEVELS.map(([k]) => k),
        val
      ),
      a = newAuto;
    const of = (head: string): string | undefined =>
      id.startsWith(head) ? id.slice(head.length) : undefined;
    if (time) return change({ [time]: val });
    if (choice) return pickPref(choice, val);
    if (a && id === "ed-freq")
      a.repeat.kind =
        oneOf(
          REPEAT.map(([k]) => k),
          val
        ) ?? a.repeat.kind;
    else if (a && id === "ed-date") a.repeat.date = DATES.find((d) => String(d) === val) ?? a.repeat.date;
    else if (a && id === "ed-every") a.repeat.every = EVERY.find((n) => String(n) === val) ?? a.repeat.every;
    else if (a && id === "ed-time") a.repeat.time = val;
    else if (a && id === "ed-mode") a.mode = mode ?? a.mode;
    const conn = connBy(of("feed-")),
      feed = conn && APPS[conn.service].feeds.find(([k]) => k === val);
    if (conn && feed) saveConn(conn, { feed: feed[0] });
    const auto = autoBy(of("am"));
    if (auto && mode) changeAuto(auto, { mode });
    const g = engineBy(of("perm-")),
      perm = oneOf(
        PERMS.map((x) => x.id),
        val
      );
    if (g && perm) saveEngine(g, { default_permission: perm });
    const app = store.data.client_apps.find((x) => x.id === of("lv-")),
      can = oneOf(
        LEVELS.map(([k]) => k),
        val
      );
    if (app && can)
      ask(`app:${app.id}`, app.name, () => store.call("set_app_level", { app_id: app.id, level: can }));
    // 任せる範囲。相手ごとのものと、自分から出すもの（投稿・マージ）
    const person = store.data.policies.find((q) => q.id === of("snd-"));
    if (person && level) setPolicy(person.connector_id, person.kind, person.target, level);
    const mine = connBy(of("own-")),
      own = mine && APPS[mine.service].own;
    if (mine && own && level) setPolicy(mine.id, own.kind, null, level);
  }
  // 空の小窓から足すものは、前に足したものとは別のもの
  function newForm(edit?: McpServer): void {
    form = freshForm();
    if (edit)
      Object.assign(form, {
        name: edit.name,
        how: edit.local ? "cmd" : "url",
        where: edit.local ? "" : edit.address,
        edit
      });
    tries.forget(mcpKey(form));
  }
  const mcpKey = (f: McpForm): string => (f.edit ? `mcp:${f.edit.id}` : "mcp");
  // 出ている欄が全部空になったら、次に書くものは別のもの（しまった鍵の欄は数えない）
  type McpField = "name" | "where" | "secret";
  function noteMcp(at?: McpField): void {
    const shown: McpField[] = needsSecret() ? ["name", "where", "secret"] : ["name", "where"];
    wrote(
      mcpKey(form),
      { text: shown.map((k) => form[k]).join(""), refs: [] },
      shown.some((k) => k !== at && form[k])
    );
  }
  function saveMcp(): void {
    const f = form,
      { edit } = f;
    if (isRunning("mcp")) return;
    const look = (): string => JSON.stringify([f.name, f.how, f.where, f.auth, f.secret]),
      before = look(),
      sent = press(
        { key: mcpKey(f), read: () => ({ text: f.name + f.where, refs: [] }), write: () => {} },
        { secret: true }
      ),
      made = {
        id: edit?.id ?? null,
        name: f.name.trim(),
        address: f.where.trim(),
        local: f.how === "cmd",
        enabled: edit?.enabled ?? true,
        secret: needsSecret() ? f.secret.trim() : null
      };
    ask(
      "mcp",
      made.name,
      () =>
        sent
          .send("save_mcp", () => made)
          .catch((error: unknown) => {
            // 小窓は開いたまま、理由を欄の下に出す
            if (form !== f || dlg !== "addMcp") throw error;
            f.bad = failText(error, { at: made.name });
            quiet();
            return undefined;
          }),
      (out, here) => {
        if (!out) return;
        const { server } = out;
        // 待っているあいだに直していたら、閉じずに残す。続きは、いま足したものへの直し
        // （全部消して書き直していたら、これから足す別のもの）
        const other = sent.rewritten && !edit;
        if (here && (other || look() !== before)) {
          if (!other) f.edit = server;
        } else if (here) {
          dlg = null;
          page = "apps";
          appSel = server.id;
        }
        toast(
          `<b>${esc(server.name)} ${edit ? "saved" : "added"}</b><div class="tr">${server.state === "needs_sign_in" ? "Sign in to finish" : "Every agent can use it"}</div>`
        );
      }
    );
  }
  function importMcp({ name, address, local }: FoundMcpServer): void {
    ask(
      `mcp:${name}`,
      name,
      () => store.call("save_mcp", { id: null, name, address, local, enabled: true, secret: null }),
      ({ server }, here) => {
        if (here) {
          dlg = null;
          appSel = server.id;
        }
        toast(`<b>${esc(name)} added</b><div class="tr">Every agent can use it</div>`);
      }
    );
  }
  const setPolicy = (
    connector_id: string,
    kind: Policy["kind"],
    target: string | null,
    level: Policy["level"]
  ): void => ask("policy", "Sending", () => store.call("set_policy", { connector_id, kind, target, level }));

  // ---------- 操作 ----------
  root.addEventListener("click", (e) => {
    const t = targetOf(e);
    if (closing || !t || !el) return;
    const at = (s: string): HTMLElement | null => t.closest<HTMLElement>(s);
    if (at("[data-st-login-stop]")) {
      browserWait = null;
      void store.call("stop_github_login", {}).catch(() => {});
      return render();
    }
    // 小窓の中の小窓
    if (dlg) {
      if (at("[data-st-cancelcursor]")) {
        cursorAttempt++;
        if (
          made?.kind === "cursor" &&
          store.data.client_apps.some((c) => c.id === made?.id && c.state === "waiting")
        ) {
          const app_id = made.id;
          made = null;
          ask("cancel-cursor", "Cursor", () => store.call("remove_app", { app_id }));
        }
      }
      if (at("[data-st-dlgclose]") || t.matches("[data-st-dlgout]")) {
        if (menu && t.matches("[data-st-dlgout]")) {
          menu = null;
          return render();
        }
        closeRule();
        return render();
      }
      const go = at("[data-st-dlg]");
      if (go) {
        dlg = oneOf(DIALOGS, go.dataset.stDlg) ?? null;
        newForm();
        return render();
      }
      const hw = at("[data-st-how]");
      if (hw) {
        form.how = hw.dataset.stHow === "cmd" ? "cmd" : "url";
        noteMcp();
        return render();
      }
      const au = at("[data-st-auth]");
      if (au) {
        form.auth = au.dataset.stAuth === "key" ? "key" : "auto";
        noteMcp();
        return render();
      }
      // 外のアプリをつなぐ
      const cl = at("[data-st-client]:not([disabled])");
      if (cl) {
        client = oneOf(APP_KINDS, cl.dataset.stClient) ?? client;
        dlg = "howto";
        return render();
      }
      if (at("[data-st-cursor]"))
        return connectClient("cursor", async ({ id }) => {
          await store.call("open_app_setup", { app_id: id });
        });
      const lvb = at("[data-st-level]");
      if (lvb && allow) {
        allow.level =
          oneOf(
            LEVELS.map(([k]) => k),
            lvb.dataset.stLevel
          ) ?? allow.level;
        return render();
      }
      const added = engineBy(at("[data-st-newprov]")?.dataset.stNewprov);
      if (added) {
        provSel = added.id;
        mdDetail = true;
        dlg = null;
        return render();
      }
      if (at("[data-st-allow]")) return answerApp(true);
      if (at("[data-st-refuse]")) return answerApp(false);
      const f = store.data.found_mcp_servers.find((x) => x.name === at("[data-st-import]")?.dataset.stImport);
      if (f) return importMcp(f);
      const cpy = at("[data-st-copy]");
      if (cpy) return copyIt(cpy.dataset.stCopy ?? "");
      const src = oneOf(keysOf(APPS), at("[data-st-connect]:not([disabled])")?.dataset.stConnect);
      if (src) return begin(src);
      if (at("[data-st-github]") && github?.code && github.url && !github.copied) {
        const login = github;
        github.copied = true;
        void copyText(github.code).then(
          () => {
            if (github === login) window.open(login.url);
          },
          (error: unknown) => {
            if (github !== login) return;
            login.copied = false;
            sorry("GitHub", error);
          }
        );
        return render();
      }
      // 鍵を作るページは、いつものブラウザで開く（窓の外へ出すのは裏の仕事）
      if (at("[data-st-callback]"))
        return void copied1("callback", X_CALLBACK_URL).catch((error: unknown) => sorry("X", error));
      if (at("[data-st-google-api]")) return void window.open(GOOGLE_API_URL);
      if (at("[data-st-keylink]") && keyFor) return void window.open(KEY_FORMS[keyFor.src].url);
      if (at("[data-st-keyback]")) {
        const only = keyFor?.only || github?.only,
          retry = keyFor?.retry || github?.retry;
        resetLogin();
        dlg = only || retry ? null : "addApp";
        if (only) return close();
        return render();
      }
      if (at("[data-st-keyok]")) return keyFor ? connect(keyFor.src, keyFor.v) : undefined;
      if (at("[data-st-addmcp]")) return saveMcp();
      if (dlg !== "rule") return;
    }
    if (t.matches("[data-st-out]") || at("[data-st-close]")) return close();
    // 狭いとき：虫めがねで目次を広げる（探す欄つき）。目次の外を押すとたたむ
    if (at(".st-search") && el.modal.classList.contains("is-compact") && !navOpen) {
      setNav(true);
      el.q.focus();
      return;
    }
    if (navOpen && !at(".st-nav")) setNav(false);
    if (at("[data-st-mdback]")) {
      mdDetail = false;
      return render();
    }
    if (at("[data-ak-model]")) {
      menu = menu === "model" ? null : "model";
      P().open();
      return render();
    }
    if (P().click(t, menu === "model")) {
      if (!newAuto) saveModel();
      return render();
    }
    // 作る画面の書く欄：＋（ファイル）・マイク
    if (newAuto) {
      if (at("[data-ak-attach]")) {
        menu = menu === "autotray" ? null : "autotray";
        return render();
      }
      if (at("[data-ak-addfile]")) {
        menu = null;
        render();
        return root.querySelector<HTMLElement>("[data-ak-file]")?.click();
      }
      const ur = at("[data-st-unref]");
      if (ur) {
        // 前に付けたものが先、いま付けたものが後ろに並んでいる
        const n = Number(ur.dataset.stUnref);
        if (n < newAuto.kept.length) newAuto.kept = newAuto.kept.filter((_, i) => i !== n);
        else letGo(newAuto.refs.splice(n - newAuto.kept.length, 1));
        noteAuto(newAuto);
        return render();
      }
      if (at("[data-ak-mic]")) {
        if (autoVoice) return autoVoice.stop();
        const a = newAuto;
        a.rec = true;
        menu = null;
        autoVoice = dictate(
          { place: "automation", item_id: null },
          () => root.querySelector("[data-st-autoin]"),
          () => {
            autoVoice = null;
            a.rec = false;
            quiet();
          }
        );
        return render();
      }
    }
    const to = at("[data-st-page]")?.dataset,
      pg = oneOf(keysOf(PAGES), to?.stPage);
    if (pg) {
      goPage(pg, to?.stWith);
      return render();
    }
    if (at("[data-st-q]")) return;
    const rs = at("[data-st-reset]")?.dataset.stReset;
    if (isPrefKey(rs)) return resetPrefs([rs]);
    if (at("[data-st-restore]")) return resetPrefs(PAGE_KEYS[page] ?? []);

    // ⋯ のメニューの中身
    const ac = at("[data-st-act]");
    if (ac) {
      const m = menu ?? "",
        act = ac.dataset.stAct,
        dots = `[data-st-menu="${CSS.escape(m)}"]`;
      menu = null;
      const of = (head: string): string | undefined =>
        m.startsWith(head) ? m.slice(head.length) : undefined;
      const a = autoBy(of("ax")),
        app = store.data.client_apps.find((c) => c.id === of("ox-")),
        r = ruleBy(of("rm-"));
      if (a && act === "edit") return openAuto(a);
      if (a && act === "run")
        return later(
          "auto" + a.id,
          a.text,
          () => store.call("run_automation", { automation_id: a.id }),
          () => toast(`<b>Ran it</b><div class="tr">${esc(a.text.slice(0, 18))}…</div>`),
          1500
        );
      if (a && act === "del") {
        // 消したあとで、同じ例からもう一度作れるように
        const ex = AUTOMATION_EXAMPLES.find((x) => x.text === a.text);
        sure(
          { title: "Delete this automation?", act: "Delete", forever: true, name: a.text },
          dots,
          `auto:${a.id}`,
          () => store.call("delete_automation", { automation_id: a.id }),
          () => ex && tries.forget(`auto-example:${ex.id}`)
        );
      }
      if (a?.first_item_id && act === "open") {
        close();
        return onOpenThread(a.first_item_id);
      }
      if (app && act === "remove")
        sure({ title: `Remove ${app.name}?`, act: "Remove", name: app.name }, dots, `app:${app.id}`, () =>
          store.call("remove_app", { app_id: app.id })
        );
      if (r && act === "edit") return openRule(r);
      if (r && act === "delete")
        sure(
          { title: "Delete this rule?", act: "Delete", forever: true, name: "Rules" },
          dots,
          `rule:${r.id}`,
          () => store.call("delete_rule", { rule_id: r.id }),
          () => toast("<b>Rule deleted</b>")
        );
      return render();
    }
    const sd = oneOf(
      DAYS.map(([k]) => k),
      at("[data-st-day]")?.dataset.stDay
    );
    if (sd && newAuto) {
      toggleDay(newAuto.repeat, sd);
      return render();
    }
    const mu = at("[data-st-multi]");
    if (mu) {
      const val = mu.dataset.stMulti;
      const c = connBy(menu?.slice(6));
      root.querySelector<HTMLInputElement>("[data-st-find]")?.focus({ preventScroll: true });
      if (c)
        saveConn(c, {
          scopes: c.scopes.filter((x) => x.selected !== (x.name === val)).map((x) => x.name)
        });
      return;
    }
    if (at("[data-st-notification-settings]")) {
      void store.call("open_notification_settings", {}).catch((error: unknown) => sorry("Settings", error));
      return;
    }
    const s = at("[data-st-sw]");
    if (s) {
      const k = s.dataset.stSw ?? "";
      const of = (head: string): string | undefined =>
        k.startsWith(head) ? k.slice(head.length) : undefined;
      const [engine, model = ""] = (of("model|") ?? "").split("|");
      const g = engineBy(of("eng-")),
        gm = engineBy(engine),
        on = connBy(of("on-")),
        ag = connBy(of("ag-")),
        archive = connBy(of("archive-")),
        a = autoBy(of("auto")),
        r = ruleBy(of("rule")),
        c = store.data.client_apps.find((x) => x.id === of("cl-")),
        server = mcpBy(of("mcp-")),
        key = oneOf(SWITCH_KEYS, k);
      if (g) saveEngine(g, { enabled: !g.enabled });
      if (gm)
        saveEngine(gm, {
          hidden_models: gm.models.filter((x) => x.hidden !== (x.name === model)).map((x) => x.name)
        });
      if (on) saveConn(on, { enabled: !on.enabled });
      if (archive && archive.archive_done !== null)
        saveConn(archive, { archive_done: !archive.archive_done });
      if (ag) saveConn(ag, { agents_allowed: !ag.agents_allowed });
      if (a) changeAuto(a, { enabled: !a.enabled });
      if (r)
        ask(`rule:${r.id}`, "Rules", () =>
          store.call("save_rule", { id: r.id, text: r.text, enabled: !r.enabled })
        );
      if (c)
        ask(`app:${c.id}`, c.name, () =>
          store.call("pause_app", { app_id: c.id, paused: c.state === "connected" })
        );
      if (server)
        ask(`mcp:${server.id}`, server.name, () =>
          store.call("save_mcp", {
            id: server.id,
            name: server.name,
            address: server.address,
            local: server.local,
            enabled: !server.enabled,
            secret: null
          })
        );
      if (k === "notify") change({ notify: v().notify === "off" ? "all" : "off" });
      if (key) change({ [key]: !v()[key] });
      return;
    }
    const mn = at("[data-st-menu]");
    if (mn) {
      const to = mn.dataset.stMenu ?? null;
      menu = menu === to ? null : to;
      return render();
    }
    const pk = at("[data-st-pick]");
    if (pk) {
      const parts = (pk.dataset.stPick ?? "").split("|"),
        val = parts.pop() ?? "",
        id = parts.join("|");
      pickValue(id, val);
      menu = null;
      return render();
    }
    if (menu && !at(".ak-menu, .ak-pop, .ak-tray")) {
      menu = null;
      render();
    }

    const st = at("[data-st-set]");
    if (st) {
      const [k, val = ""] = (st.dataset.stSet ?? "").split("|");
      if (k === "theme") pickPref(k, val);
      return;
    }
    const pv = at("[data-st-prov]");
    if (pv && !at(".st-sw")) {
      provSel = pv.dataset.stProv === OUTSIDE ? OUTSIDE : (engineBy(pv.dataset.stProv)?.id ?? provSel);
      mdDetail = true;
      return render();
    }
    const ap = at("[data-st-app]");
    if (ap && !at(".st-sw")) {
      appSel = ap.dataset.stApp;
      mdDetail = true;
      return render();
    }
    const up = engineBy(at("[data-st-update]")?.dataset.stUpdate);
    if (up)
      return later(
        up.id,
        engName(up),
        () => store.call("update_engine", { engine_id: up.id }),
        undefined,
        1600
      );
    if (at("[data-st-updall]"))
      return later(
        "checkall",
        "Providers",
        () =>
          Promise.all(
            installed()
              .filter(behind)
              .map((g) => store.call("update_engine", { engine_id: g.id }))
          ),
        undefined,
        1600
      );
    if (at("[data-st-checkall]"))
      return later("checkall", "Providers", () => store.call("check_engines", {}), undefined, 1200);
    const rv = at("[data-st-reveal]");
    if (rv) {
      const k = rv.dataset.stReveal ?? "";
      if (!shownMail.delete(k)) shownMail.add(k);
      return render();
    }
    const eo = engineBy(at("[data-st-engout]")?.dataset.stEngout);
    if (eo)
      return sure(
        { title: `Sign out of ${engName(eo)}?`, act: "Sign out", name: engName(eo) },
        `[data-st-engout="${CSS.escape(eo.id)}"]`,
        `eng:${eo.id}`,
        () => store.call("sign_out_engine", { engine_id: eo.id }),
        () => toast(`<b>Signed out of ${engName(eo)}</b><div class="tr">${esc(eo.plan ?? "")}</div>`)
      );
    const ei = engineBy(at("[data-st-engin]")?.dataset.stEngin);
    if (ei)
      return later(
        "in-" + ei.id,
        engName(ei),
        () => store.call("sign_in_engine", { engine_id: ei.id }),
        () => toast(`<b>Signed in to ${engName(ei)}</b><div class="tr">${esc(ei.plan ?? "")}</div>`)
      );
    const rc = engineBy(at("[data-st-recheck]")?.dataset.stRecheck);
    if (rc)
      return later(
        rc.id,
        engName(rc),
        () => store.call("check_engines", {}),
        () => {
          if (engineBy(rc.id)?.state === "not_installed")
            toast('<b>Not found yet</b><div class="tr">Run the command, then check again</div>');
        },
        1200
      );
    if (at("[data-st-addprov]")) {
      // 1つも知らないときは、探すところから
      if (!store.data.engines.length)
        return later("checkall", "Providers", () => store.call("check_engines", {}), undefined, 1200);
      dlg = "addProvider";
      return render();
    }
    const rcn = connBy(at("[data-st-reconnect]")?.dataset.stReconnect);
    if (rcn) return reconnect(rcn);
    const ck = connBy(at("[data-st-check]")?.dataset.stCheck);
    if (ck)
      return later(
        "chk-" + ck.id,
        SOURCES[ck.service].name,
        () => store.call("check_connector", { connector_id: ck.id }),
        undefined,
        1100
      );
    const an = at("[data-st-another]");
    if (an) {
      dlg = "addApp";
      return render();
    }
    const off = connBy(at("[data-st-off]")?.dataset.stOff);
    if (off)
      return sure(
        {
          title: `Disconnect ${SOURCES[off.service].name}?`,
          act: "Disconnect",
          name: SOURCES[off.service].name
        },
        `[data-st-off="${CSS.escape(off.id)}"]`,
        `con:${off.id}`,
        () => store.call("disconnect", { connector_id: off.id }),
        () =>
          toast(
            `<b>${esc(SOURCES[off.service].name)} disconnected</b><div class="tr">Nothing comes in from it now</div>`
          )
      );
    const dl = at("[data-st-dlg]");
    if (dl) {
      dlg = oneOf(DIALOGS, dl.dataset.stDlg) ?? null;
      newForm();
      render();
      root.querySelector<HTMLElement>("[data-st-f]")?.focus();
      return;
    }
    const sg = mcpBy(at("[data-st-signin]")?.dataset.stSignin);
    if (sg) return later(sg.id, sg.name, () => store.call("sign_in_mcp", { mcp_id: sg.id }));
    const em = mcpBy(at("[data-st-editmcp]")?.dataset.stEditmcp);
    if (em) {
      newForm(em);
      dlg = "addMcp";
      return render();
    }
    const rm = mcpBy(at("[data-st-rmmcp]")?.dataset.stRmmcp);
    if (rm)
      return sure(
        { title: `Remove ${rm.name}?`, act: "Remove", forever: true, name: rm.name },
        `[data-st-rmmcp="${CSS.escape(rm.id)}"]`,
        `mcp:${rm.id}`,
        () => store.call("delete_mcp", { mcp_id: rm.id })
      );
    const rw = at("[data-st-review]:not([disabled])")?.dataset.stReview;
    if (rw) return review(rw);
    const cp = at("[data-st-copy]");
    if (cp) return copyIt(cp.dataset.stCopy ?? "");
    const ua = store.project(at("[data-st-unarch]")?.dataset.stUnarch);
    if (ua) return ask(`proj:${ua.id}`, ua.name, () => store.call("restore_project", { project_id: ua.id }));
    const pm = at("[data-st-proj]");
    if (pm) return onProjectMenu(pm.dataset.stProj ?? "", pm);
    if (at("[data-st-newproj]")) return onAddProject();
    if (at("[data-st-saveto]"))
      return void once("folder", () => store.call("choose_folder", { near: v().project_folder })).then(
        (out) => out?.short && change({ project_folder: out.short }),
        (error: unknown) => sorry("Settings", error)
      );
    if (at("[data-st-newauto]")) return openAuto();
    if (at("[data-st-autoback]")) {
      closeAuto(true);
      return render();
    }
    if (at("[data-st-autocancel]")) {
      closeAuto(false);
      return render();
    }
    if (at("[data-st-autosave]")) return saveAuto();
    const use = at("[data-st-use]");
    if (use) {
      const ex = AUTOMATION_EXAMPLES.find((x) => x.id === use.dataset.stUse);
      if (!ex) return;
      if (isRunning("auto")) return;
      autoPicker.start(v().default_model);
      const sent = press(`auto-example:${ex.id}`),
        made = {
          id: null,
          text: ex.text,
          attachments: [],
          keep_attachments: [],
          repeat: ex.repeat,
          match_text: ex.match_text,
          mode: v().default_mode,
          choice: autoPicker.choice(),
          project_id: null,
          enabled: true
        };
      return ask(
        "auto",
        "Automations",
        () => sent.send("save_automation", () => made),
        (out, here) => {
          if (!out) return;
          const { automation } = out;
          if (here) flash = "auto" + automation.id;
          if (here && el) el.scroll.scrollTop = 0;
          toast(`<b>Automation added</b><div class="tr">${esc(whenOf(ex))}</div>`);
        }
      );
    }
    if (at("[data-st-newrule]")) return openRule();
    if (at("[data-st-addrule]")) return saveRule();
    if (at("[data-st-export]"))
      return ask(
        "export",
        "Export",
        () => store.call("export_data", {}),
        ({ path }) => {
          // 場所を選ばずにやめたら、何も出さない
          if (path) toast(`<b>Exported</b><div class="tr">${esc(path.split(/[/\\]/).pop() ?? path)}</div>`);
        }
      );
    // 消えたら data.deleted が届いて、はじめの練習から開き直す
    if (at("[data-st-del]"))
      return sure(
        { title: "Delete all data?", act: "Delete", forever: true, name: "Delete all data" },
        "[data-st-del]",
        "delete",
        () => store.call("delete_all", {})
      );
    if (at("[data-st-restart]")) {
      updateState = "restart";
      return later(
        "restart",
        APP_NAME,
        () => store.call("install_app_update", {}),
        // うまくいけば、このままアプリが閉じて開き直す
        undefined,
        0,
        (error) => {
          updateState = "idle";
          sorry(APP_NAME, error);
        }
      );
    }
    if (at("[data-st-checkupd]")) {
      updateState = "busy";
      return later(
        "update",
        APP_NAME,
        async () => {
          ({ version, latest } = await store.call("check_app_update", {}));
          updateState = "done";
        },
        undefined,
        1400,
        (error) => {
          updateState = "idle";
          sorry(APP_NAME, error);
        }
      );
    }
  });

  root.addEventListener("input", (e) => {
    const t = fieldAt(e, "input, textarea");
    if (!t) return;
    if (t instanceof HTMLInputElement && t.matches("[data-st-find]")) return filterScopes(t);
    if (t.matches("[data-st-q]")) {
      if (e instanceof InputEvent && e.isComposing) return;
      q = t.value;
      return render();
    }
    if (t.dataset.stF) {
      const field = oneOf(["name", "where", "secret"], t.dataset.stF);
      if (field) {
        form[field] = t.value;
        noteMcp(field);
      }
      form.bad = undefined;
      root.querySelector(".st-err")?.remove();
      const b = root.querySelector<HTMLButtonElement>("[data-st-addmcp]");
      if (b) b.disabled = !mcpReady();
      return;
    }
    if (t.matches("[data-st-key]")) {
      const kf = keyFor;
      if (!kf) return;
      if (kf.src === "google_calendar" && t.dataset.stKey === "0" && t.value.trimStart().startsWith("{")) {
        try {
          const json = JSON.parse(t.value) as Record<string, unknown>;
          const keys = (json.installed ?? json.web ?? json) as Record<string, unknown>;
          if (typeof keys.client_id === "string" && typeof keys.client_secret === "string") {
            t.value = keys.client_id;
            kf.v[1] = keys.client_secret;
            need<HTMLInputElement>(root, '[data-st-key="1"]').value = keys.client_secret;
          }
        } catch {
          /* 入力途中の JSON はそのまま残す */
        }
      }
      kf.v[Number(t.dataset.stKey)] = t.value;
      delete kf.bad;
      root.querySelector(".st-err")?.remove();
      t.removeAttribute("aria-invalid");
      const b = root.querySelector<HTMLButtonElement>("[data-st-keyok]");
      if (b) b.disabled = !KEY_FORMS[kf.src].labels.every((_, i) => kf.v[i]?.trim());
      return;
    }
    if (t.matches("[data-st-rulein]")) {
      if (!ruleForm) return;
      ruleForm.text = t.value;
      wrote(ruleKey(ruleForm), { text: t.value, refs: [] });
      fitInput(t, 160);
      const b = root.querySelector<HTMLButtonElement>("[data-st-addrule]");
      if (b) b.disabled = !t.value.trim();
      return;
    }
    if (t.matches("[data-st-autoin]")) {
      if (!newAuto) return;
      newAuto.text = t.value;
      noteAuto(newAuto);
      fitInput(t, 300);
      const b = root.querySelector<HTMLButtonElement>("[data-st-autosave]");
      if (b) b.disabled = !canSave(newAuto);
      return;
    }
    P().input(t, root);
  });
  root.addEventListener("compositionend", (e) => {
    const t = inputAt(e, "[data-st-q]");
    if (t) {
      q = t.value;
      render();
    }
  });
  root.addEventListener("change", (e) => {
    const t = inputAt(e, "[data-ak-file]");
    if (t) void addFiles(t.files);
  });
  root.addEventListener("paste", (e) => {
    if (!newAuto || !hits(e, "[data-st-autoin]")) return;
    const im = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (!im.length) return;
    e.preventDefault();
    void addFiles(im);
  });
  async function addFiles(files: Iterable<File> | null): Promise<void> {
    const a = newAuto;
    if (!a) return;
    // 読んでいるあいだに一覧へ戻っても、残した書きかけ（autoKeep）は同じ並びを持っている
    const { refs } = a;
    const work = attachTo(refs, files, (add) => {
      refs.push(...add);
      if (newAuto?.refs === refs) quiet();
    });
    // 読みはじめたら書きかけ。もう Schedule を押せる
    if (newAuto?.refs === refs) quiet();
    await work;
    // 読めずに何も残らなかったら、書きかけではない
    if (autoKeep?.refs === refs && !canSave(autoKeep)) autoKeep = null;
    if (newAuto?.refs === refs) quiet();
  }
  bindMotionCleanup(root);

  // 開いているあいだのキーは、全部ここで受ける
  onKeys("settings", (e) => {
    if (closing) return;
    const find = inputAt(e, "[data-st-find]");
    if (find && scopeKey(e, find)) return;
    // 時刻の一覧を開いているとき：数字を打つと、その時刻へ（9 → 9:00、930 → 9:30）
    if (menu && TIME_MENUS.has(menu) && /^\d$/.test(e.key) && !hits(e, "input, textarea")) {
      const tm = timeFromKeys(e.key),
        b = tm && root.querySelector<HTMLElement>(`[data-st-pick="${menu}|${tm}"]`);
      if (b) {
        e.preventDefault();
        b.focus();
        const L = must(b.closest(".ak-menu"), "time list");
        L.scrollTop = b.offsetTop - L.clientHeight / 2;
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (autoVoice) return autoVoice.cancel();
      if (dlg && menu) menu = null;
      else if (dlg) {
        closeRule();
      } else if (navOpen) {
        setNav(false);
        return;
      } else if (menu) menu = null;
      else if (q) q = "";
      else if (newAuto) closeAuto(true);
      else return close();
      return render();
    }
    if (e.key !== "Enter") return;
    if (hits(e, "[data-st-q]")) {
      e.preventDefault();
      root.querySelector<HTMLElement>(".st-res [data-st-page]")?.click();
    } else if (hits(e, "[data-st-key]")) {
      e.preventDefault();
      root.querySelector<HTMLElement>("[data-st-keyok]:not([disabled])")?.click();
    } else if (hits(e, "[data-st-rulein]") && !e.shiftKey) {
      e.preventDefault();
      saveRule();
    }
  });

  // page：開くページ。pick：そのページで選んでおくもの（Inbox の知らせの帯や、検索から）。add：アプリを足す小窓も出す
  const open: SettingsScreen["open"] = ({ page: p = page, pick, add } = {}) => {
    if (closing) return;
    visit++;
    // 前に「最新」と出たままにしない。もう一度調べられるようにする
    if (updateState === "done" && version === latest) updateState = "idle";
    resetLogin();
    dlg = null;
    if (!isOpen()) lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    goPage(p, pick);
    if (add) dlg = "addApp";
    let frame = el;
    if (!isOpen() || !frame) {
      root.hidden = false;
      frame = mount();
    }
    root.classList.remove("is-lone");
    render();
    frame.modal.focus({ preventScroll: true });
  };
  return {
    open,
    reconnect(id) {
      const c = connBy(id);
      if (!c) return;
      open({ page: "apps", pick: id });
      reconnect(c);
    },
    // はじめての画面などから：そのアプリをつなぐ小窓だけを出す。後ろに設定は見せない
    connectApp(src) {
      if (src !== "github") {
        open({ page: "apps" });
        root.classList.add("is-lone");
      }
      if (!github) begin(src, true);
    },
    close,
    isOpen,
    flash(id) {
      flash = id;
      if (isOpen()) render();
    },
    // 外（プロジェクトの小窓など）で中身が変わったとき
    refresh() {
      if (isOpen() && !closing) render();
    },
    update() {
      whenTyped(() => {
        appAsks();
        if (isOpen() && !closing) quiet();
      });
    }
  };
}
