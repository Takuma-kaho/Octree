// 画面に出す名前と見た目だけの表。値そのもの（案件、つながる先の状態など）は、裏から届いたもの（store.ts）を使う
import type { AppKind, AppLevel, DoingKind, Engine, Feed, Mode, Service, Source } from "@shared/codes";
import { ENGINE_NAMES } from "@shared/engines";
import {
  GITHUB_TOKEN_URL,
  LINEAR_KEY_URL,
  SLACK_APP_URL,
  type CONNECT_FIELDS,
  GOOGLE_CLIENT_URL,
  NOTION_TOKEN_URL,
  X_CONSOLE_URL
} from "@shared/model/connect";
import type { Repeat } from "@shared/model/world";
import type { LogoKey } from "../shell/brand";

// 並びは、Inbox の絞り込みに出す順
export const SOURCES: Record<Source, { name: string }> = {
  claude_code: { name: ENGINE_NAMES.claude_code },
  codex: { name: ENGINE_NAMES.codex },
  opencode: { name: ENGINE_NAMES.opencode },
  antigravity: { name: ENGINE_NAMES.antigravity },
  grok: { name: ENGINE_NAMES.grok },
  gmail: { name: "Gmail" },
  slack: { name: "Slack" },
  github: { name: "GitHub" },
  x: { name: "X" },
  google_calendar: { name: "Google Calendar" },
  notion: { name: "Notion" },
  linear: { name: "Linear" }
};

export interface AppInfo {
  // Inbox に持ってくるもの
  feeds: [[key: Feed, name: string], ...[key: Feed, name: string][]];
  // 範囲（ラベル、チャンネルなど）の呼び名
  scope?: string;
  // エージェントができること
  can: string;
  // 自分から出すもの（任せる範囲を、相手ごとでなくアプリごとに持つ）
  own?: { name: string; kind: "post" | "merge" };
  // 2つ目のアカウントもつなげる
  many?: boolean;
  // 接続が切れたときの知らせの文（W01）
  lost?: string;
}
export const APPS: Record<Service, AppInfo> = {
  gmail: {
    feeds: [
      ["reply", "Mail that needs a reply"],
      ["all", "All new mail"],
      ["off", "Nothing"]
    ],
    scope: "Labels",
    can: "Search and read mail, write drafts",
    many: true
  },
  slack: {
    feeds: [
      ["mentions", "Mentions and DMs"],
      ["all", "Every message"],
      ["off", "Nothing"]
    ],
    scope: "Channels",
    can: "Read channels, write replies",
    many: true
  },
  x: {
    feeds: [
      ["mentions", "Mentions"],
      ["off", "Nothing"]
    ],
    can: "Read mentions, write posts",
    own: { name: "Posts", kind: "post" },
    many: true
  },
  github: {
    feeds: [
      ["mine", "Reviews, mentions, failed CI"],
      ["all", "Everything"],
      ["off", "Nothing"]
    ],
    scope: "Repositories",
    can: "Read issues and code, comment, open PRs",
    own: { name: "Merges", kind: "merge" },
    many: true,
    lost: "New issues and reviews won’t come in until you reconnect."
  },
  google_calendar: {
    feeds: [
      ["invites", "Invites and changes"],
      ["off", "Nothing"]
    ],
    scope: "Calendars",
    can: "Read your schedule, suggest times"
  },
  notion: {
    feeds: [
      ["mentions", "Mentions"],
      ["off", "Nothing"]
    ],
    can: "Search and read pages, write drafts",
    many: true
  },
  linear: {
    feeds: [
      ["assigned", "Assigned issues and mentions"],
      ["off", "Nothing"]
    ],
    scope: "Teams",
    can: "Read issues, write comments",
    many: true
  }
};

// 鍵を自分で入れるもの。欄の数と名前は CONNECT_FIELDS と同じで、ここは見せ方だけ
export type KeyedApp = keyof typeof CONNECT_FIELDS;
export const KEY_FORMS: Record<
  KeyedApp,
  { labels: [name: string, placeholder: string][]; link: string; url: string; note?: string }
> = {
  gmail: {
    labels: [
      ["Email", "you@gmail.com"],
      ["App password", "xxxx xxxx xxxx xxxx"]
    ],
    link: "Create an app password",
    url: "https://myaccount.google.com/apppasswords"
  },
  x: {
    labels: [["Paste the Client ID", ""]],
    link: "Open X",
    url: X_CONSOLE_URL,
    note: "The X API is paid."
  },
  slack: { labels: [["Paste the User OAuth Token", "xoxp-"]], link: "Open Slack", url: SLACK_APP_URL },
  github: { labels: [["Token", "ghp_"]], link: "Create a token", url: GITHUB_TOKEN_URL },
  linear: { labels: [["API key", "lin_api_"]], link: "Create an API key", url: LINEAR_KEY_URL },
  notion: { labels: [["Token", "ntn_"]], link: "Create a token", url: NOTION_TOKEN_URL },
  google_calendar: {
    labels: [
      ["Client ID", ""],
      ["Client secret", ""]
    ],
    link: "Open Google",
    url: GOOGLE_CLIENT_URL
  }
};

