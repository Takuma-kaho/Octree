import { z } from "zod";

// コード定義書（02_code_definition.md）の値。値を足すときは、先に文書に足す

// ---------- 3章 案件 ----------
export const ItemState = z.enum(["needs_decision", "in_progress", "done", "hidden"]);
export const ItemOrigin = z.enum(["connector", "agent", "user", "other_app"]);
export const Reason = z.enum(["reply_needed", "decision_needed", "review_needed", "fyi", "maybe"]);
export const Mode = z.enum(["ask_first", "act_and_notify", "background"]);
export const Prep = z.enum(["none", "drafted", "proposed", "answered"]);
// 一覧で束ねる、似た案件の種類
export const BatchKind = z.enum(["merge", "draft", "report", "ci", "closed"]);
export const Priority = z.enum(["urgent", "high", "medium", "low"]);
export const PrioritySource = z.enum(["ai", "user", "learned"]);
export const WorkState = z.enum(["working", "queued", "stopped"]);
// スレッドが作った PR の様子。checking はチェックを待っている、blocked は食い違いやレビュー待ちで進めない
export const PullState = z.enum(["checking", "passed", "failed", "blocked", "merged", "closed"]);

// ---------- 4章 1通 ----------
export const AuthorKind = z.enum(["person", "agent", "user", "system"]);
export const MessageKind = z.enum([
  "message",
  "question",
  "report",
  "proposal",
  "draft",
  "work_log",
  "command",
  "outcome"
]);
export const WorkKind = z.enum([
  "read_files",
  "changed_files",
  "updated_packages",
  "made_image",
  "used_browser",
  "moved",
  "compacted",
  "agents",
  "note"
]);
// 手分けで動いている助手（サブエージェント）の様子。stopped は、作業ごと止まったとき
export const AgentState = z.enum(["working", "done", "failed", "stopped"]);
// いま何をしているか
export const DoingKind = z.enum([
  "reading",
  "changing",
  "running",
  "searching",
  "drawing",
  "compacting",
  "note"
]);
// 差分のどちら側の行か
export const DiffSide = z.enum(["old", "new"]);
export const Outcome = z.enum(["replied", "sent", "merged", "posted", "marked_done", "ran_in_background"]);

// ---------- 5章 提案と判断 ----------
export const DecisionKind = z.enum(["approve", "instruct", "reply", "done", "hide"]);
export const NextKind = z.enum([
  "send_reply",
  "post",
  "comment",
  "merge",
  "continue_work",
  "create_artifact",
  "answer_request",
  "other"
]);
export const ProposalState = z.enum(["open", "accepted", "rejected", "replaced"]);
export const DecidedBy = z.enum(["user", "policy"]);
export const SendLevel = z.enum(["human_first", "grace", "direct"]);
export const Trust = z.enum(["user", "local_workspace", "external_untrusted"]);
export const ReplyRoute = z.enum(["same_thread", "new_thread_with_summary"]);

// ---------- 6章 エンジンからの確認 ----------
export const RequestKind = z.enum(["command", "file_change", "network", "tool", "question"]);
export const RequestState = z.enum(["pending", "answered", "expired", "cancelled"]);
export const RequestAnswer = z.enum(["allow_once", "allow_session", "deny"]);

// ---------- 7章 エンジン ----------
export const Engine = z.enum(["claude_code", "codex", "opencode", "antigravity", "grok"]);
export const EngineState = z.enum(["available", "update_available", "signed_out", "not_installed", "error"]);
export const Effort = z.enum(["low", "medium", "high", "max", "xhigh"]);
export const Speed = z.enum(["standard", "fast"]);
export const Permission = z.enum(["ask", "edits", "auto", "full"]);
export const RunState = z.enum([
  "queued",
  "working",
  "waiting_user",
  "stopped",
  "succeeded",
  "failed",
  "cancelled"
]);

// ---------- 8章 学習 ----------
export const RuleKind = z.enum(["hide", "priority", "recommendation"]);
export const RuleSource = z.enum(["hide_reason", "priority_change", "decision_history", "written"]);

// ---------- 9章 つながる先 ----------
export const Service = z.enum(["gmail", "slack", "x", "github", "google_calendar", "notion", "linear"]);
export const ConnectorState = z.enum(["connected", "paused", "expired", "disconnected", "error"]);
export const Feed = z.enum(["reply", "mentions", "mine", "invites", "assigned", "all", "off"]);
export const ConnectMethod = z.enum(["cli_login", "browser_login", "app_password", "api_key"]);
export const McpState = z.enum(["signed_in", "needs_sign_in", "local", "off"]);
export const AppKind = z.enum(["claude_code", "codex", "opencode", "cursor", "claude_desktop", "other"]);
export const AppLevel = z.enum(["view", "suggest", "work"]);
export const AppState = z.enum(["waiting", "asking", "connected", "paused"]);

