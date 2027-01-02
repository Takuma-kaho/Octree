import { display } from "../files/display";
import type { ArtifactContent } from "@shared/model/artifact";
import type { AgentWork, Doing, Message, ModelChoice } from "@shared/model/item";
import type { AgentState } from "@shared/codes";
import { id, insert, one, run, update, type Db } from "../db";
import { artifact, messageFromRow } from "../db/items";
import { reindex } from "../db/search";
import { setDoing } from "../demo/engine";
import { changeKey, setChange, type CodeChange as Change } from "../ops/code-change";
import { writeMessage } from "../ops/messages";
import { required, type Context } from "../ops/context";
import { encodedLimit, screenshotLimit } from "./events";
import { imageType } from "../files/storage";
import { services } from "../ops/services";
import type { BrowserAction, EngineEvent, FolderChanges, ToolCall } from "./types";

type FileChange = Change["files"][number];
type Line = FileChange["hunks"][number]["lines"][number];
type Fields = Pick<Message, "kind" | "body"> &
  Partial<Pick<Message, "image" | "work" | "command" | "headline" | "failed" | "label">>;

export { display };
function lines(text: string | null) {
  return text ? text.replace(/\r?\n$/, "").split(/\r?\n/) : [];
}
// 同じファイルを何度編集しても、最初の内容と現在の内容を比べる。
function fileChange(path: string, before: string[], after: string[]): FileChange {
  let start = 0,
    tail = 0;
  const limit = Math.min(before.length, after.length);
  while (start < limit && before[start] === after[start]) start++;
  while (tail < limit - start && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  const part = (values: string[], sign: Line["sign"]): Line[] => values.map((text) => ({ sign, text }));
  return {
    path,
    added: after.length - start - tail,
    removed: before.length - start - tail,
    more: 0,
    hunks: [
      {
        old_start: 1,
        new_start: 1,
        context: "",
        lines: [
          ...part(before.slice(0, start), " "),
          ...part(before.slice(start, before.length - tail), "-"),
          ...part(after.slice(start, after.length - tail), "+"),
          ...part(after.slice(after.length - tail), " ")
        ]
      }
    ]
  };
}
function browserWords({ action, host }: BrowserAction) {
  if (action === "open" && host) return [`Opening ${host}`, `Opened ${host}`] as const;
  return (
    {
      open: ["Opening a page", "Opened a page"],
      click: ["Clicking", "Clicked"],
      type: ["Typing", "Typed"],
      look: ["Looking at the screen", "Viewed the screen"],
      use: ["Using the browser", "Used the browser"]
    } as const
  )[action];
}
interface BrowserGroup {
  id: string;
  steps: Map<string, string>;
  latest: string;
}
interface Assistant {
  work: AgentWork;
  running: Map<string, Doing>;
  message?: string;
  text: string;
}
function latest(running: Map<string, Doing>) {
  const tools = [...running.values()];
  return tools.findLast((tool) => tool.text) ?? tools.at(-1) ?? null;
}
export class Stream {
  private agents = new Map<string, Assistant>();
  private agentGroup?: string;
  private browser?: BrowserGroup;
  private browsers = new Map<string, BrowserGroup>();
  private shots = new Map<string, { ext: string; bytes: Buffer }>();
  private textId?: string;
  // いまの文の1通
  report?: string;
  private group?: { id: string; kind: ToolCall["kind"]; paths: Set<string> };
  private tools = new Map<string, string>();
  private dirty = new Map<string, Fields>();
  private changes?: Change;
  // この回で、ファイルが変わったか
  touched = false;
  private plan?: ArtifactContent;
  // 判断を頼んだあとの締めの一言。問いの下に並べず、作業の記録に入れる
  private trailing = new Set<string>();
  private running = new Map<string, Doing>();
  private doing: Doing | null = null;
  // いま要約しているもの（エンジンの番号）
  private compacting = new Set<string>();
  // 会話の要約の記録（エンジンの番号 → 1通）
  private compactions = new Map<string, string>();
  // この回で、PR を作ったか、PR に足した
  published = false;
  last = "";
  // この頼みを渡す直前の記録の番号。あとに出た提案と報告を見分ける
  since = 0;
  constructor(
    readonly run: string,
    readonly item: string,
    readonly choice: ModelChoice,
    readonly cwd: string
  ) {}
  private trust(db: Db) {
    return one(db, "SELECT trust FROM runs WHERE id=?", this.run)?.trust === "external_untrusted"
      ? ("external_untrusted" as const)
      : ("local_workspace" as const);
  }
  write(ctx: Context, fields: Fields, key = id("msg")) {
    const { db, events } = ctx;
    if (one(db, "SELECT 1 FROM messages WHERE id=?", key)) {
      // 許可をまたいだ操作と手分けも、判断後のスレッドに残す。
      const goes = fields.work?.kind === "used_browser" || fields.work?.kind === "agents";
      update(db, "messages", key, goes ? { ...fields, at: ctx.now } : fields);
      const message = messageFromRow(required(one(db, "SELECT * FROM messages WHERE id=?", key)));
      events.push({ type: "thread.message", item_id: this.item, message });
      return key;
    }
    writeMessage(ctx, this.item, {
      id: key,
      author_kind: "agent",
      trust: fields.work?.kind === "used_browser" ? "external_untrusted" : this.trust(db),
      engine: this.choice.engine,
      model: this.choice.model,
      ...fields
    });
    return key;
  }
  save(ctx: Context, data: ArtifactContent, message_id: string | null = null) {
    const { db } = ctx;
    const key = data.kind === "report" ? this.run + "_report" : id("art");
    const values = { data, trust: this.trust(db) };
    if (one(db, "SELECT 1 FROM artifacts WHERE id=?", key)) update(db, "artifacts", key, values);
    else
      insert(db, "artifacts", {
        id: key,
        item_id: this.item,
        message_id,
        kind: data.kind,
        name: "",
        ...values
      });
    ctx.events.push({ type: "item.detail_changed", item_id: this.item });
  }
  folderChange(ctx: Context, result: FolderChanges, live: boolean, fresh: boolean) {
    this.touched = result.touched;
    update(ctx.db, "runs", this.run, { base: result.base });
    // ここから数えはじめた回で何も変えていなければ、前からある差分（前の版のものなど）をそのまま残す
    if (fresh && !result.touched) return;
    this.changes = result.change;
    if (live) this.saveChange(ctx);
  }
  resetChange(ctx: Context) {
    this.changes = { kind: "code_change", files: [], added: 0, removed: 0, pull_request: null };
    this.saveChange(ctx);
  }
  private saveChange(ctx: Context) {
    const { db } = ctx;
    const change = this.changes!;
    this.changes = undefined;
    setChange(ctx, { item: this.item, run: this.run, trust: this.trust(db) }, change);
  }
  attachChange(db: Db, message: string) {
    // 途中で止まった回など、まだどの1通にも付いていない差分も、ここで出す
    run(
      db,
      "UPDATE artifacts SET message_id=? WHERE id=? AND (? OR message_id IS NULL)",
      message,
      changeKey(this.run),
      Number(this.touched)
    );
  }
  private browse(t: ToolCall, action: BrowserAction) {
    let group = this.browsers.get(t.id);
    if (!group) {
      this.group = undefined;
      group = this.browser ??= { id: id("msg"), steps: new Map(), latest: t.id };
      group.latest = t.id;
      this.browsers.set(t.id, group);
    }
    const [now, step] = browserWords(action);
    group.steps.set(t.id, step);
    const count = group.steps.size;
    this.dirty.set(group.id, {
      kind: "work_log",
      body: count === 1 ? "Used the browser once" : `Used the browser ${count} times`,
      work: { kind: "used_browser", count, steps: [...group.steps.values()] }
    });
    if (group === this.browser && group.latest === t.id)
      this.doing = { kind: "note", text: now, browser_id: group.id };
    if (t.screenshot && t.screenshot.length <= encodedLimit) {
      const bytes = Buffer.from(t.screenshot, "base64");
      const ext = imageType(bytes);
      if (ext && bytes.length <= screenshotLimit) this.shots.set(group.id, { ext, bytes });
    }
  }
  // 許可を聞いた道具は、答えが出るまで動いていない。断られたら、そのまま終わりの知らせが来ないこともある
  asked(ctx: Context, tool: string | undefined) {
    if (tool) this.running.delete(tool);
    this.compacting.clear();
    this.doing = this.currentTool();
    for (const a of this.agents.values()) {
      if (!tool || !a.running.delete(tool)) continue;
      a.work.doing = latest(a.running);
      this.recordAgents();
      // このあと何も届かないことがあるので、もう出している記録はすぐに直す
      const key = this.agentGroup!;
      if (!one(ctx.db, "SELECT 1 FROM messages WHERE id=?", key)) continue;
      this.write(ctx, this.dirty.get(key)!, key);
      this.dirty.delete(key);
    }
  }
  private known(tool: string) {
    return this.running.has(tool) || this.tools.has(tool) || this.browsers.has(tool);
  }
  private currentTool(): Doing | null {
    if (this.compacting.size) return { kind: "compacting", text: null };
    return latest(this.running);
  }
  // 会話の要約。最中は「いま」に出し、終わったら1通だけ残す（同じ番号で、終わりが2度届くことがある）。中止は残さない
  private compact(key: string, status: Extract<EngineEvent, { type: "compaction" }>["status"]) {
    if (status === "running") this.compacting.add(key);
    else this.compacting.delete(key);
    this.doing = this.currentTool();
    if (status !== "completed" && status !== "failed") return;
    const message = this.compactions.get(key) ?? id("msg");
    this.compactions.set(key, message);
    const failed = status === "failed";
    this.dirty.set(message, {
      kind: "work_log",
      body: failed ? "Couldn’t compact" : "Compacted",
      failed,
      work: { kind: "compacted", count: null }
    });
  }
  private track(running: Map<string, Doing>, t: ToolCall) {
    // 更新された作業は末尾に入れ直す。終わった作業は取り除くだけ。
    running.delete(t.id);
    if (t.browser) {
      if (t.status === "running") running.set(t.id, { kind: "note", text: browserWords(t.browser)[0] });
      return;
    }
    const kind = (
      {
        read: "reading",
        edit: "changing",
        execute: "running",
        search: "searching",
        fetch: "note",
        other: "note"
      } as const
    )[t.kind];
    // 中身が決まる前の仮の名前（Terminal など）は出さない
    const unnamed = ["execute", "read", "edit"].includes(t.kind);
    const target = t.command?.line ?? t.paths[0] ?? (unnamed ? null : t.title);
    if (t.status === "running") running.set(t.id, { kind, text: target && display(this.cwd, target) });
  }
  private recordAgents() {
    const agents = [...this.agents.values()].map((a) => ({ ...a.work }));
    const count = agents.length;
    this.dirty.set(this.agentGroup!, {
      kind: "work_log",
      label: null,
      body: count === 1 ? "1 agent" : `${count} agents`,
      work: { kind: "agents", count, agents }
    });
  }
  private agent(db: Db, e: Extract<EngineEvent, { type: "agent" }>, now: number) {
    const show = (text: string) => display(this.cwd, text);
    let a = this.agents.get(e.id);
    if (e.tool) this.diff(db, e.tool);
    // 外のページを見たことと、その画面は、自分で見たときと同じに残す（読んだ文を信用しすぎないため）
    if (e.tool?.browser) {
      const { doing } = this;
      this.browse(e.tool, e.tool.browser);
      this.doing = doing;
    }
    if (!a && !e.state) return;
    if (!a || (a.work.state !== "working" && e.state === "working")) {
      if (![...this.agents.values()].some((v) => v.work.state === "working")) {
        this.agents.clear();
        this.agentGroup = id("msg");
      }
      a = {
        work: {
          id: e.id,
          name: a?.work.name ?? "",
          state: "working",
          started_at: now,
          ended_at: null,
          doing: null,
          result: null
        },
        running: new Map(),
        text: ""
      };
      this.agents.set(e.id, a);
    }
    const work = a.work;
    if (e.name !== undefined) work.name = show(e.name);
    if (work.state === "working") {
      if (e.tool) {
        this.track(a.running, e.tool);
        work.doing = latest(a.running);
        a.text = "";
      }
      if (e.text !== undefined) {
        if (e.message_id !== a.message) a.text = "";
        a.message = e.message_id;
        a.text = (a.text + e.text).slice(0, 8000);
        work.doing = { kind: "note", text: show(a.text).trim().split("\n").at(-1) ?? null };
      }
      if (e.state && e.state !== "working") this.endAgent(a, e.state, now, e.result);
    }
    this.recordAgents();
  }
  // 結果が別に届かなければ、最後の文を結果にする
  private endAgent(a: Assistant, state: AgentState, now: number, result = a.text) {
    Object.assign(a.work, {
      state,
      doing: null,
      ended_at: now,
      result: display(this.cwd, result).trim().slice(0, 4000) || null
    });
    a.running.clear();
  }
  endAgents(now: number, state: "done" | "stopped") {
    let changed = false;
    for (const a of this.agents.values()) {
      if (a.work.state !== "working") continue;
      this.endAgent(a, state, now);
      changed = true;
    }
    if (changed) this.recordAgents();
    this.agents.clear();
  }
  add(
    db: Db,
    event: Extract<EngineEvent, { type: "text" | "tool" | "plan" | "compaction" | "agent" }>,
    now = Date.now()
  ) {
    if (event.type === "agent") return this.agent(db, event, now);
    if (event.type === "compaction") return this.compact(event.id, event.status);
    // 新しい文や道具が来たら、要約はもう終わっている（終わりの知らせが来ないことがある）
    if (event.type !== "tool" || !this.known(event.tool.id)) this.compacting.clear();
    if (event.type === "tool" && event.tool.browser) {
      this.running.delete(event.tool.id);
      return this.browse(event.tool, event.tool.browser);
    }
    this.browser = undefined;
    const show = (s: string) => display(this.cwd, s);
    if (event.type === "text") {
      if (this.textId !== event.message_id) {
        this.textId = event.message_id;
        this.report = id("msg");
        this.last = "";
        this.group = undefined;
      }
      this.last += event.text;
      this.dirty.set(this.report!, { kind: "report", body: show(this.last) });
      this.doing = { kind: "note", text: show(this.last).trim().split("\n").at(-1) ?? null };
      return;
    }
    if (event.type === "plan") {
      if (this.doing?.browser_id || this.doing?.kind === "compacting") this.doing = this.currentTool();
      this.group = undefined;
      this.plan = {
        kind: "report",
        total: event.steps.filter((s) => s.done).length + " / " + event.steps.length,
        steps: event.steps.map((s) => ({ name: show(s.text), estimate: s.done ? "✓" : "", weight: 1 }))
      };
      return;
    }
    const { tool: t } = event;
    const paths = t.paths.map(show);
    this.track(this.running, t);
    this.doing = this.currentTool();
    const known = this.tools.get(t.id);
    if (t.command) {
      if (!known) this.group = undefined;
      const key = known ?? id("msg");
      this.tools.set(t.id, key);
      const { exit_code } = t.command;
      const output = show(t.command.output);
      const line = show(t.command.line);
      const last = output.trimEnd().split("\n").at(-1) ?? "";
      const summary = exit_code !== null && exit_code !== 0 ? "[" + exit_code + "] " + last : last;
      this.dirty.set(key, {
        kind: "command",
        body: line,
        failed: t.status === "failed" || !!exit_code,
        command: { line, output, exit_code, summary }
      });
    } else if (t.kind === "read" || t.kind === "edit") {
      if (!known && this.group?.kind !== t.kind)
        this.group = { id: id("msg"), kind: t.kind, paths: new Set() };
      const group = this.group;
      if (group && (!known || known === group.id)) {
        this.tools.set(t.id, group.id);
        group.paths.delete(t.id);
        for (const path of paths.length ? paths : [t.id]) group.paths.add(path);
        const count = group.paths.size,
          read = t.kind === "read";
        this.dirty.set(group.id, {
          kind: "work_log",
          body: (read ? "Read " : "Changed ") + count + " files",
          work: { kind: read ? "read_files" : "changed_files", count }
        });
      }
    } else {
      if (!known) this.group = undefined;
      if (t.kind === "execute" && t.status === "running") return;
      const key = known ?? id("msg");
      this.tools.set(t.id, key);
      this.dirty.set(key, { kind: "work_log", body: show(t.title), work: { kind: "note", count: null } });
    }
    this.diff(db, t);
  }
  private diff(db: Db, t: ToolCall) {
    const show = (s: string) => display(this.cwd, s);
    for (const diff of t.diffs) {
      if (diff.old_text !== diff.new_text) this.touched = true;
      if (!this.changes) {
        const saved = one(db, "SELECT * FROM artifacts WHERE id=?", changeKey(this.run));
        const prior = saved && artifact(saved).content;
        this.changes =
          prior?.kind === "code_change"
            ? prior
            : { kind: "code_change", files: [], added: 0, removed: 0, pull_request: null };
      }
      const change = this.changes,
        path = show(diff.path);
      const prior = change.files.find((f) => f.path === path);
      const before =
        prior?.hunks[0]?.lines.filter((l) => l.sign !== "+").map((l) => l.text) ??
        lines(diff.old_text).map(show);
      const file = fileChange(path, before, lines(diff.new_text).map(show));
      change.files = change.files.filter((f) => f.path !== path);
      if (file.added || file.removed) change.files.push(file);
      change.added += file.added - (prior?.added ?? 0);
      change.removed += file.removed - (prior?.removed ?? 0);
    }
  }
  flush(ctx: Context, finished = false) {
    for (const [key, fields] of this.dirty) {
      const shot = this.shots.get(key);
      if (shot) {
        const storage = services(ctx.db).storage;
        const old = one(ctx.db, "SELECT json_extract(image,'$.src') src FROM messages WHERE id=?", key)?.src;
        const path = storage.write(this.item, id("art"), shot.ext, shot.bytes);
        fields.image = { name: "Browser." + shot.ext, src: "file:" + path };
        if (typeof old === "string" && old.startsWith("file:")) storage.remove(old.slice(5));
      }
      if (
        fields.kind === "report" &&
        !one(ctx.db, "SELECT 1 FROM messages WHERE id=?", key) &&
        one(ctx.db, "SELECT 1 FROM proposals WHERE item_id=? AND state='open'", this.item)
      )
        this.trailing.add(key);
      this.write(ctx, this.trailing.has(key) ? { ...fields, kind: "work_log" } : fields, key);
    }
    this.shots.clear();
    if (this.changes) this.saveChange(ctx);
    if (this.plan) this.save(ctx, this.plan);
    if (this.plan || [...this.dirty.values()].some((m) => m.work?.kind !== "agents"))
      reindex(ctx.db, this.item);
    this.dirty.clear();
    this.plan = undefined;
    if (finished) {
      this.running.clear();
      this.compacting.clear();
      this.doing = null;
    }
    setDoing(ctx, this.run, this.item, this.doing);
  }
}
