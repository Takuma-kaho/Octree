// エンジンとのつなぎの約束（段階2の実装計画 3章）
// - host（部品のプロセスと ACP）は、データベースを知らない。runtime（データベースと案件）は、ACP を知らない
// - エンジンごとの違いは、host の中に閉じ込める
import type { ArtifactContent } from "@shared/model/artifact";
import type {
  AgentState,
  Effort,
  Engine,
  ErrorCode,
  Permission,
  RequestAnswer,
  RequestKind,
  Speed
} from "@shared/codes";

export interface McpEntry {
  name: string;
  // url か command のどちらか
  url?: string;
  headers?: Record<string, string>;
  command?: string[];
}
export interface SessionStart {
  // 作業のID（相談のときは ask_turns のID）。このあとの呼び出しとできごとは、すべてこれで見分ける
  run_id: string;
  engine: Engine;
  // ask は相談。ファイルを変えず、コマンドを動かさない
  purpose: "work" | "ask";
  cwd: string;
  // 前の会話を続けるとき。残っていなければ、新しく始める
  session_id: string | null;
  // 相談の最初の問い。作業のほうの会話を枝分かれさせて始める。できないエンジンなら、新しく始める
  fork_from?: string | null;
  model: string;
  effort: Effort;
  speed: Speed;
  permission: Permission;
  mcp: McpEntry[];
  // Octree のカレンダーを使える作業。エンジンが自分で持っているカレンダーは切る
  octree_calendar?: boolean;
  // 本プロダクトからの頼み方の決まり。エンジンのもとの指示に足す
  instructions: string;
}
export type PromptPart =
  | { type: "text"; text: string }
  | { type: "image"; mime: string; data: string }
  | { type: "file"; path: string };

export interface BrowserAction {
  action: "open" | "click" | "type" | "look" | "use";
  host: string | null;
}
export interface ToolCall {
  browser?: BrowserAction;
  screenshot?: string;
  id: string;
  kind: "read" | "edit" | "search" | "execute" | "fetch" | "other";
  title: string;
  status: "running" | "completed" | "failed";
  paths: string[];
  command: { line: string; output: string; exit_code: number | null } | null;
  // old_text が null なら、新しいファイル
  diffs: { path: string; old_text: string | null; new_text: string }[];
}
export type EngineEvent =
  // 文の続き。message_id が変わったら、次の文
  | { type: "text"; message_id: string; text: string }
  // 同じ id で、変わるたびに全体を送る
  | { type: "tool"; tool: ToolCall }
  // 同じ助手の名前、いまの作業、結果は別々に届く
  | {
      type: "agent";
      id: string;
      name?: string;
      state?: AgentState;
      tool?: ToolCall;
      result?: string;
      text?: string;
      message_id?: string;
    }
  | { type: "plan"; steps: { text: string; done: boolean }[] }
  // エンジンが、長くなった会話を自分で要約した。いつするかも、中身も、エンジンが決める
  | { type: "compaction"; id: string; status: "running" | "completed" | "failed" | "cancelled" }
  // エンジンが答えを待っている。options は、エンジンが出したものだけ
  | {
      type: "permission";
      permission_id: string;
      kind: RequestKind;
      title: string;
      detail: string | null;
      tool: ToolCall | null;
      options: RequestAnswer[];
    }
  // 答える前に、エンジンが取り下げた
  | { type: "permission_withdrawn"; permission_id: string }
  // 1回の頼みの終わり。failed のときだけ error
  | {
      type: "ended";
      reason: "done" | "cancelled" | "failed";
      error: ErrorCode | null;
      resets_at?: number | null;
    };

export interface EngineProbe {
  engine: Engine;
  state: "available" | "signed_out" | "not_installed" | "error";
  version: string | null;
  account: string | null;
  plan: string | null;
  // fast：Fast を選べるか。聞けなかったモデルにはない
  // efforts：モデルごとに違うときだけ
  models: { name: string; label: string; fast?: boolean; efforts?: Effort[] }[];
  efforts: Effort[];
  // group：枠が分かれているときの名前。models は、その枠を使うモデル
  usage: { window: string; group?: string; percent: number; resets_at: number | null; models?: string[] }[];
}
export type ProviderAction = "sign_in_engine" | "sign_out_engine" | "update_engine";
export interface FoundServer {
  name: string;
  address: string;
  local: boolean;
}
export interface EngineHost {
  operate?(engine: Engine, action: ProviderAction): Promise<void>;
  latest?(engine: Engine): Promise<string | null>;
  discover?(engine: Engine): Promise<FoundServer[]>;
  // 会話を用意する。session_id は、次に続けるときのために残す
  // forked は、fork_from の会話を引き継いだときだけ付く
  open(start: SessionStart): Promise<{ session_id: string; resumed: boolean; forked?: true }>;
  // 頼む。受け付けたら返る（終わりは ended で届く）
  prompt(run_id: string, parts: PromptPart[]): Promise<void>;
  answer(run_id: string, permission_id: string, answer: RequestAnswer): Promise<void>;
  // 止める。5秒で止まらなければ、プロセスのまとまりごと終わらせる。動いているコマンドも残さない
  cancel(run_id: string): Promise<void>;
  // プロセスを閉じる。会話は残る
  close(run_id: string): Promise<void>;
  probe(engine: Engine): Promise<EngineProbe>;
  listen(listener: (run_id: string, event: EngineEvent) => void): () => void;
  dispose(): Promise<void>;
}

// 受け付け口（app/main/mcp）
export interface Gateway {
  url: string;
  // その作業だけの鍵。メモリの中だけに持つ
  issue(run_id: string): string;
  revoke(run_id: string): void;
  close(): Promise<void>;
}

// 作業するフォルダと、別のコピー（app/main/git）
export interface Workspaces {
  // "~/" を開いて、あることを確かめる
  resolve(path: string): Promise<string>;
  // Git のリポジトリでなければ null（元のフォルダで作業する）
  createCopy(folder: string, key: string): Promise<{ path: string; branch: string } | null>;
  copyMissing?(path: string): Promise<boolean>;
  // 残っている変更や、取り込んでいないコミットがあれば消さない
  removeCopy(path: string, unused?: () => boolean): Promise<boolean>;
  // いまのフォルダの姿（Git の tree）。本人のコミットにもステージにも触らない。
  // Git で管理していない、まだコミットがない、読めないときは null
  snapshot?(cwd: string): Promise<string | null>;
  // この作業が変えたものだけの差。base は作業が触る前の姿、start はこの回のはじめの姿。
  // 返す base は、次の回に渡す姿（前の回とのあいだに本人が変えたものは、入れない）。touched は、この回で変わったか
  changes?(cwd: string, base: string, start: string): Promise<FolderChanges | null>;
  // base から変わったファイル。コミットに入れるもの
  changedPaths?(cwd: string, base: string): Promise<string[]>;
}
export interface FolderChanges {
  base: string;
  change: Extract<ArtifactContent, { kind: "code_change" }>;
  touched: boolean;
}