// ---------- 10章 自動の作業 ----------
export const Trigger = z.enum(["schedule", "similar"]);
export const RepeatKind = z.enum(["daily", "weekdays", "weekly", "monthly", "hourly", "similar"]);
export const Weekday = z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);

// ---------- 12章 成果物と送るもの ----------
export const ArtifactKind = z.enum([
  "image",
  "comparison",
  "choices",
  "table",
  "chart",
  "report",
  "prototype",
  "code_change",
  "test_result",
  "command",
  "error",
  "post",
  "file"
]);
export const AskState = z.enum(["answering", "done", "stopped"]);
export const OutboundState = z.enum(["waiting", "sending", "sent", "failed", "cancelled"]);

// 案件の行に出す印。外部サービスかエンジンのどちらか
export const Source = z.enum([...Service.options, ...Engine.options]);

// ---------- 15章 記録の「誰が」 ----------
export const Actor = z.enum(["user", "agent", "system", "other_app"]);

// ---------- 16章 エラー ----------
export const ErrorCode = z.enum([
  "not_connected",
  "auth_expired",
  "rate_limited",
  "agent_unavailable",
  "usage_exhausted",
  "send_failed",
  "timeout",
  "duplicate",
  "not_allowed",
  "paused",
  "over_limit",
  "human_only",
  "invalid_request",
  "not_found",
  "too_large",
  "busy"
]);

export type ItemState = z.infer<typeof ItemState>;
export type ItemOrigin = z.infer<typeof ItemOrigin>;
export type Reason = z.infer<typeof Reason>;
export type Mode = z.infer<typeof Mode>;
export type Prep = z.infer<typeof Prep>;
export type Priority = z.infer<typeof Priority>;
export type PrioritySource = z.infer<typeof PrioritySource>;
export type WorkState = z.infer<typeof WorkState>;
export type AuthorKind = z.infer<typeof AuthorKind>;
export type MessageKind = z.infer<typeof MessageKind>;
export type WorkKind = z.infer<typeof WorkKind>;
export type AgentState = z.infer<typeof AgentState>;
export type DoingKind = z.infer<typeof DoingKind>;
export type DiffSide = z.infer<typeof DiffSide>;
export type Outcome = z.infer<typeof Outcome>;
export type DecisionKind = z.infer<typeof DecisionKind>;
export type NextKind = z.infer<typeof NextKind>;
export type ProposalState = z.infer<typeof ProposalState>;
export type DecidedBy = z.infer<typeof DecidedBy>;
export type SendLevel = z.infer<typeof SendLevel>;
export type Trust = z.infer<typeof Trust>;
export type ReplyRoute = z.infer<typeof ReplyRoute>;
export type RequestKind = z.infer<typeof RequestKind>;
export type RequestState = z.infer<typeof RequestState>;
export type RequestAnswer = z.infer<typeof RequestAnswer>;
export type Engine = z.infer<typeof Engine>;
export type BatchKind = z.infer<typeof BatchKind>;
export type EngineState = z.infer<typeof EngineState>;
export type Effort = z.infer<typeof Effort>;
export type Speed = z.infer<typeof Speed>;
export type Permission = z.infer<typeof Permission>;
export type RunState = z.infer<typeof RunState>;
export type RuleKind = z.infer<typeof RuleKind>;
export type RuleSource = z.infer<typeof RuleSource>;
export type Service = z.infer<typeof Service>;
export type ConnectorState = z.infer<typeof ConnectorState>;
export type Feed = z.infer<typeof Feed>;
export type ConnectMethod = z.infer<typeof ConnectMethod>;
export type McpState = z.infer<typeof McpState>;
export type AppKind = z.infer<typeof AppKind>;
export type AppLevel = z.infer<typeof AppLevel>;
export type AppState = z.infer<typeof AppState>;
export type Trigger = z.infer<typeof Trigger>;
export type RepeatKind = z.infer<typeof RepeatKind>;
export type Weekday = z.infer<typeof Weekday>;
export type ArtifactKind = z.infer<typeof ArtifactKind>;
export type AskState = z.infer<typeof AskState>;
export type OutboundState = z.infer<typeof OutboundState>;
export type Source = z.infer<typeof Source>;
export type Actor = z.infer<typeof Actor>;
export type ErrorCode = z.infer<typeof ErrorCode>;
