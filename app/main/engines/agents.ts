import type { SessionUpdate, ToolCallUpdate } from "@agentclientprotocol/sdk/unstable";
import { fields, TurnEvents } from "./events";
import type { EngineEvent, SessionStart } from "./types";

export interface Child {
  direct: boolean;
  turn: TurnEvents;
  running: boolean;
  name?: string;
}
interface Task {
  async: boolean;
  ended?: boolean;
  name?: string;
  result?: string;
}
function report(value: unknown) {
  const text = Array.isArray(value)
    ? (value as unknown[])
        .map(fields)
        .flatMap((p) => (p.type === "text" && typeof p.text === "string" ? [p.text] : []))
        .join("\n")
    : typeof value === "string"
      ? value
      : "";
  const body = text
    .replace(/^\s*<tools-used-before-summary>[\s\S]*?<\/tools-used-before-summary>\s*/, "")
    .replace(/\n(?:agentId:|<usage>)[\s\S]*$/, "");
  const message = body.startsWith("[Subagent hand-back]")
    ? body.replace(/^[^\n]*\n/, "").replace(/^ {2}/gm, "")
    : body;
  return message.trim() || undefined;
}

// Codex は会話ごと、Claude Code は同じ会話の中の道具ごとに、手分けした先を知らせる。
export class AgentEvents {
  private tasks = new Map<string, Task>();
  private parents = new Map<string, string>();
  private quiet = new Set<string>();
  private parent = new TurnEvents();
  constructor(
    private start: SessionStart,
    private root: string,
    // Codex の子は、次の頼みでも名乗らずに動きだすことがある。会話を閉じるまで覚えておく
    private children: Map<string, Child>
  ) {
    for (const child of children.values()) child.running = false;
  }
  session(id: string) {
    return id === this.root ? this.parent : this.children.get(id)?.turn;
  }
  get running() {
    return [...this.children.values()].some((c) => c.direct && c.running);
  }
  update(id: string, u: SessionUpdate): EngineEvent | null {
    const turn = this.session(id);
    if (!turn) return null;
    if (this.start.purpose !== "work") return turn.update(u);
    const direct = id === this.root;
    const tool = u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update";
    if (this.start.engine === "claude_code") {
      if (tool) return this.claude(u);
      // 手分けした先の文。親の答えに混ぜない
      const parent = fields(u._meta?.claudeCode).parentToolUseId;
      if (typeof parent === "string")
        return u.sessionUpdate === "agent_message_chunk" &&
          u.content.type === "text" &&
          this.tasks.has(parent)
          ? { type: "agent", id: parent, text: u.content.text, message_id: u.messageId ?? undefined }
          : null;
    }
    if (this.start.engine !== "codex") return turn.update(u);
    if (u.sessionUpdate === "subagent_update") {
      const key = u.sessionId;
      const previous = this.children.get(key);
      if (key === this.root || (previous && previous.direct !== direct)) return null;
      const child: Child = previous ?? { direct, turn: new TurnEvents(), running: false };
      this.children.set(key, child);
      if (u.title !== undefined) child.name = u.title ?? "";
      // 動いているあいだだけ待つ。許可や返事を待っているのも、動いているうち（requires_action）。
      // 様子が分からなくなったら（null や unknown）、もう待たない
      const was = child.running;
      if (u.state !== undefined) child.running = !!u.state && !["idle", "unknown"].includes(u.state.state);
      if (child.running && !was) child.turn = new TurnEvents();
      if (!direct) return null;
      if (child.running || !was)
        return child.running && (!was || u.title !== undefined)
          ? { type: "agent", id: key, name: child.name, state: was ? undefined : "working" }
          : null;
      const { state, stopReason } = fields(u.state);
      return {
        type: "agent",
        id: key,
        name: child.name,
        state:
          state !== "idle" || stopReason === "cancelled"
            ? "stopped"
            : stopReason && stopReason !== "end_turn"
              ? "failed"
              : "done"
      };
    }
    if (tool) {
      const key = JSON.stringify([id, u.toolCallId]);
      if (
        u.title === "Wait for agent activity" ||
        u.title === "wait" ||
        u.name === "wait" ||
        Array.isArray(fields(u.rawInput).receiverThreadIds)
      )
        this.quiet.add(key);
      if (this.quiet.has(key)) return null;
    }
    const event = turn.update(u);
    if (direct) return event;
    // 孫の道具は、許可の確認に使うためにだけ覚える。
    if (!this.children.get(id)?.direct) return null;
    if (event?.type === "tool") return { type: "agent", id, tool: event.tool };
    if (event?.type === "text") return { type: "agent", id, text: event.text, message_id: event.message_id };
    return null;
  }
  private claude(u: ToolCallUpdate & SessionUpdate): EngineEvent | null {
    const meta = fields(u._meta?.claudeCode);
    const id = u.toolCallId;
    const agent = meta.toolName === "Agent" || u.name === "Agent" || this.tasks.has(id);
    if (typeof meta.parentToolUseId === "string") this.parents.set(id, meta.parentToolUseId);
    const parent = this.parents.get(id);
    if (parent || !agent) {
      const event = this.parent.update(u, !!parent);
      if (!parent) return event;
      return !agent && this.tasks.has(parent) && event?.type === "tool"
        ? { type: "agent", id: parent, tool: event.tool }
        : null;
    }
    const previous = this.tasks.get(id);
    const task = previous ?? { async: false };
    this.tasks.set(id, task);
    const response = fields(meta.toolResponse);
    const name = fields(u.rawInput).description ?? response.description;
    if (response.isAsync === true) task.async = true;
    // 結果は、完了の知らせより先に届く。裏で動くときの完了は、起動できたという意味。
    if (!task.async) task.result ??= report(response.content) ?? report(u.rawOutput);
    // 終わりは1回だけ。あとから届くのは、名前だけを直す
    const ended = !task.ended && (u.status === "failed" || (u.status === "completed" && !task.async));
    if (previous && !ended && (typeof name !== "string" || task.name === name)) return null;
    if (typeof name === "string") task.name = name;
    if (ended) task.ended = true;
    return {
      type: "agent",
      id,
      name: task.name,
      state: ended ? (u.status === "failed" ? "failed" : "done") : previous ? undefined : "working",
      result: ended ? task.result : undefined
    };
  }
}
