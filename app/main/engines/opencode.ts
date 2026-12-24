// OpenCode だけの違い。何も渡さないと、確認なしで全部を実行するので、許可の決まりを起動のときに渡す
import type { Effort } from "@shared/codes";
import type { SessionStart } from "./types";

type Rule = "allow" | "ask" | "deny";
// 深さはモデルごとに違う。そのモデルにないものを選んだときは、モデルのはじめの深さで動く
export const OPENCODE_EFFORTS: Effort[] = ["low", "medium", "high"];

// 作業するフォルダの設定が「すべて許可」でも負けないように、道具を1つずつ名指しする
function rules(start: SessionStart, helper: boolean) {
  const level = { ask: 0, edits: 1, auto: 2, full: 3 }[start.permission];
  if (start.purpose === "ask") {
    const read: Rule = start.run_id.startsWith("sort_") ? "deny" : "allow";
    return { ...tools("deny"), read, glob: read, grep: read, list: read };
  }
  // 助手の確認は、こちらに届かないまま止まる。聞く代わりに断る
  const ask: Rule = helper ? "deny" : "ask";
  const from = (n: number): Rule => (level >= n ? "allow" : ask);
  return {
    ...tools(from(3)),
    read: { "*": "allow", "*.env": from(3), "*.env.*": from(3), "*.env.example": "allow" },
    glob: "allow",
    grep: "allow",
    list: "allow",
    lsp: "allow",
    skill: "allow",
    todoread: "allow",
    todowrite: "allow",
    question: "deny",
    // 許してあるときも聞かせて、host が答える。ファイル全体の違いは、この確認にしか付かない
    edit: helper ? from(1) : "ask",
    bash: from(2),
    webfetch: from(2),
    websearch: from(2),
    codesearch: from(2),
    // 助手には利用者が作ったものもあり、その許可までは決められない
    task: level >= 2 ? "allow" : "deny"
  };
}
const NAMES = [
  "*",
  "read",
  "glob",
  "grep",
  "list",
  "lsp",
  "skill",
  "todoread",
  "todowrite",
  "question",
  "edit",
  "bash",
  "webfetch",
  "websearch",
  "codesearch",
  "task",
  "external_directory",
  "doom_loop"
] as const;
const tools = (rule: Rule) =>
  Object.fromEntries(NAMES.map((name) => [name, rule])) as Record<(typeof NAMES)[number], Rule>;

// start がないときは、状態を調べるだけ
export function openCodeEnv(start?: SessionStart): NodeJS.ProcessEnv {
  const env = { OPENCODE_DISABLE_AUTOUPDATE: "1" };
  // 調べる・仕分けるだけの会話を、利用者の OpenCode の履歴に残さない
  const quiet = !start || start.run_id.startsWith("sort_") ? { OPENCODE_DB: ":memory:" } : {};
  if (!start) return { ...env, ...quiet };
  const helper = { permission: rules(start, true) };
  return {
    ...env,
    ...quiet,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      ...helper,
      agent: { build: { disable: false, permission: rules(start, false) }, general: helper, explore: helper }
    })
  };
}

// 道具の名前は「サーバー名_道具」。ほかのエンジンと同じ形にそろえる
export function openCodeTool<T extends { title?: string | null; kind?: string | null; name?: string | null }>(
  call: T,
  servers: string[]
): T {
  if (call.kind !== "other" || call.name) return call;
  const server = servers.find((name) => call.title?.startsWith(name + "_"));
  return server ? { ...call, name: `mcp__${server}__${call.title!.slice(server.length + 1)}` } : call;
}
