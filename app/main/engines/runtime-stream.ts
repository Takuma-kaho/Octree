import { display } from "../files/display";
import type { ArtifactContent } from "@shared/model/artifact";
import type { Doing, Message, ModelChoice } from "@shared/model/item";
import { all, id, insert, one, run, update, type Db } from "../db";
import { artifact, messageFromRow } from "../db/items";
import { reindex } from "../db/search";
import { setDoing } from "../demo/engine";
import { writeMessage } from "../ops/messages";
import { required, type Context } from "../ops/context";
import { encodedLimit, screenshotLimit } from "./events";
import { imageType } from "../files/storage";
import { services } from "../ops/services";
import type { BrowserAction, EngineEvent, FolderChanges, ToolCall } from "./types";

type Change = Extract<ArtifactContent, { kind: "code_change" }>;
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
export class Stream {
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
      // 許可をまたいだ操作も、判断後のスレッドに残す。
      update(db, "messages", key, fields.work?.kind === "used_browser" ? { ...fields, at: ctx.now } : fields);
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
    const key = ["code_change", "report"].includes(data.kind) ? this.run + "_" + data.kind : id("art");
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
  folderChange(ctx: Context, result: FolderChanges, live: boolean) {
    this.touched = result.touched;
    update(ctx.db, "runs", this.run, { base: result.base });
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
    const key = this.run + "_code_change";
    const row = one(db, "SELECT * FROM artifacts WHERE id=?", key);
    if (row) {
      const prior = JSON.parse(String(row.data)) as Change;
      change.pull_request = prior.pull_request;
      if (change.files.length && JSON.stringify(change) === row.data) return;
      // 送ったコメントやピンの参照先だけは、その時点の内容で残す。
      const refs = all(
        db,
        `SELECT m.id,c.key FROM messages m,json_each(m.comments) c
        WHERE m.item_id=? AND json_extract(c.value,'$.artifact_id')=?`,
        this.item,
        key
      );
      if (refs.length || one(db, "SELECT 1 FROM pins WHERE artifact_id=?", key)) {
        const copy = id("art");
        insert(db, "artifacts", { ...row, id: copy });
        run(db, "UPDATE pins SET artifact_id=? WHERE artifact_id=?", copy, key);
        for (const ref of refs)
          run(
            db,
            "UPDATE messages SET comments=json_set(comments,?,?) WHERE id=?",
            "$[" + Number(ref.key) + "].artifact_id",
            copy,
            ref.id!
          );
        update(db, "artifacts", key, { message_id: null });
      }
    }
    if (change.files.length) this.save(ctx, change);
    else if (row) {
      run(db, "DELETE FROM artifacts WHERE id=?", key);
      ctx.events.push({ type: "item.detail_changed", item_id: this.item });
    }
  }
  attachChange(db: Db, message: string) {
    if (this.touched) update(db, "artifacts", this.run + "_code_change", { message_id: message });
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
  asked(tool: string | undefined) {
    if (tool) this.running.delete(tool);
    this.compacting.clear();
    this.doing = this.currentTool();
  }
  private known(tool: string) {
    return this.running.has(tool) || this.tools.has(tool) || this.browsers.has(tool);
  }
  private currentTool(): Doing | null {
    if (this.compacting.size) return { kind: "compacting", text: null };
    const tools = [...this.running.values()];
    return tools.findLast((tool) => tool.text) ?? tools.at(-1) ?? null;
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
  add(db: Db, event: Extract<EngineEvent, { type: "text" | "tool" | "plan" | "compaction" }>) {
    if (event.type === "compaction") return this.compact(event.id, event.status);
    // 新しい文や道具が来たら、要約はもう終わっている（終わりの知らせが来ないことがある）
    if (event.type !== "tool" || !this.known(event.tool.id)) this.compacting.clear();
    if (event.type === "tool") {
      // 更新された作業は末尾に入れ直す。終わった作業は取り除くだけ。
      this.running.delete(event.tool.id);
      if (event.tool.browser) return this.browse(event.tool, event.tool.browser);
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
    if (t.status === "running") this.running.set(t.id, { kind, text: target && show(target) });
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
    for (const diff of t.diffs) {
      if (diff.old_text !== diff.new_text) this.touched = true;
      if (!this.changes) {
        const saved = one(db, "SELECT * FROM artifacts WHERE id=?", this.run + "_code_change");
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
    if (this.dirty.size || this.plan) reindex(ctx.db, this.item);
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
