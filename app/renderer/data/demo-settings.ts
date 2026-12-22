// 設定のデモ（S04）。docs/02_design/01_external/13_demo_data.md の 2-4・2-5・9・10章

import type { AppLevel, Mode } from "@shared/codes";
import type { ModelSnapshot, ProviderKey } from "../shell/agent-ui";
import type { LogoKey } from "../shell/brand";
import type { Ref } from "../shell/composer";
import type { Repeat } from "../shell/repeat";
import type { AppKey, FeedKey, SourceKey } from "./demo";

export interface Delegated {
  src: SourceKey;
  who: string;
  kind: string;
  level: "grace" | "direct";
}
export interface KeyForm {
  fields: [name: string, placeholder: string, secret?: boolean][];
  link: string;
  note?: string;
}
export interface AppInfo {
  feeds: [[key: FeedKey, name: string], ...[key: FeedKey, name: string][]];
  scope?: [name: string, options: string[]];
  can: string;
  // 自分から出すもの（任せる範囲を、相手ごとでなくアプリごとに持つ）
  own?: string;
  alt?: string;
  account?: string;
}
export interface InstalledEngine {
  id: "cc" | "codex";
  p: ProviderKey;
  ver: string;
  latest: string;
  account: string;
  plan: string;
  on: boolean;
  hidden: string[];
  usage: [name: string, percent: number, resets: string][];
  // サインアウトしている
  out?: boolean;
  missing?: undefined;
}
export interface MissingEngine {
  id: "opencode";
  name: string;
  missing: true;
  install: string;
}
export type EngineEntry = InstalledEngine | MissingEngine;
export interface McpServer {
  id: string;
  where: string;
  state: "signed" | "need" | "local";
  on: boolean;
  local?: boolean | undefined;
}
export interface FoundMcp {
  id: string;
  where: string;
  local?: boolean;
  from: string;
  added?: boolean;
}
export type ClientKind = "cc" | "cursor" | "desktop";
export interface OutsideClient {
  id: string;
  logo: LogoKey;
  name: string;
  level: AppLevel;
  on: boolean;
  last: string;
}
interface AutomationBase {
  text: string;
  kind: "like" | "sched";
  when: string;
  repeat: Repeat;
  status: string;
}
export interface Automation extends AutomationBase {
  id: number;
  mode: Mode;
  on: boolean;
  refs?: Ref[];
  // 動かすモデルと許可。なければ、作る画面のはじめの値
  engine?: ModelSnapshot;
  // New thread の Automate で作ったときの、最初のスレッド
  thread?: string;
}
export interface AutomationExample extends AutomationBase {
  id: string;
  used?: boolean;
}
export interface Rule {
  id: number;
  kind: "hide" | "priority" | "recommendation";
  text: string;
  from: string;
  on: boolean;
  hits?: number;
  last?: string;
  fresh?: boolean;
  // 優先度を変えてできた決まりの、もと（相手|優先度）
  priKey?: string;
}

// つなげるアプリ。feeds は Inbox に持ってくるもの、scope は範囲の選び方、can はエージェントができること
// alt は2つ目のアカウントのデモ、account は新しくつないだときのアカウント
// 外へ送るもののうち、AIに任せたもの（shell/sending.ts）。はじめは空＝どれも聞く
// { src, who, kind, level: grace | direct }。who は相手、アプリごとのものは kind（Posts など）
export const DELEGATED: Delegated[] = [];

// 鍵を自分で入れるもの（ほかは、ブラウザか手元のログイン）。欄：[名前, 薄い文字, 伏せるか]
export const APP_KEYS: Partial<Record<AppKey, KeyForm>> = {
  gmail: {
    fields: [
      ["Email", "you@gmail.com"],
      ["App password", "xxxx xxxx xxxx xxxx", true]
    ],
    link: "Create an app password"
  },
  x: {
    fields: [
      ["API key", "", true],
      ["API secret", "", true]
    ],
    link: "Open the X developer portal",
    note: "The X API is paid."
  },
  discord: { fields: [["Bot token", "", true]], link: "Open the Discord developer portal" }
};

