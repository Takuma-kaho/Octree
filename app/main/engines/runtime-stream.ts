import { homedir } from "node:os";
import { relative } from "node:path";
import type { ArtifactContent } from "@shared/model/artifact";
import type { Doing, Message, ModelChoice } from "@shared/model/item";
import { id, insert, one, update, type Db } from "../db";
import { artifact, messageFromRow } from "../db/items";
import { reindex } from "../db/search";
import { setDoing } from "../demo/engine";
import { writeMessage } from "../ops/messages";
import { required, type Context } from "../ops/context";
import type { EngineEvent, ToolCall } from "./types";

type Change = Extract<ArtifactContent, { kind: "code_change" }>;
type FileChange = Change["files"][number];
type Line = NonNullable<FileChange["hunk"]>["lines"][number];
type Fields = Pick<Message, "kind" | "body"> &
  Partial<Pick<Message, "work" | "command" | "headline" | "failed" | "label">>;

export function display(cwd: string, value: string) {
  return value
    .replaceAll(cwd + "/", "")
    .replaceAll(cwd, ".")
    .replaceAll(homedir() + "/", (relative(cwd, homedir()) || ".") + "/");
}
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
    hunk: {
      old_start: 1,
      new_start: 1,
      context: "",
      more: 0,
      lines: [
        ...part(before.slice(0, start), " "),
        ...part(before.slice(start, before.length - tail), "-"),
        ...part(after.slice(start, after.length - tail), "+"),
        ...part(after.slice(after.length - tail), " ")
      ]
    }
  };
}
export class Stream {
  private textId?: string;
  // いまの文の1通
  report?: string;
  private group?: { id: string; kind: ToolCall["kind"]; paths: Set<string> };
  private tools = new Map<string, string>();
  private dirty = new Map<string, Fields>();
  private changes?: Change;
  private plan?: ArtifactContent;
  private doing: Doing | null = null;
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
      update(db, "messages", key, fields);
      const message = messageFromRow(required(one(db, "SELECT * FROM messages WHERE id=?", key)));
      events.push({ type: "thread.message", item_id: this.item, message });
      return key;
    }
    writeMessage(ctx, this.item, {
      id: key,
      author_kind: "agent",
      trust: this.trust(db),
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
  add(db: Db, event: Extract<EngineEvent, { type: "text" | "tool" | "plan" }>) {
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
    this.doing = t.status === "running" ? { kind, text: target && show(target) } : null;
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
        prior?.hunk?.lines.filter((l) => l.sign !== "+").map((l) => l.text) ?? lines(diff.old_text).map(show);
      const file = fileChange(path, before, lines(diff.new_text).map(show));
      change.files = change.files.filter((f) => f.path !== path);
      if (file.added || file.removed) change.files.push(file);
      change.added += file.added - (prior?.added ?? 0);
      change.removed += file.removed - (prior?.removed ?? 0);
    }
  }
  flush(ctx: Context, finished = false) {
    for (const [key, fields] of this.dirty) this.write(ctx, fields, key);
    if (this.changes) this.save(ctx, this.changes);
    if (this.plan) this.save(ctx, this.plan);
    if (this.dirty.size || this.changes || this.plan) reindex(ctx.db, this.item);
    this.dirty.clear();
    this.changes = undefined;
    this.plan = undefined;
    setDoing(ctx, this.run, this.item, finished ? null : this.doing);
  }
}
