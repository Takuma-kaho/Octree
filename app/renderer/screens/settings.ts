// S04 設定（アプリの上に大きく開く小窓）
// - サイドバーの Settings か ⌘, で開く。周りはぼかし、周りを押すか × か Esc で閉じる
// - 左に目次：上に検索、見出しで分ける（Agents / Inbox / Connections）。選んでいるところへ下じきが滑る
// - 右は「見出し → 枠 → 行」。行は左に名前と説明、右に選ぶ箱かスイッチ。変えた行だけ名前の横に ↺
// - たくさん並ぶもの（Providers・Apps）は、左に一覧・右に中身。折りたたみは使わない
// - つながる先は Connections（Apps・MCP servers・Other apps）。つないだものは、どのエンジンでも使える
// - メニュー・考え中・モデルのポップアップ・切り替えの下じきは shell/agent-ui.ts と seg.ts（右パネルと共通）
import type { AppLevel, Mode } from "@shared/codes";
import {
  CONNECTIONS,
  NOTICES,
  PROJECTS,
  SOURCES,
  type AppKey,
  type Connection,
  type PriKey
} from "../data/demo";
import {
  APP_CATALOG,
  APP_KEYS,
  ENGINES,
  MCP_SERVERS,
  FOUND_MCP,
  OUTSIDE,
  DELEGATED,
  AUTOMATIONS,
  AUTOMATION_EXAMPLES,
  RULES,
  NEWS,
  LICENSES,
  type Automation,
  type ClientKind,
  type InstalledEngine,
  type McpServer,
  type Rule
} from "../data/demo-settings";
import { sourceMark } from "../shell/sidebar-nav";
import { logo } from "../shell/brand";
import { copyText, esc, fieldAt, inputAt, hits, keysOf, must, need, oneOf, targetOf } from "../shell/dom";
import {
  isPrefKey,
  prefs,
  PREF_CHOICES,
  PREF_DEFAULTS,
  savePrefs,
  type PrefKey,
  type Prefs
} from "../shell/prefs";
import { APP_NAME, appMark } from "../shell/app-mark";
import {
  REPEAT,
  DAYS,
  TIMES,
  DATES,
  EVERY,
  freshRepeat,
  repeatLabel,
  nextRun,
  dateShort,
  everyName,
  toggleDay,
  timeFromKeys,
  centerCurrent,
  type RepeatDraft
} from "../shell/repeat";
import { captureSegs, playSegs, captureSwitches, playSwitches } from "../shell/seg";
import { LANGS, t as tr } from "../shell/i18n";
import { projMark } from "../shell/project-mark";
import {
  ic,
  IC as BASE_IC,
  av,
  PROVIDERS,
  createModelPicker,
  bindMotionCleanup,
  matrix,
  PERMS,
  PERM_DEFAULT,
  keepInside,
  type ModelPicker,
  type ModelSnapshot,
  type ProviderKey
} from "../shell/agent-ui";
import { priBars, priItems } from "../shell/pri-menu";
import { SEND_LEVELS, sendLevel, setSendLevel } from "../shell/sending";
import { composerHtml as composer, trayHtml as tray, fitInput, imageRefs, type Ref } from "../shell/composer";
import { HEARD } from "../data/demo-thread";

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
  apps: ic('<path d="M6 3v3M10 3v3M4.5 6h7v2.5a3.5 3.5 0 0 1-7 0Z"/><path d="M8 12v2"/>'),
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
  | "mcp"
  | "other"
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
  [
    "Connections",
    [
      ["apps", "Apps", IC.apps],
      ["mcp", "MCP servers", IC.mcp],
      ["other", "Other apps", IC.inbox]
    ]
  ],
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