export const APP_CATALOG: Record<AppKey, AppInfo> = {
  gmail: {
    feeds: [
      ["reply", "Mail that needs a reply"],
      ["all", "All new mail"],
      ["off", "Nothing"]
    ],
    scope: ["Labels", ["Inbox", "予約", "請求書", "ニュースレター"]],
    can: "Search and read mail, write drafts",
    alt: "hinata.personal@gmail.com"
  },
  slack: {
    feeds: [
      ["mentions", "Mentions and DMs"],
      ["all", "Every message"],
      ["off", "Nothing"]
    ],
    scope: ["Channels", ["DMs", "#general", "#release", "#random"]],
    can: "Read channels, write replies",
    alt: "minato-cafe.slack.com"
  },
  x: {
    feeds: [
      ["mentions", "Mentions and DMs"],
      ["off", "Nothing"]
    ],
    can: "Read mentions, write posts",
    own: "Posts",
    alt: "@minato_cafe"
  },
  github: {
    feeds: [
      ["mine", "Reviews, mentions, failed CI"],
      ["all", "Everything"],
      ["off", "Nothing"]
    ],
    scope: ["Repositories", ["memo-app", "memo-web"]],
    can: "Read issues and code, comment, open PRs",
    own: "Merges",
    alt: "hinata-n"
  },
  gcal: {
    feeds: [
      ["invites", "Invites and changes"],
      ["off", "Nothing"]
    ],
    scope: ["Calendars", ["喫茶ミナト", "個人"]],
    can: "Read your schedule, suggest times",
    account: "minato.cafe@gmail.com"
  },
  notion: {
    feeds: [
      ["mentions", "Mentions and comments"],
      ["off", "Nothing"]
    ],
    can: "Search and read pages, write drafts",
    account: "喫茶ミナト"
  },
  linear: {
    feeds: [
      ["assigned", "Assigned issues and mentions"],
      ["off", "Nothing"]
    ],
    can: "Read and update issues",
    account: "memo-app"
  },
  discord: {
    feeds: [
      ["mentions", "Mentions and DMs"],
      ["off", "Nothing"]
    ],
    can: "Read channels, write replies",
    account: "minato#2024"
  }
};

// エンジン（設定の Agents › Providers）。p は agent-ui.ts の PROVIDERS のキー
export const ENGINES: EngineEntry[] = [
  // usage：[名前, 使った割合, 戻る時刻]
  {
    id: "cc",
    p: "claude",
    ver: "2.4.1",
    latest: "2.4.1",
    account: "minato.cafe@gmail.com",
    plan: "Claude Max",
    on: true,
    hidden: ["Haiku 5.5"],
    usage: [
      ["Every 5 hours", 62, "Resets at 16:00"],
      ["This week", 31, "Resets Monday"]
    ]
  },
  {
    id: "codex",
    p: "codex",
    ver: "0.9.2",
    latest: "0.9.4",
    account: "minato.cafe@gmail.com",
    plan: "ChatGPT Plus",
    on: true,
    hidden: [],
    usage: [
      ["Every 5 hours", 18, "Resets at 15:20"],
      ["This week", 84, "Resets Thursday"]
    ]
  },
  { id: "opencode", name: "OpenCode", missing: true, install: "npm i -g opencode-ai" }
];

// 自分の MCP サーバー（どのエンジンにも渡す）と、エンジンの設定から見つかったもの
export const MCP_SERVERS: McpServer[] = [
  { id: "figma", where: "https://mcp.figma.com/mcp", state: "signed", on: true },
  { id: "my-tools", where: "https://mcp.example.com/mcp", state: "need", on: true }
];
export const FOUND_MCP: FoundMcp[] = [
  { id: "playwright", where: "Runs on this Mac", local: true, from: "Claude Code" },
  { id: "sentry", where: "https://mcp.sentry.dev/mcp", from: "Claude Code, Codex" }
];

// ほかのアプリ（Other apps）。level：どこまでできるか（view | suggest | work）
export const OUTSIDE: {
  key: string;
  clients: OutsideClient[];
  howto: Record<ClientKind, [name: string, logo: LogoKey, where: string, code: string]>;
} = {
  key: "oct_7Kq2vXfR9mTzB4nL",
  clients: [
    { id: "cursor", logo: "cursor", name: "Cursor", level: "suggest", on: true, last: "2h ago" },
    { id: "term", logo: "cc", name: "Claude Code (Terminal)", level: "work", on: true, last: "yesterday" }
  ],
  // [名前, ロゴ, どこに貼るか, 貼るもの（{key} に鍵が入る）]
  howto: {
    cc: [
      "Claude Code",
      "cc",
      "Run this in Terminal",
      'claude mcp add --transport http octree http://127.0.0.1:7425/mcp --header "Authorization: Bearer {key}"'
    ],
    cursor: [
      "Cursor",
      "cursor",
      "Cursor Settings › MCP › Add, then paste",
      '{\n  "mcpServers": {\n    "octree": {\n      "url": "http://127.0.0.1:7425/mcp",\n      "headers": { "Authorization": "Bearer {key}" }\n    }\n  }\n}'
    ],
    desktop: [
      "Claude Desktop",
      "cc",
      "Settings › Developer › Edit Config, then paste",
      '{\n  "mcpServers": {\n    "octree": {\n      "command": "npx",\n      "args": ["mcp-remote", "http://127.0.0.1:7425/mcp", "--header", "Authorization: Bearer {key}"]\n    }\n  }\n}'
    ]
  }
};

