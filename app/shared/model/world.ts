import { z } from "zod";
import * as C from "../codes";
import { ItemSummary, ModelChoice } from "./item";
import { Settings } from "./settings";

const Time = z.number().int();

export const Project = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  icon: z.string(),
  archived: z.boolean(),
  folders: z.array(z.object({ id: z.string(), path: z.string(), github_repo: z.string().nullable() }))
});
export type Project = z.infer<typeof Project>;

// GitHub から取り込めるもの
export const Repo = z.object({
  name: z.string(),
  url: z.string(),
  private: z.boolean(),
  updated_at: z.number().int()
});
export type Repo = z.infer<typeof Repo>;

export const Policy = z.object({
  id: z.string(),
  connector_id: z.string(),
  // 相手の名前。自分から出すもの（投稿、マージ）は null
  target: z.string().nullable(),
  kind: C.NextKind,
  level: C.SendLevel
});
export type Policy = z.infer<typeof Policy>;

export const Connector = z.object({
  id: z.string(),
  service: C.Service,
  account: z.string(),
  state: C.ConnectorState,
  enabled: z.boolean(),
  feed: C.Feed,
  // 選べる範囲（ラベル、チャンネルなど）。範囲のないサービスは空
  scopes: z.array(z.object({ name: z.string(), selected: z.boolean() })),
  agents_allowed: z.boolean(),
  // 完了にしたら、元のアプリでもアーカイブするか。できないサービスは null
  archive_done: z.boolean().nullable(),
  checked_at: Time.nullable()
});
export type Connector = z.infer<typeof Connector>;

export const Notice = z.object({ id: z.string(), connector_id: z.string(), service: C.Service });
export type Notice = z.infer<typeof Notice>;

export const EngineInfo = z.object({
  id: z.string(),
  engine: C.Engine,
  state: C.EngineState,
  enabled: z.boolean(),
  version: z.string().nullable(),
  latest_version: z.string().nullable(),
  account: z.string().nullable(),
  plan: z.string().nullable(),
  default_permission: C.Permission,
  models: z.array(
    z.object({
      name: z.string(),
      label: z.string(),
      hidden: z.boolean(),
      fast: z.boolean(),
      // なければ、エンジンの深さをどれでも選べる
      efforts: z.array(C.Effort).optional()
    })
  ),
  efforts: z.array(C.Effort),
  usage: z.array(
    z.object({
      window: z.string(),
      percent: z.number(),
      resets: z.string(),
      resets_at: z.number().nullish(),
      // なければ、どのモデルにも効く
      models: z.array(z.string()).optional()
    })
  ),
  install_command: z.string().nullable(),
  checked_at: Time.nullable()
});
export type EngineInfo = z.infer<typeof EngineInfo>;

export const McpServer = z.object({
  id: z.string(),
  name: z.string(),
  // 住所か、手元で動かすコマンド
  address: z.string(),
  local: z.boolean(),
  state: C.McpState,
  enabled: z.boolean()
});
export const FoundMcpServer = z.object({
  name: z.string(),
  address: z.string(),
  local: z.boolean(),
  found_in: z.array(C.Engine)
});
export type McpServer = z.infer<typeof McpServer>;
export type FoundMcpServer = z.infer<typeof FoundMcpServer>;

export const ClientApp = z.object({
  id: z.string(),
  kind: C.AppKind,
  name: z.string(),
  level: C.AppLevel,
  state: C.AppState,
  last_used_at: Time.nullable()
});
export type ClientApp = z.infer<typeof ClientApp>;

export const Rule = z.object({
  id: z.string(),
  kind: C.RuleKind,
  source: C.RuleSource,
  text: z.string(),
  // もとになった文（隠した理由、「3回 High に上げた」など）
  origin: z.string(),
  enabled: z.boolean(),
  hits: z.number().int(),
  last_hit_at: Time.nullable(),
  created_at: Time
});
export type Rule = z.infer<typeof Rule>;

// くり返し（コード定義書 10章）。毎週は days、毎月は date、数時間おきは every を使う
export const Repeat = z.object({
  kind: C.RepeatKind,
  days: z.array(C.Weekday),
  date: z.union([z.number().int().min(1).max(28), z.literal("last")]).nullable(),
  every: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(6), z.literal(12)]).nullable(),
  time: z
    .string()
    .regex(/^([01]?\d|2[0-3]):(00|30)$/)
    .nullable()
});
export type Repeat = z.infer<typeof Repeat>;

export const Automation = z.object({
  id: z.string(),
  text: z.string(),
  attachments: z.array(z.object({ kind: z.enum(["image", "file"]), name: z.string(), src: z.string() })),
  repeat: Repeat,
  // 似たものが来たときの条件を、人が読む文で（"GitHub でテストが止まったとき"）
  match_text: z.string().nullable(),
  mode: C.Mode,
  choice: ModelChoice,
  project_id: z.string().nullable(),
  enabled: z.boolean(),
  last_run_at: Time.nullable(),
  next_run_at: Time.nullable(),
  // はじめに動いたスレッド（「Open first thread」）
  first_item_id: z.string().nullable()
});
export type Automation = z.infer<typeof Automation>;

// 30秒待って送るもの（知らせ I23）
export const WaitingSend = z.object({
  outbound_id: z.string(),
  item_id: z.string(),
  to: z.string(),
  body: z.string(),
  send_at: Time,
  // undo に渡すもの。Z も O（開く）も、送らずに判断待ちへ戻す
  undo_id: z.string()
});
export type WaitingSend = z.infer<typeof WaitingSend>;

// 開いたときに画面が受け取る全部。案件の中身（ItemDetail）は、開いたときに取りに行く
export const Overview = z.object({
  live: z.boolean().default(false),
  now: Time,
  settings: Settings,
  items: z.array(ItemSummary),
  recent: z.array(z.string()),
  projects: z.array(Project),
  connectors: z.array(Connector),
  notices: z.array(Notice),
  policies: z.array(Policy),
  engines: z.array(EngineInfo),
  mcp_servers: z.array(McpServer),
  found_mcp_servers: z.array(FoundMcpServer),
  client_apps: z.array(ClientApp),
  rules: z.array(Rule),
  automations: z.array(Automation),
  waiting_sends: z.array(WaitingSend)
});
export type Overview = z.infer<typeof Overview>;