// 外のアプリのつなぎ方。{url} に受け付け口の住所が入る。鍵は、許したときに裏がアプリへ直接渡す
export const APP_KINDS = [
  "claude_code",
  "codex",
  "opencode",
  "cursor",
  "claude_desktop"
] as const satisfies AppKind[];
export type HowtoKind = (typeof APP_KINDS)[number];
const TERMINAL = { sub: "Run once in Terminal", where: "Run this in Terminal" };
const PASTE = "Paste into its settings";
export const HOWTO = {
  claude_code: {
    name: "Claude Code",
    ...TERMINAL,
    code: "claude mcp add --transport http octree {url}\nclaude mcp login octree"
  },
  codex: {
    name: "Codex",
    ...TERMINAL,
    code: "codex mcp add octree --url {url}"
  },
  opencode: {
    name: "OpenCode",
    ...TERMINAL,
    code: "opencode mcp add octree --url {url}\nopencode mcp auth octree"
  },
  cursor: {
    name: "Cursor",
    sub: "Open with a button"
  },
  claude_desktop: {
    name: "Claude Desktop",
    sub: PASTE,
    where: "Settings › Developer › Edit Config, then paste",
    code: '{\n  "mcpServers": {\n    "octree": {\n      "command": "npx",\n      "args": ["mcp-remote", "{url}"]\n    }\n  }\n}'
  }
};
// 待ちはじめる前に見せておく住所。待ちはじめたあとは、裏が返した住所を使う
export const DEFAULT_ENDPOINT = "http://127.0.0.1:7425/mcp";
export const APP_LOGO = {
  claude_code: "claude_code",
  codex: "codex",
  opencode: "opencode",
  claude_desktop: "claude_code",
  cursor: "cursor",
  other: null
} satisfies Record<AppKind, LogoKey | null>;
export const LEVEL_KEYS = ["view", "suggest", "work"] as const satisfies AppLevel[];
export const MODE_KEYS = ["ask_first", "act_and_notify", "background"] as const satisfies Mode[];
export const ENGINE_KEYS = Object.keys(ENGINE_NAMES) as Engine[];

// 自動の作業の例。「Use」で、このまま作る
const at = (kind: Repeat["kind"], more: Partial<Repeat> = {}): Repeat => ({
  kind,
  days: [],
  date: null,
  every: null,
  time: null,
  ...more
});
export const AUTOMATION_EXAMPLES: { id: string; text: string; repeat: Repeat; match_text: string | null }[] =
  [
    {
      id: "t1",
      text: "依存パッケージを最新にして、テストが通ったらまとめる",
      repeat: at("weekly", { days: ["mon"], time: "9:00" }),
      match_text: null
    },
    {
      id: "t2",
      text: "新しい Issue にラベルを付けて、短く要約する",
      repeat: at("similar"),
      match_text: "GitHub に新しい Issue が来たとき"
    }
  ];

// 新しいスレッドの箱の下に出す例。見本のプロジェクトの分だけ（自分で作ったものには、まだ例がない）
export const SUGGESTIONS: Record<string, string[]> = {
  prj_01: ["メモの検索を速くして", "書きかけのメモを自動で保存して", "メモにタグを付けられるようにして"],
  prj_02: [
    "トップの写真を冬のメニューに替えて",
    "年末年始の営業日をお知らせに書いて",
    "予約フォームの入力を減らして"
  ],
  prj_03: [
    "今週の更新をXの投稿にまとめて",
    "来月のニュースレターの案を3つ出して",
    "反応がよかった投稿を調べて"
  ]
};
// 考え中に入れ替わる一言
export const THINK_STATES: string[] = [
  "Reading your request",
  "Looking through files",
  "Making changes",
  "Checking it works"
];
// いま何をしているか。うしろに対象が付く（note は、エンジンが書いた文をそのまま出す）
export const DOING: Record<Exclude<DoingKind, "note">, string> = {
  reading: "Reading",
  changing: "Changing",
  running: "Running",
  searching: "Searching for",
  drawing: "Drawing"
};
// About の What’s new（この版で変わったこと）と、使っているオープンソース
// OpenCode は、サインインをターミナルの中でする
export const OPENCODE_LOGIN = "opencode auth login";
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
  ...["claude-agent-acp", "codex-acp", "sdk"].map((name) => ({
    name: `@agentclientprotocol/${name}`,
    license: "Apache-2.0",
    note: "Connects to local AI engines.",
    url: `https://www.npmjs.com/package/@agentclientprotocol/${name}`
  })),
  {
    name: "@modelcontextprotocol/sdk",
    license: "MIT License",
    note: "Connects agents to Octree tools.",
    url: "https://github.com/modelcontextprotocol/typescript-sdk"
  },
  {
    name: "electron-updater",
    license: "MIT License",
    note: "Downloads new versions of Octree.",
    url: "https://www.npmjs.com/package/electron-updater"
  },
  {
    name: "imapflow",
    license: "MIT License",
    note: "Reads Gmail messages.",
    url: "https://www.npmjs.com/package/imapflow"
  },
  {
    name: "mailparser",
    license: "MIT License",
    note: "Parses email messages.",
    url: "https://www.npmjs.com/package/mailparser"
  },
  {
    name: "nodemailer",
    license: "MIT-0",
    note: "Sends Gmail messages.",
    url: "https://www.npmjs.com/package/nodemailer"
  },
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
