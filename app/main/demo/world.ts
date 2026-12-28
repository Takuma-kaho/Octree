// デモデータ仕様書。日時は初回起動から何分前かで持つ。
export const projects = [
  {
    id: "prj_01",
    name: "メモアプリ",
    color: "#4F7BE0",
    icon: "folder",
    state: "active",
    sort: 0,
    folders: ["~/Developer/memo-app", "~/Developer/memo-api"]
  },
  {
    id: "prj_02",
    name: "喫茶ミナト",
    color: "#B7793B",
    icon: "folder",
    state: "active",
    sort: 1,
    folders: ["~/Developer/kissa-minato"]
  },
  { id: "prj_03", name: "発信", color: "#8A7FD1", icon: "folder", state: "active", sort: 2, folders: [] },
  {
    id: "prj_04",
    name: "古いブログ",
    color: "#7A8691",
    icon: "folder",
    state: "archived",
    sort: 3,
    folders: ["~/Developer/old-blog"]
  }
];
export const connectors = [
  {
    id: "con_01",
    service: "gmail",
    account_label: "minato.cafe@gmail.com",
    archive_since: 0,
    state: "connected",
    enabled: true,
    feed: "reply",
    agents_allowed: true,
    minutes: 2,
    scopes: ["Inbox", "予約", "請求書", "ニュースレター"],
    selected: ["Inbox", "予約", "請求書"]
  },
  {
    id: "con_02",
    service: "slack",
    account_label: "memo-app.slack.com",
    state: "connected",
    enabled: true,
    feed: "mentions",
    agents_allowed: true,
    minutes: 0,
    scopes: ["DMs", "#general", "#release", "#random"],
    selected: ["DMs", "#general", "#release"]
  },
  {
    id: "con_03",
    service: "x",
    account_label: "@memo_app_jp",
    state: "connected",
    enabled: true,
    feed: "mentions",
    agents_allowed: false,
    minutes: 5,
    scopes: [],
    selected: []
  },
  {
    id: "con_04",
    service: "github",
    account_label: "memo-app",
    state: "expired",
    enabled: true,
    feed: "mine",
    agents_allowed: true,
    minutes: 2880,
    scopes: ["memo-app", "memo-web"],
    selected: ["memo-app", "memo-web"]
  }
];
export const agents = [
  {
    id: "agt_01",
    engine: "claude_code",
    state: "available",
    version: "2.4.1",
    latest_version: "2.4.1",
    account: "minato.cafe@gmail.com",
    plan_label: "Claude Max",
    enabled: true,
    hidden_models: ["Haiku 5.5"],
    models: [
      { name: "Opus 5.5", label: "Claude Opus 5.5" },
      { name: "Sonnet 5.5", label: "Claude Sonnet 5.5" },
      { name: "Haiku 5.5", label: "Claude Haiku 5.5" }
    ],
    efforts: ["low", "medium", "high", "max"],
    usage: [
      { window: "Every 5 hours", percent: 62, resets: "Resets at 16:00" },
      { window: "This week", percent: 31, resets: "Resets Monday" }
    ],
    install_command: null
  },
  {
    id: "agt_02",
    engine: "codex",
    state: "update_available",
    version: "0.9.2",
    latest_version: "0.9.4",
    account: "minato.cafe@gmail.com",
    plan_label: "ChatGPT Plus",
    enabled: true,
    hidden_models: [],
    models: [
      { name: "GPT-5.5", label: "GPT-5.5" },
      { name: "GPT-5-Codex", label: "GPT-5-Codex" },
      { name: "GPT-5-Codex mini", label: "GPT-5-Codex mini", fast: false }
    ],
    efforts: ["low", "medium", "high", "xhigh"],
    usage: [
      { window: "Every 5 hours", percent: 18, resets: "Resets at 15:20" },
      { window: "This week", percent: 84, resets: "Resets Thursday" }
    ],
    install_command: null
  },
  {
    id: "agt_03",
    engine: "opencode",
    state: "not_installed",
    version: null,
    latest_version: null,
    account: null,
    plan_label: null,
    enabled: false,
    hidden_models: [],
    models: [],
    efforts: [],
    usage: [],
    install_command: "npm i -g opencode-ai"
  },
  {
    id: "agt_04",
    engine: "antigravity",
    state: "not_installed",
    version: null,
    latest_version: null,
    account: null,
    plan_label: null,
    enabled: false,
    hidden_models: [],
    models: [],
    efforts: [],
    usage: [],
    install_command: "curl -fsSL https://antigravity.google/cli/install.sh | bash"
  },
  {
    id: "agt_05",
    engine: "grok",
    state: "not_installed",
    version: null,
    latest_version: null,
    account: null,
    plan_label: null,
    enabled: false,
    hidden_models: [],
    models: [],
    efforts: [],
    usage: [],
    install_command: "curl -fsSL https://x.ai/cli/unified/install.sh | bash"
  }
];
export const servers = [
  {
    id: "mcp_01",
    name: "figma",
    url: "https://mcp.figma.com/mcp",
    local: false,
    enabled: true,
    state: "signed_in",
    found_in: null
  },
  {
    id: "mcp_02",
    name: "my-tools",
    url: "https://mcp.example.com/mcp",
    local: false,
    enabled: true,
    state: "needs_sign_in",
    found_in: null
  },
  {
    id: "mcp_03",
    name: "playwright",
    url: "Runs on this Mac",
    local: true,
    enabled: false,
    state: "local",
    found_in: ["claude_code"]
  },
  {
    id: "mcp_04",
    name: "sentry",
    url: "https://mcp.sentry.dev/mcp",
    local: false,
    enabled: false,
    state: "signed_in",
    found_in: ["claude_code", "codex"]
  }
];
export const clients = [
  { id: "cli_01", kind: "cursor", name: "Cursor", level: "suggest", enabled: true, minutes: 120 },
  {
    id: "cli_02",
    kind: "claude_code",
    name: "Claude Code (Terminal)",
    level: "work",
    enabled: true,
    minutes: 1440
  }
];
export const rules = [
  {
    id: "lrn_01",
    kind: "hide",
    source: "hide_reason",
    text: "GitHub の CI が通っただけの知らせは出さない",
    origin: "非表示の理由「通ったなら見なくていい」",
    state: "active",
    hits: 14,
    minutes: 120,
    condition: { service: "github", event: "ci_success" },
    effect: { hide: true }
  },
  {
    id: "lrn_02",
    kind: "hide",
    source: "hide_reason",
    text: "お店のメールのうち、広告とニュースレターは出さない",
    origin: "非表示の理由「広告は要らない」",
    state: "active",
    hits: 6,
    minutes: 1440,
    condition: { connector_id: "con_01", category: ["ad", "newsletter"] },
    effect: { hide: true }
  },
  {
    id: "lrn_03",
    kind: "priority",
    source: "priority_change",
    text: "佐藤 美咲さんは「高」で届く",
    origin: "3回「高」に変えた",
    state: "active",
    hits: 3,
    minutes: 25,
    condition: { sender: "佐藤 美咲", connector_id: "con_01" },
    effect: { priority: "high" }
  },
  {
    id: "lrn_04",
    kind: "recommendation",
    source: "decision_history",
    text: "部品を入れる確認には「今回だけ許可」をすすめる",
    origin: "5回中5回「今回だけ許可」",
    state: "active",
    hits: 5,
    minutes: 4320,
    condition: { kind: "command", command: "npm install" },
    effect: { answer: "allow_once" }
  }
];
export const automations = [
  {
    id: "aut_01",
    text: "テストが止まった原因を調べて、直す案を出す",
    trigger: "similar",
    repeat: "similar",
    days: [],
    time: null,
    match: { text: "GitHub でテストが止まったとき" },
    mode: "ask_first",
    enabled: true,
    minutes: 2880
  },
  {
    id: "aut_02",
    text: "予約のメールに、空き状況を入れた返事の下書きを作る",
    trigger: "similar",
    repeat: "similar",
    days: [],
    time: null,
    match: { text: "Gmail に予約のメールが来たとき" },
    mode: "ask_first",
    enabled: true,
    minutes: 300
  },
  {
    id: "aut_03",
    text: "今週終わった作業を、短い報告にまとめる",
    trigger: "schedule",
    repeat: "weekly",
    days: ["fri"],
    time: "17:00",
    match: null,
    mode: "act_and_notify",
    enabled: true,
    minutes: null
  }
];