// 設定の検索（ページ・行・言いかえ）
export const INDEX: [page: SettingsPage, name: string, keywords: string][] = [
  ["general", "Notify me about", "notification alert 通知"],
  ["general", "Quiet hours", "night do not disturb 夜"],
  ["general", "Morning summary", "digest 朝 まとめ"],
  ["general", "Send with", "enter keyboard 送信"],
  ["general", "Open at login", "startup 起動"],
  ["appearance", "Time format", "clock relative 時刻"],
  ["general", "Language", "english 日本語 中文 한국어 español português français deutsch 言語"],
  ["appearance", "Color scheme", "theme dark light テーマ"],
  ["appearance", "Text size", "font 文字"],
  ["appearance", "Inbox rows", "density compact 行"],
  ["appearance", "Reduce motion", "animation 動き"],
  ["appearance", "Forest on New thread", "scenery pixel 森 ドット絵 飾り"],
  ["providers", "Providers", "claude code codex engine version sign in エンジン"],
  ["providers", "Usage", "limit plan 使用量"],
  ["providers", "Permissions", "ask before allow access install delete command 権限 許可 確認"],
  ["providers", "Models", "opus gpt hide モデル"],
  ["threads", "Model for new threads", "default モデル"],
  ["threads", "Fallback model", "usage limit 代わり"],
  ["threads", "When it’s done", "mode review notify background 任せ方"],
  ["threads", "Priority", "agent decides 優先度"],
  ["automations", "Automations", "schedule repeat 自動"],
  ["rules", "Learn from what I do", "learning 学習"],
  ["rules", "New rule", "add write 決まり 書く"],
  ["projects", "Projects", "color icon folder rename archive 色 アイコン フォルダ 名前"],
  ["apps", "Apps", "gmail slack github x connect reconnect つながる"],
  ["mcp", "MCP servers", "custom tools 自分"],
  ["mcp", "Found in your agents", "import 取り込む"],
  ["other", "Let other apps use Octree", "cursor outside mcp 外"],
  ["other", "Connect an app", "cursor claude desktop key つなぐ 権限"],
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
const TIME_KEYS = ["qFrom", "qTo", "digestAt"] as const;
const TIME_MENUS = new Set<string>([...TIME_KEYS, "ed-time"]);
// スイッチの設定と、決まった値から選ぶ設定
const SWITCH_KEYS = [
  "sound",
  "badge",
  "quiet",
  "digest",
  "login",
  "askQuit",
  "scenery",
  "learn",
  "autoSort"
] as const;
type SwitchKey = (typeof SWITCH_KEYS)[number];
type ChoiceKey = keyof typeof PREF_CHOICES;

// 決まった値（変えたら名前の横に ↺。値は shell/prefs.ts）。ページごとに「元に戻す」の対象
const DEF = PREF_DEFAULTS;
const PAGE_KEYS: Partial<Record<SettingsPage, PrefKey[]>> = {
  general: [
    "notify",
    "sound",
    "badge",
    "quiet",
    "qFrom",
    "qTo",
    "digest",
    "digestAt",
    "login",
    "openTo",
    "send",
    "lang",
    "askQuit"
  ],
  appearance: ["theme", "size", "rows", "time", "motion", "scenery"],
  threads: ["fallback", "defMode", "pri", "stream"]
};
// テーマ：System なら OS に合わせる（tokens.css の data-theme）
function applyTheme(t: Prefs["theme"]): void {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

// onChange()：つながる先・プロジェクトが変わった（サイドバーの点・Inbox の知らせの帯・プロジェクトの名前と色を描き直す）
// onOpenThread(id)：自動の作業の最初のスレッドを開く（New thread の Automate で作ったもの）
// onEditProject(id | null, anchor)：プロジェクトを作る・直す小窓（サイドバーと同じもの）を開く
// onPrefs(key)：画面全体に効く設定（文字の大きさ・時刻・言語など）が変わったとき
export interface SettingsOptions {
  root: HTMLElement;
  onChange: () => void;
  onOpenThread: (id: string) => void;
  onEditProject: (id: string | null, anchor: HTMLElement) => void;
  onPrefs: (key: PrefKey) => void;
}
export interface SettingsScreen {
  open: (o?: { page?: SettingsPage | undefined; app?: string }) => void;
  connectApp: (src: AppKey) => void;
  close: () => void;
  isOpen: () => boolean;
  flash: (id: string) => void;
  refresh: () => void;
}
const DIALOGS = ["addApp", "appKey", "addMcp", "rule", "connect", "news", "licenses"] as const;
type Dialog = (typeof DIALOGS)[number];
// MCP サーバーを足す・直す小窓の中身。edit：直しているもの
interface McpForm {
  name: string;
  how: "url" | "cmd";
  where: string;
  auth: "auto" | "key";
  edit?: string;
}
const freshForm = (): McpForm => ({ name: "", how: "url", where: "", auth: "auto" });
// 作っている・直している自動の作業
interface AutoDraft {
  // 直しているもの。新しく作るときはない
  id?: number;
  text: string;
  refs: Ref[];
  repeat: RepeatDraft;
  mode: Mode;
  // 直す前の、いつ動くかの文
  was?: string;
  // マイクで聞き取っている
  rec?: boolean;
  engine?: ModelSnapshot;
}
interface RowOptions {
  id?: string;
  lead?: string;
  t: string;
  d?: string;
  c?: string;
  // 設定のキー。変えてあれば、名前の横に ↺ を出す
  k?: PrefKey;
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
  onChange,
  onOpenThread,
  onEditProject,
  onPrefs
}: SettingsOptions): SettingsScreen {
  const picker = createModelPicker();
  const autoPicker = createModelPicker(); // 自動の作業を作る画面のモデル
  const P = (): ModelPicker => (newAuto ? autoPicker : picker);
  const v = prefs;
  applyTheme(v.theme);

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
  let keyFor: { src: AppKey; v: string[]; bad?: boolean; only?: boolean } | null = null; // 鍵を入れているアプリ。only：はじめての画面から来た
  let dlg: Dialog | null = null; // 開いている小窓
  let form = freshForm();
  let appSel = CONNECTIONS[0]?.id;
  let provSel = ENGINES[0]?.id;
  let checked = "1m ago";
  let client: ClientKind = "cc";
  let connLevel: AppLevel = "suggest"; // Connect an app で選んでいる「どこまでできるか」
  let outside = true;
  let newAuto: AutoDraft | null = null; // 作っている・直している自動の作業（書きかけ）。ここで作ったものは今すぐは動かない
  let confirmDel = false;
  let updateState: "idle" | "busy" | "done" = "idle";
  let ruleForm: { id: number | undefined; text: string } | null = null; // 決まりを書く・直す小窓
  let autoKeep: AutoDraft | null = null; // 途中で閉じた、書きかけの自動の作業
  let lastFocus: HTMLElement | null = null;
  let closing = false;
  let seq = 100;
  let mdDetail = false; // 狭いとき（左に一覧・右に中身が並ばない）：中身を出しているか
  let navOpen = false; // 狭いとき：アイコンだけの目次を広げているか
  const shownMail = new Set<string>(); // 押して見せているメールアドレス（閉じると、また隠す）

  const isOpen = (): boolean => !root.hidden;
  const save = savePrefs;
  const installed = (): InstalledEngine[] => ENGINES.filter((g) => !g.missing);
  const liveEngines = (): InstalledEngine[] => installed().filter((g) => g.on);
  const engName = (g: InstalledEngine): string => PROVIDERS[g.p].name;
  // 押したボタンに書いてある id から、もとのものを探す
  const engineBy = (id: string | undefined): InstalledEngine | undefined =>
    installed().find((g) => g.id === id);
  const connBy = (id: string | undefined): Connection | undefined => CONNECTIONS.find((c) => c.id === id);
  const mcpBy = (id: string | undefined): McpServer | undefined => MCP_SERVERS.find((m) => m.id === id);
  const autoBy = (id: number): Automation | undefined => AUTOMATIONS.find((a) => a.id === id);
  const ruleBy = (id: number): Rule | undefined => RULES.find((r) => r.id === id);

  // ---------- 部品 ----------
  const rsBtn = (k: PrefKey): string =>
    v[k] !== DEF[k]
      ? `<button type="button" class="st-rs" data-st-reset="${k}" title="Reset to default">${IC.reset}</button>`
      : "";
  const row = ({ id, lead = "", t, d = "", c = "", k, cls = "" }: RowOptions): string =>
    `<div class="st-row${cls ? " " + cls : ""}${flash && flash === id ? " is-flash" : ""}"${id ? ` data-st-row="${id}"` : ""}>${lead ? `<span class="lead">${lead}</span>` : ""}<div class="tx"><div class="st-tt">${t}${k ? rsBtn(k) : ""}</div>${d ? `<div class="st-ds">${d}</div>` : ""}</div>${c ? `<div class="ctl">${c}</div>` : ""}</div>`;
  const sec = (
    title: string,
    body: string,
    { act = "", p = "", card = true, cls = "", id = "", fill = false }: SectionOptions = {}
  ): string =>
    `<section class="st-sec${fill ? " is-fill" : ""}"${id ? ` data-st-row="${id}"` : ""}>${title ? `<div class="st-sec-h"><h2>${title}</h2><span class="grow"></span>${act}</div>` : ""}${p ? `<p class="st-sec-p">${p}</p>` : ""}${card ? `<div class="st-card${cls ? " " + cls : ""}">${body}</div>` : body}</section>`;
  const sw = (k: string, on: boolean, label: string): string =>
    `<button type="button" class="st-sw${on ? " is-on" : ""}" data-st-sw="${k}" role="switch" aria-checked="${on}" aria-label="${esc(label)}"><i></i></button>`;
  const swv = (k: SwitchKey, label: string): string => sw(k, v[k], label);
  function dd(
    id: string,
    items: PickItem[],
    cur: string,
    anim: boolean,
    { sm = false, wide = false, left = false }: PickOptions = {}
  ): string {
    const open = menu === id;
    const c = must(items.find((x) => x[0] === cur) || items[0], id);
    return `<span class="st-anc"><button type="button" class="st-dd${sm ? " is-sm" : ""}${open ? " is-on" : ""}" data-st-menu="${id}" aria-expanded="${open}"><span class="v">${c[2] || ""}${esc(c[1])}</span>${IC.chev}</button>${open ? `<div class="ak-menu${left ? "" : " is-right"}${wide ? " is-wide" : ""}${items.length > 12 ? " is-scroll" : ""}${anim ? " is-new" : ""}" role="menu"${wide ? "" : ' style="min-width:100%"'}>${items.map(([val, n, pre, d]) => `<button type="button" class="ak-mi${cur === val ? " is-cur" : ""}" role="menuitem" data-st-pick="${id}|${val}">${pre || ""}<span class="tx">${esc(n)}${d ? `<small>${esc(d)}</small>` : ""}</span>${cur === val ? '<span class="chk">✓</span>' : ""}</button>`).join("")}</div>` : ""}</span>`;
  }
  const ddv = <K extends ChoiceKey>(
    k: K,
    items: PickItem<Prefs[K]>[],
    anim: boolean,
    o?: PickOptions
  ): string => dd(k, items, v[k], anim, o);
  // いくつでも選べるメニュー（押しても閉じない）
  function multi(id: string, label: string, items: string[], sel: string[], anim: boolean): string {
    const open = menu === id;
    const txt =
      sel.length === items.length
        ? `All ${label.toLowerCase()}`
        : !sel.length
          ? "None"
          : sel.slice(0, 2).join(", ") + (sel.length > 2 ? ` +${sel.length - 2}` : "");
    return `<span class="st-anc"><button type="button" class="st-dd${open ? " is-on" : ""}" data-st-menu="${id}" aria-expanded="${open}"><span class="v">${esc(txt)}</span>${IC.chev}</button>${open ? `<div class="ak-menu is-right${anim ? " is-new" : ""}" role="menu" style="min-width:210px"><h5>${label}</h5>${items.map((x) => `<button type="button" class="ak-mi" role="menuitemcheckbox" aria-checked="${sel.includes(x)}" data-st-multi="${id}|${esc(x)}"><span class="st-check${sel.includes(x) ? " is-on" : ""}">${IC.ok}</span><span class="tx">${esc(x)}</span></button>`).join("")}</div>` : ""}</span>`;
  }
  function more(id: string, items: MoreItem[], anim: boolean): string {
    const open = menu === id;
    return `<span class="st-anc"><button type="button" class="st-ib${open ? " is-on" : ""}" data-st-menu="${id}" aria-label="More" title="More" aria-expanded="${open}">${IC.more}</button>${open ? `<div class="ak-menu is-right${anim ? " is-new" : ""}" role="menu" style="min-width:170px">${items.map((it) => (it === "hr" ? '<div class="hr"></div>' : `<button type="button" class="ak-mi" role="menuitem" data-st-act="${it[0]}"${it[3] ? ' style="color:var(--st-danger)"' : ""}>${it[2]}<span class="tx">${it[1]}</span></button>`)).join("")}</div>` : ""}</span>`;
  }
  // メールアドレスはぼかして出す。押すと見える（もう一度押すと隠す）
  const mail = (key: string, m: string): string => {
    const on = shownMail.has(key);
    return `<button type="button" class="st-mask${on ? " is-shown" : ""}" data-st-reveal="${key}" title="${on ? "Click to hide" : "Click to show"}" aria-label="${on ? esc(m) : "Email hidden. Click to show"}"><span aria-hidden="true">${esc(m)}</span></button>`;
  };
  // 一覧の中（押すと行を選ぶ）では、ぼかしだけ。見せるのは右の中身で
  const mailText = (key: string, m: string): string =>
    `<span class="st-mask is-text${shownMail.has(key) ? " is-shown" : ""}"><span aria-hidden="true">${esc(m)}</span></span>`;
  // 狭いときだけ出る「← 一覧へ戻る」
  const backBtn = (name: string): string =>
    `<button type="button" class="st-back" data-st-mdback>${IC.back}${name}</button>`;
  const think = (t: string): string => `<span class="ak-think sm">${matrix("orbit")}${t}…</span>`;
  const mark = (src: AppKey): string => `<span class="st-mark">${sourceMark(src)}</span>`;
  const pav = (p: ProviderKey): string => `<span class="st-pav">${logo(PROVIDERS[p].logo)}</span>`;
  const usedBy = (): string =>
    `<div class="st-used"><span class="av">${liveEngines()
      .map((g) => av(g.p))
      .join(
        ""
      )}</span><span class="st-ds" style="margin:0">${liveEngines().map(engName).join(", ")}</span></div>`;
  const copyBtn = (k: string): string =>
    `<button type="button" class="st-ib" data-st-copy="${k}" aria-label="Copy" title="Copy">${copied === k ? IC.ok : IC.copy}</button>`;

  // ---------- General ----------
  function general(anim: boolean): string {
    return (
      sec(
        "Language",
        row({
          id: "lang",
          t: "Display language",
          d: "Buttons, menus, and notices. What people and agents write stays as it is.",
          k: "lang",
          c: ddv("lang", LANGS, anim)
        })
      ) +
      sec(
        "Notifications",
        row({
          id: "notify",
          t: "Notify me about",
          d: "A desktop notification when something lands in To decide.",
          k: "notify",
          c: ddv(
            "notify",
            [
              ["all", "Anything that needs me", IC.bell],
              ["urgent", "Only Urgent and High", priBars("high")],
              ["off", "Off", IC.bellOff]
            ],
            anim
          )
        }) +
          row({
            t: "Sound",
            d: "Play a sound with each notification.",
            k: "sound",
            c: swv("sound", "Sound")
          }) +
          row({
            t: "Count on the Dock icon",
            d: "How many items are waiting in To decide.",
            k: "badge",
            c: swv("badge", "Count on the Dock icon")
          }) +
          row({
            id: "quiet",
            t: "Quiet hours",
            d: "No notifications at night. Urgent still comes through.",
            k: "quiet",
            c: `${v.quiet ? `${dd("qFrom", HOURS, v.qFrom, anim, { sm: true })}<span style="color:var(--muted)">–</span>${dd("qTo", MORN, v.qTo, anim, { sm: true })}` : ""}${swv("quiet", "Quiet hours")}`
          }) +
          row({
            id: "digest",
            t: "Morning summary",
            d: "One notification with what’s waiting.",
            k: "digest",
            c: `${v.digest ? dd("digestAt", MORN, v.digestAt, anim, { sm: true }) : ""}${swv("digest", "Morning summary")}`
          })
      ) +
      sec(
        "Startup",
        row({
          id: "login",
          t: "Open at login",
          d: "Start the app when you log in to your Mac.",
          k: "login",
          c: swv("login", "Open at login")
        }) +
          row({
            t: "Open to",
            d: "What you see first when the app opens.",
            k: "openTo",
            c: ddv(
              "openTo",
              [
                ["decide", "To decide"],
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
            v.send === "enter"
              ? "Enter sends. Shift + Enter adds a new line."
              : "⌘ + Enter sends. Enter adds a new line.",
          k: "send",
          c: ddv(
            "send",
            [
              ["enter", "Enter"],
              ["cmd", "⌘ Enter"]
            ],
            anim
          )
        })
      ) +
      sec(
        "Confirmations",
        row({
          t: "Ask before quitting",
          d: "Only while an agent is still working.",
          k: "askQuit",
          c: swv("askQuit", "Ask before quitting")
        })
      )
    );
  }

  // ---------- Appearance ----------
  function appearance(anim: boolean): string {
    const pane = (c: string): string =>
      `<div class="p ${c}"><div class="s"><i style="width:80%"></i><i></i><i style="width:60%"></i></div><div class="m"><i style="width:55%"></i><i style="width:80%"></i><i style="width:40%"></i><div class="cmp"><b></b></div></div></div>`;
    const win = (k: Prefs["theme"]): string =>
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
              `<button type="button" class="st-scheme${v.theme === k ? " is-on" : ""}" data-st-set="theme|${k}" aria-pressed="${v.theme === k}"><span class="st-win">${win(k)}</span>${n}</button>`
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
          k: "size",
          c: ddv(
            "size",
            [
              ["s", "Small"],
              ["m", "Default"],
              ["l", "Large"]
            ],
            anim
          )
        }) +
          row({
            id: "rows",
            t: "Inbox rows",
            d:
              v.rows === "two"
                ? "Title on top, what it needs below."
                : "Everything on one line. More fit on screen.",
            k: "rows",
            c: ddv(
              "rows",
              [
                ["one", "One line"],
                ["two", "Two lines"]
              ],
              anim
            )
          }) +
          row({
            id: "time",
            t: "Time format",
            d: v.time === "relative" ? "Shown like “3m”." : "Shown like “14:05”.",
            k: "time",
            c: ddv(
              "time",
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
            k: "motion",
            c: ddv(
              "motion",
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
    const upd = installed().some((g) => g.ver !== g.latest);
    const list =
      ENGINES.map((g) => {
        if (g.missing)
          return `<div class="st-mi${provSel === g.id ? " is-on" : ""}" data-st-prov="${g.id}"><span class="st-pav is-miss">${logo(g.id)}</span><div class="tx"><div class="nm">${esc(g.name)}</div><div class="st-ds">Not installed</div></div></div>`;
        const u = g.ver !== g.latest;
        return `<div class="st-mi${provSel === g.id ? " is-on" : ""}" data-st-prov="${g.id}">${pav(g.p)}<div class="tx"><div class="nm">${PROVIDERS[g.p].name}<span class="st-mono">v${g.ver}</span>${u ? `<span class="up" title="Update available">${IC.update}</span>` : ""}</div><div class="st-ds${g.out ? " is-warn" : ""}">${g.out ? "Signed out" : `Signed in · ${esc(g.plan)}`}</div></div>${sw("eng-" + g.id, g.on, `Use ${PROVIDERS[g.p].name}`)}</div>`;
      }).join("") + `<button type="button" class="st-md-add" data-st-addprov>${IC.plus}Add provider</button>`;
    const g = must(
      ENGINES.find((x) => x.id === provSel),
      "selected provider"
    );
    let det: string;
    if (g.missing) {
      det = `${backBtn("Providers")}<div class="st-dh"><span class="st-pav is-miss">${logo(g.id)}</span><b>${esc(g.name)}</b></div>
        <div class="st-dsec"><h3>Install</h3><div class="st-drow"><div class="tx"><div class="st-ds">Run this in Terminal, then check again.</div></div><div class="ctl">${busy === g.id ? think("Checking") : `<button type="button" class="st-btn is-sm" data-st-recheck="${g.id}">${IC.refresh}Check again</button>`}</div></div><div class="st-code"><span class="st-mono">${esc(g.install)}</span>${copyBtn("inst-" + g.id)}</div></div>`;
    } else {
      const u = g.ver !== g.latest;
      const models = PROVIDERS[g.p].models;
      const hidden = models.filter((n) => g.hidden.includes(n)).length;
      const tools = [
        ...CONNECTIONS.filter((c) => c.agents && c.on && c.state === "connected").map(
          (c) => `<span class="st-chip">${sourceMark(c.source)}${esc(SOURCES[c.source].name)}</span>`
        ),
        ...MCP_SERVERS.filter((m) => m.on && m.state !== "need").map(
          (m) => `<span class="st-chip">${IC.mcp}${esc(m.id)}</span>`
        )
      ];
      // 使い切ったときの代わり（Threads › Fallback model）
      const fb = {
        none: "It waits until it resets",
        codex: "New threads switch to GPT-5.5",
        claude: "New threads switch to Claude Sonnet 5.5"
      }[v.fallback];
      const meter = ([n, pct, reset]: InstalledEngine["usage"][number]): string =>
        `<div class="st-drow is-use"><div class="tx"><div class="st-use-h"><span class="st-tt">${n}</span><span class="st-ds">${pct}% used · ${reset}</span></div><div class="st-meter${pct >= 80 ? " is-hi" : ""}"><i style="width:${pct}%"></i></div></div></div>`;
      det = `${backBtn("Providers")}<div class="st-dh">${pav(g.p)}<b>${PROVIDERS[g.p].name}</b><span class="grow"></span><span class="st-mono" style="color:var(--muted)">v${g.ver}</span></div>
        ${
          g.out
            ? `<div class="st-dsec"><h3>Status</h3><div class="st-drow"><div class="tx"><div class="st-tt">Signed out</div><div class="st-ds">New threads can’t use it until you sign in.</div></div><div class="ctl">${busy === "in-" + g.id ? think("Waiting for your browser") : `<button type="button" class="st-btn is-sm is-pri" data-st-engin="${g.id}">Sign in</button>`}</div></div></div>`
            : `<div class="st-dsec"><h3>Status</h3><div class="st-drow"><div class="tx"><div class="st-ds">Signed in as ${mail("acct-" + g.id, g.account)} · ${esc(g.plan)}</div>${u ? `<div class="st-ds" style="color:color-mix(in srgb,var(--accent) 85%,var(--fg))">v${g.latest} is available</div>` : ""}</div><div class="ctl">${busy === g.id ? think("Updating") : u ? `<button type="button" class="st-btn is-sm is-pri" data-st-update="${g.id}">${IC.out}Update now</button>` : '<span class="st-state">Up to date</span>'}</div></div></div>
        <div class="st-dsec"><h3>Usage <small>· ${esc(g.plan)}</small></h3>${g.usage.map(meter).join("")}<div class="st-drow"><div class="tx"><div class="st-ds">When it runs out: ${fb}</div></div><div class="ctl"><button type="button" class="st-btn is-sm is-ghost" data-st-page="threads">Fallback${IC.fwd}</button></div></div></div>
        <div class="st-dsec"><h3>Account</h3><div class="st-drow"><div class="tx"><div class="st-tt">${mail("acct-" + g.id, g.account)}</div><div class="st-ds">Uses the plan you already pay for. To use another account, sign out and sign in again.</div></div><div class="ctl"><button type="button" class="st-btn is-sm is-ghost" data-st-engout="${g.id}">Sign out</button></div></div></div>`
        }
        <div class="st-dsec"><h3>Permissions</h3><div class="st-drow is-inline"><div class="tx"><div class="st-tt">New threads</div></div><div class="ctl">${dd(
          "perm-" + g.p,
          PERMS.map((x): PickItem => [x.id, x.name, x.icon, x.desc]),
          PERM_DEFAULT[g.p],
          anim,
          { wide: true }
        )}</div></div></div>
        <div class="st-dsec"><h3>Models <small>· ${models.length} models${hidden ? ` · ${hidden} hidden` : ""}</small></h3>${models
          .map((n) => {
            const on = !g.hidden.includes(n);
            return `<div class="st-drow is-model${on ? "" : " is-off"}"><div class="tx"><div class="st-tt">${esc(PROVIDERS[g.p].label(n))}</div>${on ? "" : '<div class="st-ds">Hidden from the model list</div>'}</div><div class="ctl">${sw(`model|${g.id}|${n}`, on, `Show ${n}`)}</div></div>`;
          })
          .join("")}</div>
        <div class="st-dsec"><h3>What it can use</h3><div class="st-drow"><div class="tx"><div class="st-ds">From Connections. Its own settings stay as they are.</div><div class="st-chips">${tools.join("") || '<span class="st-ds">Nothing yet</span>'}</div></div><div class="ctl"><button type="button" class="st-btn is-sm is-ghost" data-st-page="apps">Connections${IC.fwd}</button></div></div></div>`;
    }
    const act = `${upd ? '<button type="button" class="st-tb" data-st-updall>Update all</button>' : ""}${busy === "checkall" ? `<span class="st-tb">${think("Checking")}</span>` : `<button type="button" class="st-tb" data-st-checkall>${IC.refresh}Checked ${checked}</button>`}`;
    return sec(
      "Providers",
      `<div class="st-md${mdDetail ? " show-detail" : ""}"><div class="st-md-list">${list}</div><div class="st-md-detail${detailCls("prov:" + g.id)}">${det}</div></div>`,
      { card: false, act, fill: true }
    );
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
            k: "fallback",
            c: ddv(
              "fallback",
              [
                ["none", "None"],
                ["codex", "GPT-5.5", av("codex")],
                ["claude", "Claude Sonnet 5.5", av("claude")]
              ],
              anim
            )
          }) +
          row({
            id: "defMode",
            t: "When it’s done",
            d: "How much it checks with you before finishing.",
            k: "defMode",
            c: ddv("defMode", modeItems, anim, { wide: true })
          }) +
          row({
            id: "pri",
            t: "Priority",
            d: "Agent decides sets it from what you write.",
            k: "pri",
            c: ddv("pri", priItems, anim)
          })
      ) +
      sec(
        "While it works",
        row({
          id: "stream",
          t: "Show the work",
          d:
            v.stream === "live" ? "Steps and text appear while the agent works." : "Only the result appears.",
          k: "stream",
          c: ddv(
            "stream",
            [
              ["live", "As it happens"],
              ["done", "When it’s finished"]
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
        refs: a.refs,
        unrefAttr: "data-st-unref",
        rec: !!a.rec,
        tray: menu === "autotray" ? tray({ anim, imgAttr: "data-st-autoimg" }) : "",
        trayOn: menu === "autotray",
        picker: autoPicker,
        modelOn: menu === "model",
        anim,
        noSend: true,
        accept: "image/*"
      }) +
      `<div class="st-card st-autorows">
        ${f(
          "Repeat",
          dd(
            "ed-freq",
            REPEAT.map(([k, n]): PickItem => [k, n]),
            r.freq,
            anim,
            o
          )
        )}
        ${r.freq === "week" ? f("Days", `<span class="nt-days">${DAYS.map(([k, n]) => `<button type="button" class="${r.days.includes(k) ? "is-on" : ""}" aria-pressed="${r.days.includes(k)}" data-st-day="${k}">${n}</button>`).join("")}</span>`) : ""}
        ${
          r.freq === "month"
            ? f(
                "Date",
                dd(
                  "ed-date",
                  DATES.map((d): PickItem => [d, dateShort(d)]),
                  r.date,
                  anim,
                  o
                )
              )
            : ""
        }
        ${
          r.freq === "hours"
            ? f(
                "Interval",
                dd(
                  "ed-every",
                  EVERY.map((n): PickItem => [n, everyName(n)]),
                  r.every,
                  anim,
                  o
                )
              )
            : ""
        }
        ${r.freq !== "like" && r.freq !== "hours" ? f("Time", dd("ed-time", HOURS, r.time, anim, o)) : ""}
        ${f("When it’s done", dd("ed-mode", modeItems, a.mode, anim, o))}
      </div>`
    );
  }
  const autoBtns = (a: AutoDraft): string =>
    `<button type="button" class="st-btn" data-st-autocancel>Cancel</button><button type="button" class="st-btn is-pri" data-st-autosave${a.text.trim() || a.refs.length ? "" : " disabled"}>${a.id ? "Save" : "Schedule"}</button>`;
  // id があれば直す。なければ新しく作る（途中で閉じたものがあれば、その続き）
  function openAuto(id?: number): void {
    const a = id ? autoBy(id) : undefined;
    autoPicker.restore((a || autoKeep)?.engine || picker.snapshot());
    newAuto = a
      ? {
          id: a.id,
          text: a.text,
          refs: [...(a.refs || [])],
          repeat: { ...freshRepeat(), ...a.repeat },
          mode: a.mode,
          was: a.when
        }
      : autoKeep || { text: "", refs: [], repeat: freshRepeat(), mode: v.defMode };
    if (!a) autoKeep = null;
    menu = null;
    entering = true;
    render();
    const t = root.querySelector<HTMLTextAreaElement>("[data-st-autoin]");
    t?.focus();
    t?.setSelectionRange(t.value.length, t.value.length);
  }
  // 閉じる。keep：書きかけを残す（Esc・一覧に戻る・別のページを押したとき）。Cancel なら捨てる
  function closeAuto(keep: boolean): void {
    if (keep && newAuto && !newAuto.id && (newAuto.text.trim() || newAuto.refs.length))
      autoKeep = { ...newAuto, rec: false, engine: autoPicker.snapshot() };
    newAuto = null;
    menu = null;
    entering = true;
  }
  function saveAuto(): void {
    if (!newAuto) return;
    const { text, refs, repeat: rr, mode, id: old, was } = newAuto;
    const like = rr.freq === "like";
    const next: Omit<Automation, "id" | "status" | "on"> = {
      text: text.trim(),
      kind: like ? "like" : "sched",
      repeat: rr,
      when: like && was ? was : repeatLabel(rr),
      mode,
      refs,
      engine: autoPicker.snapshot()
    };
    const id = old || ++seq;
    const a = old ? autoBy(old) : undefined;
    if (a) Object.assign(a, next, like ? {} : { status: nextRun(rr) });
    else AUTOMATIONS.unshift({ id, ...next, status: nextRun(rr) || "Never run", on: true });
    closeAuto(false);
    flash = "auto" + id;
    render();
  }

  function automations(anim: boolean): string {
    if (newAuto)
      return `<div class="st-compose">${autoForm(newAuto, anim)}<div class="st-compose-f">${autoBtns(newAuto)}</div></div>`;
    const rows = AUTOMATIONS.map((a) =>
      row({
        id: "auto" + a.id,
        lead: `<span class="st-mark">${a.kind === "sched" ? IC.clock : IC.bolt}</span>`,
        t: esc(a.text),
        d: `${esc(a.when)} · ${busy === "auto" + a.id ? "Running…" : esc(a.status)}`,
        c: `${dd("am" + a.id, modeItems, a.mode, anim, { sm: true })}${sw("auto" + a.id, a.on, "Turn on")}${more("ax" + a.id, [["edit", "Edit", IC.pen], ["run", "Run now", IC.play], ...(a.thread ? [["open", "Open first thread", IC.open] satisfies MoreItem] : []), "hr", ["del", "Delete", IC.trash, true]], anim)}`,
        cls: a.on ? "" : "is-off"
      })
    ).join("");
    const ex = AUTOMATION_EXAMPLES.filter((t) => !t.used);
    return (
      `<section class="st-sec"><div class="st-sec-h"><h2>Your automations</h2><span class="grow"></span><button type="button" class="st-btn is-sm" data-st-newauto>${IC.plus}New automation</button></div><div class="st-card">${rows || row({ t: '<span style="color:var(--muted);font-weight:400">No automations yet</span>' })}</div></section>` +
      (ex.length
        ? sec(
            "Start from an example",
            ex
              .map((t) =>
                row({
                  lead: `<span class="st-mark">${t.kind === "sched" ? IC.clock : IC.bolt}</span>`,
                  t: esc(t.text),
                  d: esc(t.when),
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
  const levelOf = (t: string): PriKey =>
    /Urgent|緊急/i.test(t) ? "urgent" : /High|高/i.test(t) ? "high" : /Low|低/i.test(t) ? "low" : "mid";
  function rules(anim: boolean): string {
    const K: [kind: Rule["kind"], name: string, desc: string][] = [
      ["hide", "Hide", "Kept out of To decide"],
      ["priority", "Priority", "Moved up or down"],
      ["recommendation", "Recommendations", "What the AI suggests first"]
    ];
    const used = (r: Rule): string =>
      r.hits
        ? `Applied ${r.hits} time${r.hits > 1 ? "s" : ""} · last ${esc(String(r.last))}`
        : "Not applied yet";
    const rr = (r: Rule): string =>
      row({
        id: "rule" + r.id,
        lead: r.kind === "priority" ? `<span class="st-mark">${priBars(levelOf(r.text))}</span>` : "",
        t: `${esc(r.text)}${r.fresh ? '<span class="st-new">New</span>' : ""}`,
        d: `${esc(r.from)} · ${used(r)}`,
        c: `${sw("rule" + r.id, r.on, "Turn on")}${more("rm-" + r.id, [["edit", "Edit", IC.pen], "hr", ["delete", "Delete", IC.trash, true]], anim)}`,
        cls: r.on ? "" : "is-off"
      });
    return (
      sec(
        "Learning",
        row({
          id: "learn",
          t: "Learn from what I do",
          d: v.learn
            ? "New rules are added from what you hide, how you change priority, and what you decide."
            : "Paused. The rules below still apply.",
          k: "learn",
          c: swv("learn", "Learn from what I do")
        }),
        { act: `<button type="button" class="st-btn is-sm" data-st-newrule>${IC.plus}New rule</button>` }
      ) +
      K.map(([k, n, d]) => {
        const L = RULES.filter((r) => r.kind === k);
        return L.length ? sec(`${n} <small>${d}</small>`, L.map(rr).join("")) : "";
      }).join("")
    );
  }

  // ---------- Inbox › Projects ----------
  // 作る・直すのは、サイドバーと同じ小窓（名前・色・アイコン・フォルダ）。ここは一覧と、アーカイブから戻すところ
  function projects(): string {
    const live = Object.entries(PROJECTS).filter(([, p]) => !p.archived);
    const arch = Object.entries(PROJECTS).filter(([, p]) => p.archived);
    return (
      sec(
        "Sorting",
        row({
          id: "autoSort",
          t: "Sort new items into projects",
          d: "Decides from the sender and what it’s about.",
          k: "autoSort",
          c: swv("autoSort", "Sort new items into projects")
        })
      ) +
      sec(
        "Projects",
        live
          .map(([id, p]) =>
            row({
              id: "proj-" + id,
              lead: `<span class="st-pm">${projMark(p)}</span>`,
              t: esc(p.name),
              d: p.folders?.[0]
                ? `<span class="st-mono">${esc(p.folders[0])}</span>${p.folders.length > 1 ? ` · ${p.folders.length - 1} more` : ""}`
                : "No folder yet",
              c: `<button type="button" class="st-btn is-sm" data-st-editproj="${id}">Edit</button>`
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
              .map(([id, p]) =>
                row({
                  lead: `<span class="st-pm" style="opacity:.5">${projMark(p)}</span>`,
                  t: esc(p.name),
                  c: `<button type="button" class="st-btn is-sm" data-st-unarch="${id}">Restore</button>`
                })
              )
              .join("")
          )
        : "")
    );
  }

  // ---------- Connections › Apps（左に一覧・右に中身） ----------
  function apps(anim: boolean): string {
    if (!connBy(appSel)) appSel = CONNECTIONS[0]?.id;
    const list =
      CONNECTIONS.map((c) => {
        const A = APP_CATALOG[c.source],
          feed = A.feeds.find((f) => f[0] === c.feed)?.[1] || "";
        const ds =
          c.state === "expired"
            ? '<div class="st-ds is-warn">Reconnect needed</div>'
            : !c.on
              ? '<div class="st-ds">Paused</div>'
              : `<div class="st-ds">${c.feed === "off" ? "Nothing comes in" : esc(feed)}</div>`;
        return `<div class="st-mi${appSel === c.id ? " is-on" : ""}" data-st-app="${c.id}">${mark(c.source)}<div class="tx"><div class="nm">${esc(SOURCES[c.source].name)}</div><div class="st-ds">${mailText("app-" + c.id, c.account)}</div>${ds}</div>${c.state === "expired" ? "" : sw("on-" + c.id, c.on, `Bring in from ${SOURCES[c.source].name}`)}</div>`;
      }).join("") + `<button type="button" class="st-md-add" data-st-dlg="addApp">${IC.plus}Add app</button>`;
    const c = connBy(appSel);
    if (!c)
      return sec(
        "Apps",
        `<div class="st-card">${row({ t: '<span style="color:var(--muted);font-weight:400">No apps yet</span>', c: `<button type="button" class="st-btn is-sm" data-st-dlg="addApp">${IC.plus}Add app</button>` })}</div>`,
        { card: false }
      );
    const A = APP_CATALOG[c.source];
    const status =
      busy === c.id
        ? think("Waiting for your browser")
        : c.state === "expired"
          ? `<button type="button" class="st-btn is-sm is-pri" data-st-reconnect="${c.id}">Reconnect</button>`
          : busy === "chk-" + c.id
            ? think("Checking")
            : `<button type="button" class="st-btn is-sm" data-st-check="${c.id}">${IC.refresh}Check now</button>`;
    const det = `${backBtn("Apps")}<div class="st-dh">${mark(c.source)}<b>${esc(SOURCES[c.source].name)}</b><span class="acct">${mail("app-" + c.id, c.account)}</span><span class="grow"></span>${c.state === "expired" ? '<span class="st-state is-warn">Reconnect needed</span>' : c.on ? '<span class="st-state">Connected</span>' : '<span class="st-state is-off">Paused</span>'}</div>
      <div class="st-dsec"><h3>Status</h3><div class="st-drow"><div class="tx"><div class="st-ds">${c.state === "expired" ? "Signed out. Nothing comes in until you reconnect." : `Last checked ${esc(c.checked)}`}</div></div><div class="ctl">${status}</div></div></div>
      <div class="st-dsec"><h3>Inbox</h3>
        <div class="st-drow"><div class="tx"><div class="st-tt">Bring into Inbox</div><div class="st-ds">What lands in To decide</div></div><div class="ctl">${dd("feed-" + c.id, A.feeds, c.feed, anim)}</div></div>
        ${A.scope ? `<div class="st-drow"><div class="tx"><div class="st-tt">From</div><div class="st-ds">Only these ${A.scope[0].toLowerCase()}</div></div><div class="ctl">${multi("scope-" + c.id, A.scope[0], A.scope[1], c.scope || A.scope[1], anim)}</div></div>` : ""}
      </div>
      <div class="st-dsec"><h3>Agents</h3><div class="st-drow"><div class="tx"><div class="st-tt">Agents can use it</div><div class="st-ds">${esc(A.can)}</div>${usedBy()}</div><div class="ctl">${sw("ag-" + c.id, c.agents, "Agents can use it")}</div></div></div>
      <div class="st-dsec"><h3>Sending</h3>
        ${A.own ? `<div class="st-drow is-inline"><div class="tx"><div class="st-tt">${A.own}</div></div><div class="ctl">${dd(`snd-${c.source}|${A.own}`, SEND_LEVELS, sendLevel(c.source, A.own), anim, { sm: true, wide: true })}</div></div>` : ""}
        ${DELEGATED.filter((d) => d.src === c.source && d.who !== A.own)
          .map(
            (d) =>
              `<div class="st-drow is-inline" data-st-row="snd-${esc(d.who)}"><div class="tx"><div class="st-tt">${esc(d.who)}</div><div class="st-ds">${d.kind}</div></div><div class="ctl">${dd(`snd-${c.source}|${d.who}`, SEND_LEVELS, d.level, anim, { sm: true, wide: true })}</div></div>`
          )
          .join("")}
        <div class="st-drow is-inline"><div class="tx"><div class="st-tt">${DELEGATED.some((d) => d.src === c.source && d.who !== A.own) ? "Everyone else" : "Everyone"}</div><div class="st-ds">Replies</div></div><div class="ctl"><span class="st-ds" style="margin:0">Ask me first</span></div></div>
      </div>
      <div class="st-dsec"><h3>Account</h3><div class="st-drow"><div class="tx"><div class="st-tt">${mail("app-" + c.id, c.account)}</div><div class="st-ds">Kept in your Mac’s Keychain</div></div><div class="ctl">${A.alt && !CONNECTIONS.some((x) => x.source === c.source && x.account === A.alt) ? `<button type="button" class="st-btn is-sm" data-st-another="${c.source}">${IC.plus}Another account</button>` : ""}<button type="button" class="st-btn is-sm is-ghost is-danger" data-st-off="${c.id}">Disconnect</button></div></div></div>`;
    return sec(
      "Apps",
      `<div class="st-md${mdDetail ? " show-detail" : ""}"><div class="st-md-list">${list}</div><div class="st-md-detail${detailCls("app:" + c.id)}">${det}</div></div>`,
      { card: false, p: "Bring things into Inbox, and let agents use them.", fill: true }
    );
  }

  // ---------- Connections › MCP servers ----------
  function mcp(anim: boolean): string {
    const st = (m: McpServer): string =>
      busy === m.id
        ? think("Waiting for your browser")
        : !m.on
          ? '<span class="st-state is-off">Turned off</span>'
          : m.state === "need"
            ? `<span class="st-state is-warn">Needs sign-in</span><button type="button" class="st-btn is-sm is-pri" data-st-signin="${m.id}">Sign in</button>`
            : m.local
              ? '<span class="st-state">Runs on this Mac</span>'
              : '<span class="st-state">Signed in</span>';
    return (
      sec(
        "MCP servers",
        MCP_SERVERS.length
          ? MCP_SERVERS.map((m) =>
              row({
                id: "mcp-" + m.id,
                lead: `<span class="st-mark">${m.local ? IC.laptop : IC.mcp}</span>`,
                t: esc(m.id),
                d: `<span class="st-mono">${esc(m.where)}</span>`,
                c: `${st(m)}${more("mm-" + m.id, [["edit", "Edit", IC.pen], ["toggle", m.on ? "Turn off" : "Turn on", IC.pause], "hr", ["remove", "Remove", IC.trash, true]], anim)}`,
                cls: m.on ? "" : "is-off"
              })
            ).join("")
          : row({ t: '<span style="color:var(--muted);font-weight:400">No MCP servers yet</span>' }),
        {
          p: `Every agent gets these: ${liveEngines().map(engName).join(", ")}. Their own settings stay as they are. Nothing comes into Inbox from them.`,
          act: `<button type="button" class="st-btn is-sm" data-st-dlg="addMcp">${IC.plus}Add server</button>`
        }
      ) +
      sec(
        "Found in your agents",
        FOUND_MCP.map((f) =>
          row({
            lead: `<span class="st-mark">${f.local ? IC.laptop : IC.mcp}</span>`,
            t: esc(f.id),
            d: `<span class="st-mono">${esc(f.where)}</span> · In ${esc(f.from)}`,
            c: f.added
              ? '<span class="st-state">Added</span>'
              : `<button type="button" class="st-btn is-sm" data-st-import="${f.id}">Add</button>`
          })
        ).join(""),
        { p: "Already set up in Claude Code or Codex. Adding copies it here without changing their files." }
      )
    );
  }

  // ---------- Connections › Other apps（外のエージェント） ----------
  // つないだアプリごとに、どこまでできるかを選ぶ。スイッチを切ると、そのアプリはすぐ何もできなくなる
  const LEVELS: [value: AppLevel, name: string, icon: string, desc: string][] = [
    ["view", "View only", IC.eye, "Read items and history"],
    ["suggest", "Can suggest", IC.inbox, "Add to To decide, write drafts"],
    ["work", "Can work", IC.play, "Start threads, tidy up items"]
  ];
  function other(anim: boolean): string {
    return (
      sec(
        "",
        row({
          id: "outside",
          lead: `<span class="st-mark">${IC.inbox}</span>`,
          t: "Let other apps use Octree",
          c: sw("outside", outside, "Let other apps use Octree")
        })
      ) +
      sec(
        "Connected",
        OUTSIDE.clients.length
          ? OUTSIDE.clients
              .map((c) =>
                row({
                  id: "cl-" + c.id,
                  lead: `<span class="st-mark">${logo(c.logo)}</span>`,
                  t: esc(c.name),
                  d: c.on && outside ? `Last used ${c.last}` : "Paused",
                  c: `${dd("lv-" + c.id, LEVELS, c.level, anim, { sm: true, wide: true })}${sw("cl-" + c.id, c.on && outside, `Let ${c.name} use Octree`)}${more("ox-" + c.id, [["remove", "Remove", IC.trash, true]], anim)}`,
                  cls: c.on && outside ? "" : "is-off"
                })
              )
              .join("")
          : row({ t: '<span style="color:var(--muted);font-weight:400">No apps yet</span>' }),
        {
          act: `<button type="button" class="st-btn is-sm" data-st-dlg="connect"${outside ? "" : " disabled"}>${IC.plus}Connect an app</button>`
        }
      )
    );
  }

  // ---------- Data・About ----------
  function data(anim: boolean): string {
    return (
      sec(
        "Storage",
        row({
          t: "On this computer",
          d: "Items 31 MB · Logs 15 MB · Settings 2 MB",
          c: '<span class="st-bar"><i style="width:46%;background:var(--fg);opacity:.7"></i><i style="width:22%;background:var(--fg);opacity:.35"></i><i style="width:4%;background:var(--accent)"></i></span><span class="st-ds" style="margin:0">48 MB</span>'
        }) +
          row({
            id: "keep",
            t: "Keep done items",
            d: "Older ones are removed from Done.",
            k: "keep",
            c: ddv(
              "keep",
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
            c: `<button type="button" class="st-btn is-sm" data-st-export>${IC.out}Export…</button>`
          })
      ) +
      sec(
        "Danger zone",
        row({
          id: "delete",
          t: "Delete all data",
          d: confirmDel
            ? "Delete everything? This can’t be undone."
            : "Removes items, decisions, and learned rules from this computer.",
          c: confirmDel
            ? '<button type="button" class="st-btn is-sm" data-st-delno>Cancel</button><button type="button" class="st-btn is-sm is-pri is-danger" data-st-delyes>Delete</button>'
            : '<button type="button" class="st-btn is-sm is-danger" data-st-del>Delete…</button>'
        }),
        { cls: "is-danger" }
      )
    );
  }
  function about(): string {
    const logo = appMark(30);
    const upd =
      updateState === "busy"
        ? think("Checking")
        : updateState === "done"
          ? '<span class="st-state">Up to date</span>'
          : '<button type="button" class="st-btn is-sm" data-st-checkupd>Check for updates</button>';
    return sec(
      "",
      row({ id: "version", lead: logo, t: APP_NAME, d: "Version 0.1.0", c: upd }) +
        row({
          t: "What’s new",
          d: `Version ${NEWS.version}`,
          c: `<button type="button" class="st-ib" data-st-dlg="news" aria-label="What’s new" title="Open">${IC.fwd}</button>`
        }) +
        row({
          t: "Open source licenses",
          c: `<button type="button" class="st-ib" data-st-dlg="licenses" aria-label="Open source licenses" title="Open">${IC.fwd}</button>`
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
    mcp,
    other,
    data,
    about
  };

  // ---------- 小窓の中の小窓 ----------
  function dlgHtml(same: boolean): string {
    const still = same ? " is-static" : "";
    if (dlg === "addApp") {
      const tiles = keysOf(APP_CATALOG)
        .map((src) => {
          const A = APP_CATALOG[src],
            mine = CONNECTIONS.filter((c) => c.source === src);
          const full = mine.length >= (A.alt ? 2 : 1) || (mine.length && !A.alt);
          const sub =
            busy === "add-" + src
              ? think("Waiting for your browser")
              : full
                ? "Connected"
                : mine.length
                  ? `${IC.plus}Add another account`
                  : esc(A.feeds[0][1]);
          return `<button type="button" class="st-tile" data-st-connect="${src}"${full || busy === "add-" + src ? " disabled" : ""}>${mark(src)}<span class="tx"><b>${esc(SOURCES[src].name)}</b><small>${sub}</small></span></button>`;
        })
        .join("");
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg" role="dialog" aria-label="Add an app"><div class="st-dlg-h"><b>Add an app</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div>
        <div class="st-dlg-b"><h4>Brings things into Inbox, and agents can use it</h4><div class="st-tiles">${tiles}</div>
        <h4>Something else?</h4><div class="st-tiles"><button type="button" class="st-tile" style="grid-column:1/-1" data-st-dlg="addMcp"><span class="st-mark">${IC.mcp}</span><span class="tx"><b>Custom MCP server</b><small>Agents only. A URL, or a command that runs on this Mac</small></span>${IC.fwd}</button></div></div></div></div>`;
    }
    const kf = keyFor,
      K = kf && APP_KEYS[kf.src];
    if (dlg === "appKey" && kf && K) {
      const name = SOURCES[kf.src].name,
        ok = K.fields.every((_, i) => kf.v[i]?.trim()),
        wait = busy === "add-" + kf.src;
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg is-key" role="dialog" aria-label="Connect ${name}"><div class="st-dlg-h">${mark(kf.src)}<b>Connect ${name}</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div><div class="st-form">
        ${K.fields.map(([n, ph, secret], i) => `<label>${n}<input class="st-inp${secret ? " st-mono" : ""}" type="${secret ? "password" : "text"}" data-st-key="${i}" placeholder="${ph}" value="${esc(kf.v[i] || "")}" autocomplete="off"${kf.bad ? ' aria-invalid="true"' : ""}></label>`).join("")}
        ${kf.bad ? `<div class="st-err">Couldn’t sign in to ${name}. Check the key and try again.</div>` : ""}
        <button type="button" class="st-link" data-st-keylink>${K.link}${IC.open}</button>
      </div><div class="st-dlg-f"><small>${K.note || ""}</small>${wait ? think("Checking") : `<button type="button" class="st-btn is-sm" data-st-keyback>${kf.only ? "Cancel" : "Back"}</button><button type="button" class="st-btn is-sm is-pri" data-st-keyok${ok ? "" : " disabled"}>Connect</button>`}</div></div></div>`;
    }
    if (dlg === "addMcp") {
      const ok = form.name.trim() && form.where.trim();
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg" role="dialog" aria-label="Add an MCP server"><div class="st-dlg-h"><b>${form.edit ? "Edit MCP server" : "Add an MCP server"}</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div><div class="st-form">
        <label>Name<input class="st-inp" data-st-f="name" placeholder="my-tools" value="${esc(form.name)}"></label>
        <label>How to reach it<div class="ak-seg" data-seg="how"><button type="button" class="${form.how === "url" ? "is-on" : ""}" data-st-how="url">URL</button><button type="button" class="${form.how === "cmd" ? "is-on" : ""}" data-st-how="cmd">Command on this Mac</button></div></label>
        <label>${form.how === "url" ? "URL" : "Command"}<input class="st-inp st-mono" data-st-f="where" placeholder="${form.how === "url" ? "https://mcp.example.com/mcp" : "npx -y @me/my-tools"}" value="${esc(form.where)}"></label>
        ${form.how === "url" ? `<label>Sign-in<div class="ak-seg" data-seg="auth"><button type="button" class="${form.auth === "auto" ? "is-on" : ""}" data-st-auth="auto">Automatic</button><button type="button" class="${form.auth === "key" ? "is-on" : ""}" data-st-auth="key">API key</button></div><small>${form.auth === "auto" ? "If the server asks, you sign in with your browser." : "Sent with every request. Kept in your Mac’s Keychain."}</small></label>` : ""}
      </div><div class="st-dlg-f"><small>Every agent gets it. Their own settings stay as they are.</small><button type="button" class="st-btn is-sm" data-st-dlgclose>Cancel</button><button type="button" class="st-btn is-sm is-pri" data-st-addmcp${ok ? "" : " disabled"}>${form.edit ? "Save" : "Add server"}</button></div></div></div>`;
    }
    if (dlg === "rule" && ruleForm) {
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg" role="dialog" aria-label="New rule"><div class="st-dlg-h"><b>${ruleForm.id ? "Edit rule" : "New rule"}</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div><div class="st-form"><textarea class="st-inp st-ta" data-st-rulein rows="2" placeholder="例：広告のメールは出さない" aria-label="Rule">${esc(ruleForm.text)}</textarea></div><div class="st-dlg-f"><span class="grow"></span><button type="button" class="st-btn" data-st-dlgclose>Cancel</button><button type="button" class="st-btn is-pri" data-st-addrule${ruleForm.text.trim() ? "" : " disabled"}>${ruleForm.id ? "Save" : "Add"}</button></div></div></div>`;
    }
    if (dlg === "connect") {
      const [name, , where, code] = OUTSIDE.howto[client];
      const lv = must(
        LEVELS.find((x) => x[0] === connLevel),
        "level"
      );
      return `<div class="st-dlg-scrim${still}" data-st-dlgout><div class="st-dlg" role="dialog" aria-label="Connect an app"><div class="st-dlg-h"><b>Connect an app</b><button type="button" class="st-ib" data-st-dlgclose aria-label="Close">${IC.x}</button></div><div class="st-form">
        <div class="st-fl"><div class="ak-seg" data-seg="client">${keysOf(OUTSIDE.howto)
          .map((k) => {
            const [n, l] = OUTSIDE.howto[k];
            return `<button type="button" class="${client === k ? "is-on" : ""}" data-st-client="${k}">${logo(l)}${n}</button>`;
          })
          .join("")}</div></div>
        <div class="st-fl"><span>What it can do</span><div class="ak-seg" data-seg="level">${LEVELS.map(([k, n]) => `<button type="button" class="${connLevel === k ? "is-on" : ""}" data-st-level="${k}">${n}</button>`).join("")}</div><small>${lv[3]}</small></div>
        <div class="st-fl"><span>${where}</span><div class="st-code"><span class="st-mono">${esc(code.replace("{key}", "oct_••••••••"))}</span>${copyBtn("howto-" + client)}</div></div>
      </div><div class="st-dlg-f"><span class="grow">${think(`Waiting for ${name}`)}</span></div></div></div>`;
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
      return `<div class="st-res">${L.length ? L.map(([p, t]) => `<button type="button" class="st-nv" data-st-page="${p}">${hit(tr(t), qq)}<small>${NAME[p]}</small></button>`).join("") : '<div class="none">No settings found</div>'}</div>`;
    }
    const warn = CONNECTIONS.some((c) => c.state === "expired");
    return `<nav class="st-toc" data-seg="st-toc" data-axis="y" aria-label="Settings sections">${TOC.map(([h, items], gi) => `${h ? `<div class="st-toc-h">${h}</div>` : gi ? '<div class="st-toc-gap"></div>' : ""}${items.map(([id, n, i]) => `<button type="button" class="st-nv${page === id ? " is-on" : ""}" data-st-page="${id}" title="${n}"${page === id ? ' aria-current="page"' : ""}>${i}${n}${id === "apps" && warn ? '<span class="dot" title="Needs attention"></span>' : ""}</button>`).join("")}`).join("")}</nav>`;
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

  function render(): void {
    if (!el) return;
    const { modal, scroll, doc } = el;
    const anim = menu !== shownMenu;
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
    const changed = (PAGE_KEYS[page] || []).some((k) => v[k] !== DEF[k]);
    if (el.q.value !== q) el.q.value = q;
    el.nav.innerHTML = navHtml();
    const sub = page === "automations" && newAuto ? (newAuto.id ? "Edit automation" : "New automation") : "";
    el.head.innerHTML = `<div class="st-crumb"><span class="c1">Settings</span><span class="sep">/</span>${sub ? `<button type="button" class="c1 is-link" data-st-autoback>${NAME[page]}</button><span class="sep">/</span><span>${sub}</span>` : `<span>${NAME[page]}</span>`}</div><span class="grow"></span>${changed ? `<button type="button" class="st-tb" data-st-restore title="Restore defaults">${IC.reset}Restore defaults</button>` : ""}<button type="button" class="st-ib" data-st-close aria-label="Close" title="Close">${IC.x}</button>`;
    scroll.classList.toggle("is-fill", FILL.has(page));
    doc.innerHTML = PAGES[page](anim);
    if (entering) {
      doc.classList.remove("is-entering");
      void doc.offsetWidth;
      doc.classList.add("is-entering");
    }
    if (toastHtml !== shownToast) {
      el.toasts.innerHTML = toastHtml;
      shownToast = toastHtml;
    }
    el.dlg.innerHTML = dlgHtml(dlg === shownDlg);
    shownDlg = dlg;
    playSegs(root, prev);
    playSwitches(root, prevSw);
    P().afterRender(root);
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
    } else if (!root.contains(document.activeElement)) modal.focus({ preventScroll: true });
    entering = false;
  }
  function goPage(p: SettingsPage): void {
    page = p;
    menu = null;
    entering = true;
    q = "";
    confirmDel = false;
    if (newAuto) closeAuto(true);
    mdDetail = false;
    if (navOpen) setNav(false);
    flash = null;
  }
  function toast(html: string): void {
    toastHtml = `<div class="st-toast">${html}<span class="line"></span></div>`;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastHtml = "";
      if (isOpen()) render();
    }, 4000);
  }
  // 少し待ってから終わる（デモ：つなぐ・確かめる・更新）
  function later(key: string, fn: () => void, ms = 1400): void {
    busy = key;
    render();
    setTimeout(() => {
      busy = null;
      fn();
      if (isOpen()) render();
    }, ms);
  }
  function setPref<K extends PrefKey>(k: K, val: Prefs[K]): void {
    v[k] = val;
    save();
    if (k === "theme") applyTheme(v.theme);
    onPrefs(k);
  }
  const resetPref = <K extends PrefKey>(k: K): void => setPref(k, DEF[k]);
  // 押した行の値で変える（知らない値なら、何もしない）
  function pickPref<K extends ChoiceKey>(k: K, val: string): void {
    const to = PREF_CHOICES[k].find((c) => c === val);
    if (to !== undefined) setPref(k, to);
  }
  function fixed(): void {
    onChange();
  }
  function dropNotice(id: string): void {
    const i = NOTICES.findIndex((n) => n.id === id);
    if (i >= 0) NOTICES.splice(i, 1);
  }

  function close(): void {
    if (!isOpen() || closing) return;
    closing = true;
    menu = null;
    root.classList.add("is-closing");
    setTimeout(() => {
      root.hidden = true;
      root.classList.remove("is-closing");
      root.innerHTML = "";
      shownMail.clear();
      closing = false;
      lastFocus?.focus({ preventScroll: true });
    }, 170);
  }
  // 決まりを足す・直す。どの組に入るかは、書いた文から決める
  function saveRule(): void {
    const text = ruleForm?.text.trim();
    if (!ruleForm || !text) return;
    const kind: Rule["kind"] = /出さない|隠す|要らない|非表示/.test(text)
      ? "hide"
      : /Urgent|High|Low|優先|上げ|下げ/.test(text)
        ? "priority"
        : "recommendation";
    const old = ruleForm.id === undefined ? undefined : ruleBy(ruleForm.id),
      id = old?.id || ++seq;
    if (old) Object.assign(old, { text, kind });
    else RULES.push({ id, kind, text, from: "You wrote this", on: true });
    ruleForm = null;
    dlg = null;
    flash = "rule" + id;
    render();
  }
  function openRule(r?: Rule): void {
    ruleForm = { id: r?.id, text: r?.text || "" };
    menu = null;
    dlg = "rule";
    render();
    const t = root.querySelector<HTMLTextAreaElement>("[data-st-rulein]");
    t?.focus();
    t?.setSelectionRange(t.value.length, t.value.length);
  }
  function copyIt(k: string): void {
    const kind = oneOf(keysOf(OUTSIDE.howto), k.replace(/^howto-/, ""));
    copyText(
      kind
        ? OUTSIDE.howto[kind][3].replace("{key}", OUTSIDE.key)
        : ENGINES.map((g) => (g.missing && "inst-" + g.id === k ? g.install : "")).join("")
    );
    copied = k;
    render();
    // デモ：貼りつけたことにして、少しあとにつながる
    if (kind) {
      const [name, l] = OUTSIDE.howto[client],
        level = connLevel;
      setTimeout(() => {
        if (dlg !== "connect") return;
        const id = `new${++seq}`;
        OUTSIDE.clients.unshift({ id, logo: l, name, level, on: true, last: "just now" });
        dlg = null;
        flash = "cl-" + id;
        toast(`<b>${esc(name)}</b><div class="tr">Connected</div>`);
        if (isOpen()) render();
      }, 2400);
    }
    setTimeout(() => {
      copied = null;
      if (isOpen()) render();
    }, 1500);
  }

  // アプリをつなぐ。鍵が要るもの（Gmail・X など）は、先に鍵の欄を出す
  function connect(src: AppKey): void {
    const A = APP_CATALOG[src],
      mine = CONNECTIONS.some((c) => c.source === src);
    return later("add-" + src, () => {
      const id = `con_${++seq}`,
        only = keyFor?.only;
      CONNECTIONS.push({
        id,
        source: src,
        account: String(mine ? A.alt : A.account),
        state: "connected",
        on: true,
        feed: A.feeds[0][0],
        scope: A.scope ? [...A.scope[1]] : undefined,
        agents: true,
        checked: "just now"
      });
      dlg = null;
      keyFor = null;
      page = "apps";
      appSel = id;
      flash = null;
      fixed();
      if (only) return close();
      toast(
        `<b>${esc(SOURCES[src].name)} connected</b><div class="tr">${mine ? "Another account added" : "Things start coming into Inbox"}</div>`
      );
    });
  }
  // デモ：4文字より短い鍵は、つなげなかったことにする
  function tryKey(): void {
    const kf = keyFor;
    if (!kf) return;
    if ((kf.v.at(-1) ?? "").trim().length >= 4) return connect(kf.src);
    return later(
      "add-" + kf.src,
      () => {
        if (keyFor) keyFor.bad = true;
      },
      900
    );
  }

  // 選ぶ箱（dd）で選んだとき。id は箱の名前
  function pickValue(id: string, val: string): void {
    const time = oneOf(TIME_KEYS, id),
      choice = oneOf(keysOf(PREF_CHOICES), id);
    const mode = oneOf(
        MODES.map(([k]) => k),
        val
      ),
      a = newAuto;
    if (time) setPref(time, val);
    else if (choice) pickPref(choice, val);
    else if (id.startsWith("feed-")) {
      const c = connBy(id.slice(5)),
        feed = c && APP_CATALOG[c.source].feeds.find(([k]) => k === val);
      if (feed) c.feed = feed[0];
    } else if (id.startsWith("am")) {
      const auto = autoBy(Number(id.slice(2)));
      if (auto && mode) auto.mode = mode;
    } else if (a && id === "ed-freq")
      a.repeat.freq =
        oneOf(
          REPEAT.map(([k]) => k),
          val
        ) ?? a.repeat.freq;
    else if (a && id === "ed-date") a.repeat.date = val;
    else if (a && id === "ed-every") a.repeat.every = val;
    else if (a && id === "ed-time") a.repeat.time = val;
    else if (a && id === "ed-mode") a.mode = mode ?? a.mode;
    else if (id.startsWith("perm-")) {
      const p = oneOf(keysOf(PROVIDERS), id.slice(5)),
        perm = oneOf(
          PERMS.map((x) => x.id),
          val
        );
      if (p && perm) PERM_DEFAULT[p] = perm;
    } else if (id.startsWith("snd-")) {
      const [s, who = ""] = id.slice(4).split("|");
      const src = oneOf(keysOf(APP_CATALOG), s),
        level = oneOf(
          SEND_LEVELS.map(([k]) => k),
          val
        );
      if (src && level) setSendLevel(src, who, level, who === APP_CATALOG[src].own ? who : "Replies");
    } else if (id.startsWith("lv-")) {
      const c = OUTSIDE.clients.find((x) => x.id === id.slice(3)),
        level = oneOf(
          LEVELS.map(([k]) => k),
          val
        );
      if (c && level) c.level = level;
    }
  }

  // ---------- 操作 ----------
  root.addEventListener("click", (e) => {
    const t = targetOf(e);
    if (closing || !t || !el) return;
    const at = (s: string): HTMLElement | null => t.closest<HTMLElement>(s);
    // 小窓の中の小窓
    if (dlg) {
      if (at("[data-st-dlgclose]") || t.matches("[data-st-dlgout]")) {
        if (menu && t.matches("[data-st-dlgout]")) {
          menu = null;
          return render();
        }
        ruleForm = null;
        dlg = null;
        return render();
      }
      const go = at("[data-st-dlg]");
      if (go) {
        dlg = oneOf(DIALOGS, go.dataset.stDlg) ?? null;
        form = freshForm();
        return render();
      }
      const hw = at("[data-st-how]");
      if (hw) {
        form.how = hw.dataset.stHow === "cmd" ? "cmd" : "url";
        return render();
      }
      const au = at("[data-st-auth]");
      if (au) {
        form.auth = au.dataset.stAuth === "key" ? "key" : "auto";
        return render();
      }
      // アプリをつなぐ（Other apps）
      const cl = at("[data-st-client]");
      if (cl) {
        client = oneOf(keysOf(OUTSIDE.howto), cl.dataset.stClient) ?? client;
        return render();
      }
      const lvb = at("[data-st-level]");
      if (lvb) {
        connLevel =
          oneOf(
            LEVELS.map(([k]) => k),
            lvb.dataset.stLevel
          ) ?? connLevel;
        return render();
      }
      const cpy = at("[data-st-copy]");
      if (cpy) return copyIt(cpy.dataset.stCopy ?? "");
      const cn = at("[data-st-connect]:not([disabled])"),
        src = oneOf(keysOf(APP_CATALOG), cn?.dataset.stConnect);
      if (src) {
        if (APP_KEYS[src]) {
          keyFor = { src, v: [] };
          dlg = "appKey";
          render();
          return root.querySelector<HTMLElement>("[data-st-key]")?.focus();
        }
        return connect(src);
      }
      if (at("[data-st-keyback]")) {
        if (keyFor?.only) {
          dlg = null;
          return close();
        }
        dlg = "addApp";
        return render();
      }
      if (at("[data-st-keyok]")) return tryKey();
      if (at("[data-st-addmcp]")) {
        const m: McpServer = {
          id: form.name.trim(),
          where: form.how === "url" ? form.where.trim() : "Runs on this Mac",
          local: form.how === "cmd",
          state: form.how === "cmd" ? "local" : form.auth === "key" ? "signed" : "need",
          on: true
        };
        if (form.edit) {
          const i = MCP_SERVERS.findIndex((x) => x.id === form.edit);
          if (i >= 0) MCP_SERVERS[i] = m;
        } else MCP_SERVERS.push(m);
        dlg = null;
        page = "mcp";
        flash = "mcp-" + m.id;
        toast(
          `<b>${esc(m.id)} ${form.edit ? "saved" : "added"}</b><div class="tr">${m.state === "need" ? "Sign in to finish" : "Every agent can use it"}</div>`
        );
        return render();
      }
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
    if (P().click(t, menu === "model")) return render();
    // 作る画面の書く欄：＋（画像）・マイク
    if (newAuto) {
      if (at("[data-ak-attach]")) {
        menu = menu === "autotray" ? null : "autotray";
        return render();
      }
      if (at("[data-st-autoimg]")) {
        menu = null;
        render();
        return root.querySelector<HTMLElement>("[data-ak-file]")?.click();
      }
      const ur = at("[data-st-unref]");
      if (ur) {
        newAuto.refs.splice(Number(ur.dataset.stUnref), 1);
        return render();
      }
      if (at("[data-ak-mic]")) {
        if (newAuto.rec) newAuto.text = `${newAuto.text.trimEnd()} ${HEARD.hero}`.trim();
        newAuto.rec = !newAuto.rec;
        return render();
      }
    }
    const pg = oneOf(keysOf(PAGES), at("[data-st-page]")?.dataset.stPage);
    if (pg) {
      goPage(pg);
      return render();
    }
    if (at("[data-st-q]")) return;
    const rs = at("[data-st-reset]")?.dataset.stReset;
    if (isPrefKey(rs)) {
      resetPref(rs);
      return render();
    }
    if (at("[data-st-restore]")) {
      (PAGE_KEYS[page] || []).forEach((k) => resetPref(k));
      return render();
    }

    // ⋯ のメニューの中身
    const ac = at("[data-st-act]");
    if (ac) {
      const m = menu ?? "",
        act = ac.dataset.stAct;
      menu = null;
      if (m.startsWith("ax")) {
        const a = autoBy(Number(m.slice(2)));
        if (!a) return render();
        if (act === "edit") return openAuto(a.id);
        if (act === "run")
          return later(
            "auto" + a.id,
            () => {
              a.status = "Last ran just now";
              toast(`<b>Ran it</b><div class="tr">${esc(a.text.slice(0, 18))}…</div>`);
            },
            1500
          );
        if (act === "del") AUTOMATIONS.splice(AUTOMATIONS.indexOf(a), 1);
        if (act === "open" && a.thread) {
          close();
          return onOpenThread(a.thread);
        }
      }
      if (m.startsWith("ox-"))
        OUTSIDE.clients.splice(
          OUTSIDE.clients.findIndex((c) => c.id === m.slice(3)),
          1
        );
      if (m.startsWith("mm-")) {
        const s = mcpBy(m.slice(3));
        if (!s) return render();
        if (act === "toggle") s.on = !s.on;
        if (act === "remove") MCP_SERVERS.splice(MCP_SERVERS.indexOf(s), 1);
        if (act === "edit") {
          form = {
            name: s.id,
            how: s.local ? "cmd" : "url",
            where: s.local ? "" : s.where,
            auth: "auto",
            edit: s.id
          };
          dlg = "addMcp";
        }
      }
      if (m.startsWith("rm-")) {
        const id = Number(m.slice(3));
        if (act === "edit") return openRule(ruleBy(id));
        if (act === "delete") {
          RULES.splice(
            RULES.findIndex((r) => r.id === id),
            1
          );
          toast("<b>Rule deleted</b>");
        }
      }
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
      const [id = "", val = ""] = (mu.dataset.stMulti ?? "").split("|");
      const c = connBy(id.slice(6)),
        all = c && APP_CATALOG[c.source].scope?.[1];
      if (!c || !all) return;
      const sel = c.scope || [...all];
      c.scope = sel.includes(val)
        ? sel.filter((x) => x !== val)
        : all.filter((x) => sel.includes(x) || x === val);
      return render();
    }
    const s = at("[data-st-sw]");
    if (s) {
      const k = s.dataset.stSw ?? "";
      if (k.startsWith("eng-")) {
        const g = engineBy(k.slice(4));
        if (g) g.on = !g.on;
      } else if (k.startsWith("model|")) {
        const [, id, n = ""] = k.split("|");
        const g = engineBy(id);
        if (g) g.hidden = g.hidden.includes(n) ? g.hidden.filter((x) => x !== n) : [...g.hidden, n];
      } else if (k.startsWith("on-")) {
        const c = connBy(k.slice(3));
        if (c) c.on = !c.on;
      } else if (k.startsWith("ag-")) {
        const c = connBy(k.slice(3));
        if (c) c.agents = !c.agents;
      } else if (/^auto\d+$/.test(k)) {
        const a = autoBy(Number(k.slice(4)));
        if (a) a.on = !a.on;
      } else if (k.startsWith("rule")) {
        const r = ruleBy(Number(k.slice(4)));
        if (r) r.on = !r.on;
      } else if (k === "outside") outside = !outside;
      else if (k.startsWith("cl-")) {
        const c = OUTSIDE.clients.find((x) => x.id === k.slice(3));
        if (c) c.on = !c.on;
      } else {
        const key = oneOf(SWITCH_KEYS, k);
        if (key) setPref(key, !v[key]);
      }
      return render();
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
      return render();
    }
    const pv = at("[data-st-prov]");
    if (pv && !at(".st-sw")) {
      provSel =
        oneOf(
          ENGINES.map((g) => g.id),
          pv.dataset.stProv
        ) ?? provSel;
      mdDetail = true;
      return render();
    }
    const ap = at("[data-st-app]");
    if (ap && !at(".st-sw")) {
      appSel = ap.dataset.stApp;
      mdDetail = true;
      return render();
    }
    const up = at("[data-st-update]");
    if (up) {
      const g = engineBy(up.dataset.stUpdate);
      return (
        g &&
        later(
          g.id,
          () => {
            g.ver = g.latest;
          },
          1600
        )
      );
    }
    if (at("[data-st-updall]"))
      return later(
        "checkall",
        () => {
          installed().forEach((g) => {
            g.ver = g.latest;
          });
          checked = "just now";
        },
        1600
      );
    if (at("[data-st-checkall]"))
      return later(
        "checkall",
        () => {
          checked = "just now";
        },
        1200
      );
    const rv = at("[data-st-reveal]");
    if (rv) {
      const k = rv.dataset.stReveal ?? "";
      if (!shownMail.delete(k)) shownMail.add(k);
      return render();
    }
    const eo = at("[data-st-engout]");
    if (eo) {
      const g = engineBy(eo.dataset.stEngout);
      if (!g) return;
      g.out = true;
      toast(`<b>Signed out of ${PROVIDERS[g.p].name}</b><div class="tr">${esc(g.plan)}</div>`);
      return render();
    }
    const ei = at("[data-st-engin]");
    if (ei) {
      const g = engineBy(ei.dataset.stEngin);
      return (
        g &&
        later("in-" + g.id, () => {
          g.out = false;
          toast(`<b>Signed in to ${PROVIDERS[g.p].name}</b><div class="tr">${esc(g.plan)}</div>`);
        })
      );
    }
    const rc = at("[data-st-recheck]");
    if (rc)
      return later(
        rc.dataset.stRecheck ?? "",
        () => toast('<b>Not found yet</b><div class="tr">Run the command, then check again</div>'),
        1200
      );
    if (at("[data-st-addprov]")) {
      provSel = "opencode";
      return render();
    }
    const rcn = at("[data-st-reconnect]");
    if (rcn) {
      const c = connBy(rcn.dataset.stReconnect);
      return (
        c &&
        later(c.id, () => {
          c.state = "connected";
          c.checked = "just now";
          dropNotice(c.id);
          toast(
            `<b>${esc(SOURCES[c.source].name)} reconnected</b><div class="tr">Things come into Inbox again</div>`
          );
          fixed();
        })
      );
    }
    const ck = at("[data-st-check]");
    if (ck) {
      const c = connBy(ck.dataset.stCheck);
      return (
        c &&
        later(
          "chk-" + c.id,
          () => {
            c.checked = "just now";
          },
          1100
        )
      );
    }
    const an = at("[data-st-another]");
    if (an) {
      dlg = "addApp";
      return render();
    }
    const off = at("[data-st-off]");
    if (off) {
      const c = connBy(off.dataset.stOff);
      if (!c) return;
      CONNECTIONS.splice(CONNECTIONS.indexOf(c), 1);
      dropNotice(c.id);
      toast(
        `<b>${esc(SOURCES[c.source].name)} disconnected</b><div class="tr">Nothing comes in from it now</div>`
      );
      render();
      return fixed();
    }
    const dl = at("[data-st-dlg]");
    if (dl) {
      dlg = oneOf(DIALOGS, dl.dataset.stDlg) ?? null;
      form = freshForm();
      render();
      root.querySelector<HTMLElement>("[data-st-f]")?.focus();
      return;
    }
    const sg = at("[data-st-signin]");
    if (sg) {
      const m = mcpBy(sg.dataset.stSignin);
      return (
        m &&
        later(m.id, () => {
          m.state = "signed";
        })
      );
    }
    const im = at("[data-st-import]");
    if (im) {
      const f = FOUND_MCP.find((x) => x.id === im.dataset.stImport);
      if (!f) return;
      f.added = true;
      MCP_SERVERS.push({
        id: f.id,
        where: f.where,
        local: f.local,
        state: f.local ? "local" : "signed",
        on: true
      });
      flash = "mcp-" + f.id;
      return render();
    }
    const cp = at("[data-st-copy]");
    if (cp) return copyIt(cp.dataset.stCopy ?? "");
    const ua = at("[data-st-unarch]");
    const back = PROJECTS[ua?.dataset.stUnarch ?? ""];
    if (back) {
      back.archived = false;
      render();
      return fixed();
    }
    const ep = at("[data-st-editproj]");
    if (ep) return onEditProject(ep.dataset.stEditproj ?? null, ep);
    const np = at("[data-st-newproj]");
    if (np) return onEditProject(null, np);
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
      ex.used = true;
      const id = ++seq;
      AUTOMATIONS.unshift({
        id,
        text: ex.text,
        kind: ex.kind,
        repeat: ex.repeat,
        when: ex.when,
        status: ex.status,
        mode: v.defMode,
        on: true
      });
      flash = "auto" + id;
      el.scroll.scrollTop = 0;
      toast(`<b>Automation added</b><div class="tr">${esc(ex.when)}</div>`);
      return render();
    }
    if (at("[data-st-newrule]")) return openRule();
    if (at("[data-st-addrule]")) return saveRule();
    if (at("[data-st-export]")) {
      toast('<b>Exported</b><div class="tr">octree-export.json</div>');
      return render();
    }
    if (at("[data-st-del]")) {
      confirmDel = true;
      return render();
    }
    // すべて消す：はじめの状態で開き直す（はじめて開いたときの画面から）
    if (at("[data-st-delyes]")) {
      try {
        Object.keys(localStorage)
          .filter((k) => k.startsWith("octree."))
          .forEach((k) => localStorage.removeItem(k));
      } catch {
        /* 消せなくても開き直す */
      }
      return location.reload();
    }
    if (at("[data-st-delno]")) {
      confirmDel = false;
      return render();
    }
    if (at("[data-st-checkupd]")) {
      updateState = "busy";
      render();
      setTimeout(() => {
        updateState = "done";
        if (isOpen()) render();
      }, 1400);
    }
  });

  root.addEventListener("input", (e) => {
    const t = fieldAt(e, "input, textarea");
    if (!t) return;
    if (t.matches("[data-st-q]")) {
      if (e instanceof InputEvent && e.isComposing) return;
      q = t.value;
      return render();
    }
    if (t.dataset.stF) {
      if (t.dataset.stF === "name") form.name = t.value;
      else form.where = t.value;
      const b = root.querySelector<HTMLButtonElement>("[data-st-addmcp]");
      if (b) b.disabled = !(form.name.trim() && form.where.trim());
      return;
    }
    if (t.matches("[data-st-key]")) {
      const kf = keyFor;
      if (!kf) return;
      kf.v[Number(t.dataset.stKey)] = t.value;
      kf.bad = false;
      root.querySelector(".st-err")?.remove();
      t.removeAttribute("aria-invalid");
      const b = root.querySelector<HTMLButtonElement>("[data-st-keyok]");
      if (b) b.disabled = !APP_KEYS[kf.src]?.fields.every((_, i) => kf.v[i]?.trim());
      return;
    }
    if (t.matches("[data-st-rulein]")) {
      if (!ruleForm) return;
      ruleForm.text = t.value;
      fitInput(t, 160);
      const b = root.querySelector<HTMLButtonElement>("[data-st-addrule]");
      if (b) b.disabled = !t.value.trim();
      return;
    }
    if (t.matches("[data-st-autoin]")) {
      if (!newAuto) return;
      newAuto.text = t.value;
      fitInput(t, 300);
      const b = root.querySelector<HTMLButtonElement>("[data-st-autosave]");
      if (b) b.disabled = !newAuto.text.trim() && !newAuto.refs.length;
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
    if (newAuto && t) {
      newAuto.refs.push(...imageRefs(t.files));
      render();
    }
  });
  root.addEventListener("paste", (e) => {
    if (!newAuto || !hits(e, "[data-st-autoin]")) return;
    const im = imageRefs(e.clipboardData?.files);
    if (im.length) {
      e.preventDefault();
      newAuto.refs.push(...im);
      render();
    }
  });
  bindMotionCleanup(root);

  // 開いているあいだは、キーを全部ここで受ける（後ろの Inbox や案件のキーは動かさない）
  document.addEventListener(
    "keydown",
    (e) => {
      if (!isOpen() || document.querySelector<HTMLElement>(".pe-layer > .pe")) return;
      e.stopPropagation();
      if (e.isComposing) return;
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
        if (dlg && menu) menu = null;
        else if (dlg) {
          ruleForm = null;
          dlg = null;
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
    },
    true
  );

  // page：開くページ。app：Apps で選んでおくつながる先（Inbox の知らせの帯から）
  const open: SettingsScreen["open"] = ({ page: p = page, app } = {}) => {
    if (closing) return;
    if (!isOpen()) lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (app) appSel = app;
    goPage(p);
    let frame = el;
    if (!isOpen() || !frame) {
      root.hidden = false;
      frame = mount();
    }
    render();
    frame.modal.focus({ preventScroll: true });
  };
  return {
    open,
    // はじめての画面から：そのアプリをつなぐ小窓だけを出す
    connectApp(src) {
      open({ page: "apps" });
      keyFor = { src, v: [], only: true };
      dlg = APP_KEYS[src] ? "appKey" : "addApp";
      render();
      if (APP_KEYS[src]) root.querySelector<HTMLElement>("[data-st-key]")?.focus();
      else connect(src);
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
    }
  };
}