// 自動の作業。kind: like（似たものが来たとき）| sched（決まった時刻）
export const AUTOMATIONS: Automation[] = [
  {
    id: 1,
    text: "テストが止まった原因を調べて、直す案を出す",
    kind: "like",
    when: "GitHub でテストが止まったとき",
    repeat: { freq: "like" },
    status: "Last ran 2d ago",
    mode: "ask_first",
    on: true
  },
  {
    id: 2,
    text: "予約のメールに、空き状況を入れた返事の下書きを作る",
    kind: "like",
    when: "Gmail に予約のメールが来たとき",
    repeat: { freq: "like" },
    status: "Last ran 5h ago",
    mode: "ask_first",
    on: true
  },
  {
    id: 3,
    text: "今週終わった作業を、短い報告にまとめる",
    kind: "sched",
    when: "Fridays at 17:00",
    repeat: { freq: "week", days: ["fri"], time: "17:00" },
    status: "Next Fri 17:00",
    mode: "act_and_notify",
    on: true
  }
];
export const AUTOMATION_EXAMPLES: AutomationExample[] = [
  {
    id: "t1",
    text: "依存パッケージを最新にして、テストが通ったらまとめる",
    kind: "sched",
    when: "Mondays at 9:00",
    repeat: { freq: "week", days: ["mon"], time: "9:00" },
    status: "Next Mon 9:00"
  },
  {
    id: "t2",
    text: "新しい Issue にラベルを付けて、短く要約する",
    kind: "like",
    when: "GitHub に新しい Issue が来たとき",
    repeat: { freq: "like" },
    status: "Never run"
  }
];

// 覚えた決まり。kind: hide | priority | recommendation
export const RULES: Rule[] = [
  {
    id: 1,
    kind: "hide",
    text: "GitHub の CI が通っただけの知らせは出さない",
    from: "非表示の理由「通ったなら見なくていい」",
    on: true,
    hits: 14,
    last: "2h ago"
  },
  {
    id: 2,
    kind: "hide",
    text: "お店のメールのうち、広告とニュースレターは出さない",
    from: "非表示の理由「広告は要らない」",
    on: true,
    hits: 6,
    last: "1d ago"
  },
  {
    id: 3,
    kind: "priority",
    text: "佐藤 美咲さんのメールは High にする",
    from: "3回 High に上げた",
    on: true,
    hits: 3,
    last: "25m ago"
  },
  {
    id: 4,
    kind: "recommendation",
    text: "部品を入れる確認には「Allow once」をすすめる",
    from: "5回中5回 Allow once",
    on: true,
    hits: 5,
    last: "3d ago"
  }
];

// 非表示にしたときに理由を書くと、それが決まりになる（Inbox の X と、案件の画面の X から）
let ruleSeq = 1000;
export function learnFromHide(title: string, reason: string): Rule | null {
  const text = reason.trim();
  if (!text) return null;
  const r: Rule = {
    id: ++ruleSeq,
    kind: "hide",
    text,
    from: `Your reason for hiding “${title}”`,
    on: true,
    hits: 0,
    fresh: true
  };
  RULES.unshift(r);
  return r;
}

// 優先度を手で変えたとき：同じ相手を同じ高さに2回変えたら、決まりにする（変えた数は戻すときに減らす）
const priSeen = new Map<string, number>();
export function learnFromPriority(who: string, name: string, undo = false): Rule | null {
  const k = who + "|" + name;
  const n = (priSeen.get(k) || 0) + (undo ? -1 : 1);
  priSeen.set(k, Math.max(0, n));
  if (undo) {
    const i = RULES.findIndex((r) => r.fresh && r.priKey === k);
    if (i >= 0 && n < 2) RULES.splice(i, 1);
    return null;
  }
  if (n !== 2) return null;
  const r: Rule = {
    id: ++ruleSeq,
    kind: "priority",
    text: `${who} のものは ${name} にする`,
    from: `2回 ${name} に変えた`,
    on: true,
    hits: 0,
    fresh: true,
    priKey: k
  };
  RULES.unshift(r);
  return r;
}

// About の What’s new（この版で変わったこと）と、使っているオープンソース
export const NEWS: { version: string; date: string; items: [title: string, text: string][] } = {
  version: "0.1.0",
  date: "December 2026",
  items: [
    ["Sort and view", "Sort To decide by priority or time, and group it by project or source."],
    ["Keyboard shortcuts", "Press ? anywhere to see them. E and X now work right in Inbox."],
    ["Projects", "Icons, a folder for agents to work in, and a right-click menu."],
    ["9 languages", "Japanese, English, Chinese, Korean, Spanish, Portuguese, French, and German."],
    ["Providers", "See how much of your plan is used, and choose what it asks you before doing."],
    ["Rules", "A reason you give when hiding something becomes a rule."]
  ]
};
export const LICENSES: { name: string; license: string; note: string; url: string }[] = [
  {
    name: "Vite",
    license: "MIT License",
    note: "Builds the app. Not included in it.",
    url: "https://github.com/vitejs/vite"
  },
  {
    name: "Logos",
    license: "CC0 1.0",
    note: "Logos of the apps and engines you connect.",
    url: "https://github.com/gilbarbara/logos"
  },
  {
    name: "Simple Icons",
    license: "CC0 1.0",
    note: "Logos of the apps and engines you connect.",
    url: "https://github.com/simple-icons/simple-icons"
  }
];
