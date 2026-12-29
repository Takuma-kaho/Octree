import { z } from "zod";
import * as C from "../codes";
import { Settings } from "../model/settings";
import {
  ClientApp,
  Connector,
  EngineInfo,
  FoundMcpServer,
  McpServer,
  Policy,
  Project,
  Repo,
  Rule
} from "../model/world";
import { defineOp, HUMAN } from "./define";

const Empty = z.object({});
const ConnectorId = z.object({ connector_id: z.string() });
const EngineId = z.object({ engine_id: z.string() });
const McpId = z.object({ mcp_id: z.string() });
const AppId = z.object({ app_id: z.string() });
const RuleId = z.object({ rule_id: z.string() });
const ProjectId = z.object({ project_id: z.string() });

const ProjectFields = z.object({
  name: z.string().min(1),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  icon: z.string(),
  folders: z.array(z.string())
});

const ConnectorOut = z.object({ connector: Connector });
const EngineOut = z.object({ engine: EngineInfo });
const McpOut = z.object({ server: McpServer });
const AppOut = z.object({ app: ClientApp });
const ProjectOut = z.object({ project: Project });

export const worldOps = {
  // ---------- 設定 ----------
  open_notification_settings: defineOp({
    about: "Open macOS notification settings for Octree.",
    input: Empty,
    output: Empty,
    callers: HUMAN,
    effect: "read",
    errors: []
  }),
  set_setting: defineOp({
    about: "Change settings.",
    input: z.object({ changes: Settings.partial() }),
    output: z.object({ settings: Settings }),
    callers: HUMAN,
    effect: "reversible",
    errors: ["invalid_request"]
  }),
  get_storage: defineOp({
    about: "How much space the data on this computer uses.",
    input: Empty,
    // items は案件と成果物のファイル
    output: z.object({ items: z.number().int(), logs: z.number().int(), settings: z.number().int() }),
    callers: HUMAN,
    effect: "read",
    errors: []
  }),
  export_data: defineOp({
    about: "Save items, decisions, rules and settings as one file the user chooses.",
    input: Empty,
    // やめたら null
    output: z.object({ path: z.string().nullable() }),
    callers: HUMAN,
    effect: "root",
    errors: ["busy"]
  }),
  delete_all: defineOp({
    about: "Delete everything on this computer and start over.",
    input: Empty,
    output: Empty,
    callers: HUMAN,
    effect: "root",
    errors: ["busy"]
  }),

  check_app_update: defineOp({
    about: "Look for a new version of this app.",
    input: Empty,
    // 新しい版がなければ latest は version と同じ
    output: z.object({ version: z.string(), latest: z.string() }),
    callers: { human: true, ai: false, auto: true },
    effect: "read",
    errors: ["timeout"]
  }),
  install_app_update: defineOp({
    about: "Restart this app into the new version that check_app_update found.",
    input: Empty,
    // 落とし終わるまで待ってから答える。答えたあとに、アプリが終わって開き直す
    output: Empty,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "busy"]
  }),

  // ---------- つながる先 ----------
  connect: defineOp({
    about: "Connect an account of an outside service.",
    // fields は鍵の欄に入れたもの。名前は CONNECT_FIELDS のとおり。ログにも、できごとにも、答えにも入れない
    input: z.object({
      service: C.Service,
      method: C.ConnectMethod,
      fields: z.record(z.string(), z.string())
    }),
    output: ConnectorOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_connected", "auth_expired", "invalid_request", "timeout"]
  }),
  start_github_login: defineOp({
    about: "Start signing in to GitHub on this computer. Then use connect with browser_login, which waits.",
    input: Empty,
    // signed_in はもうログインずみ、unavailable は gh がない（トークンを入れてもらう）
    output: z.object({
      state: z.enum(["signed_in", "waiting", "unavailable"]),
      code: z.string().nullable(),
      url: z.string().nullable()
    }),
    callers: HUMAN,
    effect: "root",
    errors: ["timeout"]
  }),
  stop_github_login: defineOp({
    about: "Stop waiting for the GitHub sign-in.",
    input: Empty,
    output: Empty,
    callers: HUMAN,
    effect: "root",
    errors: []
  }),
  reconnect: defineOp({
    about: "Sign in again to a connected account.",
    input: ConnectorId,
    output: ConnectorOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "auth_expired", "timeout"]
  }),
  disconnect: defineOp({
    about: "Disconnect an account and delete its keys.",
    input: ConnectorId,
    output: Empty,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found"]
  }),
  save_connector: defineOp({
    about: "Choose what an account brings into the Inbox and whether agents can use it.",
    input: ConnectorId.extend({
      enabled: z.boolean().optional(),
      feed: C.Feed.optional(),
      scopes: z.array(z.string()).optional(),
      agents_allowed: z.boolean().optional(),
      archive_done: z.boolean().optional()
    }),
    output: ConnectorOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "invalid_request"]
  }),
  check_connector: defineOp({
    about: "Look for new things in an account now.",
    input: ConnectorId,
    output: ConnectorOut,
    callers: { human: true, ai: false, auto: true },
    effect: "reversible",
    errors: ["not_found", "auth_expired", "rate_limited", "timeout"]
  }),
  set_policy: defineOp({
    about: "Choose how far replies to one person, or one kind of post, go without asking.",
    // target が null のものは、自分から出すもの（投稿、マージ）
    input: ConnectorId.extend({ target: z.string().nullable(), kind: C.NextKind, level: C.SendLevel }),
    // きつくしたことで、送らずに判断待ちへ戻った案件
    output: z.object({ policies: z.array(Policy), returned_item_ids: z.array(z.string()) }),
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "invalid_request"]
  }),

  // ---------- エンジン ----------
  check_engines: defineOp({
    about: "Look for engines on this computer and their latest versions.",
    input: Empty,
    output: z.object({ engines: z.array(EngineInfo) }),
    callers: { human: true, ai: false, auto: true },
    effect: "reversible",
    errors: ["timeout"]
  }),
  save_engine: defineOp({
    about: "Turn an engine on or off, and choose its models and starting permission.",
    input: EngineId.extend({
      enabled: z.boolean().optional(),
      default_permission: C.Permission.optional(),
      hidden_models: z.array(z.string()).optional()
    }),
    output: EngineOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found"]
  }),
  update_engine: defineOp({
    about: "Update an engine to its latest version.",
    input: EngineId,
    output: EngineOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "busy", "timeout"]
  }),
  sign_in_engine: defineOp({
    about: "Sign in to an engine in the browser.",
    input: EngineId,
    output: EngineOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "timeout"]
  }),
  sign_out_engine: defineOp({
    about: "Sign out of an engine.",
    input: EngineId,
    output: EngineOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found"]
  }),

  // ---------- MCP サーバー ----------
  save_mcp: defineOp({
    about: "Add or change an MCP server that every engine can use.",
    input: z.object({
      id: z.string().nullable(),
      name: z.string().min(1),
      address: z.string().min(1),
      local: z.boolean(),
      enabled: z.boolean(),
      // 鍵で入るサーバーのとき。残すのは secrets/ だけ
      secret: z.string().nullable()
    }),
    output: McpOut.extend({ found: z.array(FoundMcpServer) }),
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "invalid_request", "duplicate"]
  }),
  sign_in_mcp: defineOp({
    about: "Sign in to an MCP server in the browser.",
    input: McpId,
    output: McpOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "timeout", "not_connected", "auth_expired"]
  }),
  delete_mcp: defineOp({
    about: "Remove an MCP server.",
    input: McpId,
    output: Empty,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found"]
  }),

  // ---------- ほかのアプリ ----------
  connect_app: defineOp({
    about: "Wait for another app on this computer to sign in. It stops waiting after 10 minutes.",
    input: z.object({ kind: C.AppKind }),
    // endpoint は受け付け口の住所（番号は、空いているものに変わることがある）
    output: AppOut.extend({ expires_at: z.number().int(), endpoint: z.string() }),
    callers: HUMAN,
    effect: "root",
    errors: ["busy"]
  }),
  open_app_setup: defineOp({
    about: "Open the app the user chose, so it can add Octree. Only for apps that support it.",
    input: AppId,
    output: Empty,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "timeout"]
  }),
  app_asked: defineOp({
    about: "Note that an app the user is waiting for came to sign in.",
    input: AppId,
    output: AppOut,
    callers: { human: false, ai: false, auto: true },
    effect: "reversible",
    errors: ["not_found", "timeout"]
  }),
  allow_app: defineOp({
    about: "Let an app that is asking use Octree, up to the level the user chose.",
    input: AppId.extend({ level: C.AppLevel }),
    output: AppOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "timeout"]
  }),
  set_app_level: defineOp({
    about: "Change how much a connected app can do. It takes effect on its next call.",
    input: AppId.extend({ level: C.AppLevel }),
    output: AppOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found"]
  }),
  pause_app: defineOp({
    about: "Pause or resume a connected app.",
    input: AppId.extend({ paused: z.boolean() }),
    output: AppOut,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found"]
  }),
  remove_app: defineOp({
    about: "Remove a connected app and its key.",
    input: AppId,
    output: Empty,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found"]
  }),

  // ---------- 決まり ----------
  list_rules: defineOp({
    about: "List what the app has learned from the user. Follow these when you suggest something.",
    input: Empty,
    output: z.object({ rules: z.array(Rule) }),
    callers: { human: true, ai: "view", auto: false },
    effect: "read",
    errors: []
  }),
  save_rule: defineOp({
    about: "Write or change a rule, or turn it on or off.",
    input: z.object({ id: z.string().nullable(), text: z.string().min(1), enabled: z.boolean() }),
    output: z.object({ rule: Rule }),
    callers: HUMAN,
    effect: "root",
    errors: ["not_found", "invalid_request"]
  }),
  delete_rule: defineOp({
    about: "Delete a rule.",
    input: RuleId,
    output: Empty,
    callers: HUMAN,
    effect: "root",
    errors: ["not_found"]
  }),

  // ---------- プロジェクト ----------
  list_projects: defineOp({
    about: "List projects with their folders. Use it to choose where work belongs.",
    input: Empty,
    output: z.object({ projects: z.array(Project) }),
    callers: { human: true, ai: "view", auto: false },
    effect: "read",
    errors: []
  }),
  create_project: defineOp({
    about: "Create a project. Folders are listed in order; the first is the default.",
    input: ProjectFields,
    output: ProjectOut,
    callers: HUMAN,
    effect: "reversible",
    errors: ["invalid_request"]
  }),
  // 名前・色とアイコン・フォルダは別々の画面で変えるので、変えるものだけを渡す
  update_project: defineOp({
    about: "Change the name, color, icon or folders of a project. Leave out what stays the same.",
    input: ProjectId.extend({ changes: ProjectFields.partial() }),
    output: ProjectOut,
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found", "invalid_request"]
  }),
  archive_project: defineOp({
    about: "Archive a project. Its items stay.",
    input: ProjectId,
    output: ProjectOut,
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  restore_project: defineOp({
    about: "Bring back an archived project.",
    input: ProjectId,
    output: ProjectOut,
    callers: HUMAN,
    effect: "reversible",
    errors: ["not_found"]
  }),
  choose_folder: defineOp({
    about: "Let the user choose a folder.",
    // near：はじめに開く場所。なければ、前に選んだところ
    input: z.object({ near: z.string().optional() }),
    // short：ホームの中なら ~/ で始まる形
    output: z.object({ path: z.string().nullable(), short: z.string().nullable() }),
    callers: HUMAN,
    effect: "read",
    errors: []
  }),
  create_folder: defineOp({
    about: "Create a new empty folder for a project.",
    // parent：今回だけの保存先。なければ設定の場所
    input: z.object({ name: z.string().min(1), parent: z.string().optional() }),
    output: z.object({ path: z.string() }),
    callers: HUMAN,
    effect: "root",
    errors: ["invalid_request", "not_found", "not_connected", "timeout", "duplicate", "busy"]
  }),
  list_repos: defineOp({
    about: "List the GitHub repositories the user can copy to this computer, most recently updated first.",
    input: Empty,
    output: z.object({ repos: z.array(Repo) }),
    callers: HUMAN,
    effect: "read",
    errors: ["not_connected", "auth_expired", "timeout", "rate_limited", "too_large", "duplicate"]
  }),
  clone_repo: defineOp({
    about: "Copy a Git repository to a new folder on this computer.",
    // https:// か git@ の住所。住所に入った鍵（user:password@）は断る
    input: z.object({ url: z.string().min(1), parent: z.string().optional() }),
    output: z.object({ path: z.string(), name: z.string() }),
    callers: HUMAN,
    effect: "root",
    errors: [
      "invalid_request",
      "not_found",
      "not_connected",
      "auth_expired",
      "not_found",
      "timeout",
      "duplicate",
      "busy",
      "rate_limited"
    ]
  })
};
