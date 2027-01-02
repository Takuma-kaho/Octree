import { createHash } from "node:crypto";
import { effortsOf, limitsOf } from "@shared/engines";
import { agentConnectors } from "../connectors/lookup";
import { copyCleanup } from "./copies";
import { bindFolder } from "../files/artifacts";
import { checkScratch } from "../files/scratch";
import { consultations } from "./runtime-ask";
import { isAbsolute, basename } from "node:path";
import type { OctreeEvent } from "@shared/events";
import type { EnginePort } from "../demo/engine";
import {
  afterTransaction,
  all,
  id,
  insert,
  json,
  one,
  run,
  transaction,
  update,
  type Db,
  type Row
} from "../db";
import { currentRun } from "../db/items";
import { complete, enqueue } from "../db/effects";
import { getSettings } from "../db/settings";
import { publish } from "../events";
import { changed, Failure, required, type Context } from "../ops/context";
import { resume as resumeRun, stopSends } from "../ops/threads";
import { available, fallback } from "../ops/providers";
import type { EngineEvent, EngineHost, Gateway, Workspaces } from "./types";
import { Stream } from "./runtime-stream";
import { finish, pause, permission, withdraw, type PermissionEvent } from "./runtime-decisions";
import { instructions, parts, permitted, servers, taskSchema, type Task } from "./runtime-prompt";

export interface LiveOptions {
  outside?: import("../connectors/types").Outside;
  secrets?: import("./mcp-config").Secrets;
  host: EngineHost;
  gateway: Gateway;
  workspaces: Workspaces;
}
interface Folder {
  start: string;
  base: string;
  dirty: boolean;
  next: number;
  reading?: Promise<void>;
  ending?: boolean;
}
interface Turn {
  folder?: Folder;
  // Git で数えている作業。この回だけ読めなくても、エンジンの差分とは混ぜない
  tracked: boolean;
  stream: Stream;
  waiting?: { key: string; token: string };
  permissions: PermissionEvent[];
  records: Extract<EngineEvent, { type: "text" | "tool" | "plan" | "compaction" }>[];
  flushed: number;
}
const unavailable = "Check the engine and sign in, then reply to try again.";
const missing = "Check the project folder, then reply to try again.";
const failed = "The engine stopped. Reply to try again.";
function reason(code: unknown, fallback = failed) {
  if (code === "folder") return missing;
  if (code === "auth_expired" || code === "agent_unavailable" || code === "not_connected") return unavailable;
  if (code === "timeout") return "The engine timed out. Reply to try again.";
  if (code === "rate_limited" || code === "usage_exhausted")
    return "Usage limit reached. Try again later or choose another engine.";
  return fallback;
}
const pending =
  "SELECT 1 FROM effect_outbox WHERE run_id=? AND status='pending' AND kind IN ('prompt_engine','answer_request')";
// 閉じたときに動いていた作業の印
const REOPEN = "reopen";
export function createRuntime(
  db: Db,
  { host, gateway, workspaces }: LiveOptions,
  clock: () => number,
  emit?: (event: OctreeEvent) => void
) {
  const turns = new Map<string, Turn>();
  const sessions = new Map<string, { config: string; idle: number }>();
  const jobs = new Map<string, Promise<void>>();
  const stopping = new Map<string, Promise<void>>();
  let closed = false;
  function write(fn: (ctx: Context) => void) {
    const ctx: Context = {
      db,
      now: clock(),
      caller: { actor: "system" },
      route: { result: "allow" },
      opId: id("op"),
      events: []
    };
    transaction(db, () => fn(ctx));
    publish(ctx.events, emit);
  }
  function record(ctx: Context, key: string, event_type: string, payload: object) {
    // 画面は案件のファイルだけに残す。過去の画像を履歴に複製しない。
    const data = JSON.stringify(payload, (name, value: unknown) =>
      name === "screenshot" ? undefined : value
    );
    insert(db, "run_events", { run_id: key, event_type, payload: data, at: ctx.now });
  }
  function stop(key: string, cancel = true) {
    const existing = stopping.get(key);
    if (existing) return existing;
    turns.delete(key);
    sessions.delete(key);
    gateway.revoke(key);
    bindFolder(db, key);
    const done = (async () => {
      try {
        if (cancel) await host.cancel(key);
      } finally {
        await host.close(key);
      }
    })()
      .catch(() => {})
      .finally(() => stopping.delete(key));
    stopping.set(key, done);
    return done;
  }
  function flush(ctx: Context, t: Turn, end = false) {
    if (t.records.length) {
      record(ctx, t.stream.run, "updates", t.records);
      for (const event of t.records) t.stream.add(db, event);
    }
    t.records = [];
    if (end || getSettings(db).show_work !== "when_done") t.stream.flush(ctx, end);
    t.flushed = ctx.now;
  }
  function nextPermission(ctx: Context, t: Turn) {
    if (t.waiting) return;
    const e = t.permissions.shift();
    if (e) t.waiting = { key: permission(ctx, t.stream, e), token: e.permission_id };
  }
  const cleanup = copyCleanup(
    db,
    workspaces,
    clock,
    (key) =>
      closed || sessions.has(key) || jobs.has(key) || turns.has(key) || stopping.has(key) || asks.busy()
  );
  const asks = consultations(db, host, workspaces, write, reason, (path) => cleanup.wait(path));
  function refresh(t: Turn, folder: Folder) {
    const s = t.stream;
    folder.dirty = false;
    folder.next = clock() + 2000;
    folder.reading = (async () => {
      const result = await workspaces.changes!(s.cwd, folder.base, folder.start);
      if (!result || closed || !db.isOpen || turns.get(s.run) !== t) return;
      if (!one(db, "SELECT 1 FROM runs WHERE id=? AND state IN ('working','waiting_user')", s.run)) return;
      write((ctx) =>
        s.folderChange(ctx, result, getSettings(db).show_work !== "when_done", folder.base === folder.start)
      );
    })()
      .catch(() => {})
      .finally(() => {
        folder.reading = undefined;
      });
    return folder.reading;
  }
  // 終わりだけを待たせる。止めたり次の回が始まったりしたら、古い読み取りは捨てる。
  async function lastRead(t: Turn, folder: Folder, event: Extract<EngineEvent, { type: "ended" }>) {
    const key = t.stream.run;
    folder.ending = true;
    const current = () => !closed && db.isOpen && turns.get(key) === t;
    const read = async () => {
      if (folder.reading) await folder.reading;
      if (current()) await refresh(t, folder);
    };
    let timer: NodeJS.Timeout;
    await Promise.race([
      read(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 5000);
      })
    ]);
    clearTimeout(timer!);
    if (current()) receive(key, event, t);
  }
  function receive(key: string, e: EngineEvent, ready?: Turn) {
    if (closed || asks.receive(key, e)) return;
    const row = one(db, "SELECT state FROM runs WHERE id=?", key);
    if (!row) return;
    const t = turns.get(key);
    if (!t || row.state === "stopped" || row.state === "cancelled") {
      write((ctx) => record(ctx, key, e.type, e));
      return;
    }
    const s = t.stream;
    if (t.folder?.ending && !ready) return;
    if (e.type === "ended" && t.folder && !ready) {
      write((ctx) => {
        flush(ctx, t, true);
        // もう答えを待っていない。最後の読み取りのあいだに、答えさせない
        t.permissions = [];
        if (t.waiting) withdraw(ctx, s, t.waiting.key);
        t.waiting = undefined;
      });
      void lastRead(t, t.folder, e);
      return;
    }
    if (e.type === "tool" && t.tracked) {
      if (
        t.folder &&
        e.tool.status !== "running" &&
        (e.tool.kind === "edit" || e.tool.kind === "execute" || e.tool.command)
      )
        t.folder.dirty = true;
      if (e.tool.diffs.length) e = { type: "tool", tool: { ...e.tool, diffs: [] } };
    }
    if (e.type === "text" || e.type === "plan" || e.type === "tool" || e.type === "compaction") {
      const last = t.records.at(-1);
      if (e.type === "text" && last?.type === "text" && e.message_id === last.message_id) last.text += e.text;
      else if (e.type === "tool" && e.tool.command) {
        const command = e.tool.command;
        t.records.push({
          type: "tool",
          tool: {
            ...e.tool,
            command: { ...command, output: command.output.split("\n").slice(-2000).join("\n") }
          }
        });
      } else t.records.push({ ...e });
      return;
    }
    write((ctx) => {
      flush(ctx, t, e.type === "ended");
      record(ctx, key, e.type, e);
      if (e.type === "permission") {
        if (
          t.waiting?.token === e.permission_id ||
          t.permissions.some((p) => p.permission_id === e.permission_id)
        )
          return;
        t.permissions.push(e);
        if (!t.waiting) nextPermission(ctx, t);
      } else if (e.type === "permission_withdrawn") {
        t.permissions = t.permissions.filter((v) => v.permission_id !== e.permission_id);
        if (t.waiting?.token === e.permission_id) {
          withdraw(ctx, s, t.waiting.key);
          t.waiting = undefined;
          nextPermission(ctx, t);
        }
      } else {
        if (t.waiting) withdraw(ctx, s, t.waiting.key);
        turns.delete(key);
        const session = sessions.get(key);
        if (session) session.idle = ctx.now;
        if (e.reason === "cancelled") {
          pause(ctx, key);
          changed(ctx, s.item, true);
          afterTransaction(db, (ok) => {
            if (ok) void stop(key, false);
          });
        } else if (e.reason === "failed") {
          finish(ctx, s, { code: e.error, resets_at: e.resets_at ?? null });
          afterTransaction(db, (ok) => {
            if (ok) void stop(key, false);
          });
        } else if (!one(db, pending, key)) {
          if (one(db, "SELECT 1 FROM items WHERE id=? AND state IN ('hidden','done')", s.item))
            update(db, "runs", key, { state: "succeeded", ended_at: ctx.now, doing: null });
          else finish(ctx, s, null);
        }
      }
    });
  }
  const unlisten = host.listen(receive);
  // エンジンに渡す前に止まった依頼は、そのまま（本文・添付・頼んだ人ごと）渡し直す
  function requeue(key: string, now: number) {
    run(
      db,
      `UPDATE effect_outbox SET status='pending',last_error=NULL,lease_owner=NULL,completed_at=NULL,available_at=?
        WHERE run_id=? AND kind='prompt_engine' AND status='cancelled' AND last_error='interrupted'`,
      now,
      key
    );
  }
  function queue(
    op: NonNullable<Task["op"]>,
    { context, runId, choice, message, now }: Parameters<EnginePort["start"]>[0]
  ) {
    const item_id = String(required(one(db, "SELECT item_id FROM runs WHERE id=?", runId)).item_id);
    const actor = context?.caller;
    const caller = actor && "id" in actor ? { actor: actor.actor, id: actor.id } : undefined;
    requeue(runId, now);
    enqueue(
      db,
      context?.opId ?? id("op"),
      now,
      "prompt_engine",
      { op, item_id, message_id: message.id, choice, caller },
      now,
      runId
    );
  }
  // 引き受け済みの依頼は、時間がたっても別の担当に渡さない。
  function claim() {
    const tasks: Row[] = [];
    const taken = new Set<string>();
    for (const row of all(
      db,
      `SELECT e.*,r.state FROM effect_outbox e JOIN runs r ON r.id=e.run_id
      WHERE e.status='pending' AND e.kind IN ('prompt_engine','answer_request') AND r.state!='stopped'
      ORDER BY CASE WHEN json_extract(e.payload,'$.cancel') THEN 0 WHEN e.kind='answer_request' THEN 1 ELSE 2 END,e.rowid`
    )) {
      const key = String(row.run_id);
      if (jobs.has(key) || stopping.has(key) || taken.has(key)) continue;
      taken.add(key);
      if (Number(row.available_at) > clock()) continue;
      const parsed = taskSchema.safeParse(json(row.payload));
      if (!parsed.success) {
        update(db, "effect_outbox", String(row.id), {
          status: "failed",
          last_error: "invalid_request",
          completed_at: clock()
        });
        continue;
      }
      const p = parsed.data;
      if (!p.cancel && (row.state !== "working" || (turns.has(key) && !p.answer))) continue;
      const owner = id("worker");
      run(
        db,
        "UPDATE effect_outbox SET status='running',lease_owner=?,attempts=attempts+1 WHERE id=?",
        owner,
        row.id!
      );
      tasks.push({ ...row, lease_owner: owner });
      if (tasks.length === 50) break;
    }
    return tasks;
  }
  async function dispatch(row: Row) {
    const key = String(row.run_id),
      effect = String(row.id),
      owner = String(row.lease_owner);
    const p = taskSchema.parse(json(row.payload));
    function valid() {
      return (
        !closed &&
        !!one(
          db,
          "SELECT 1 FROM effect_outbox WHERE id=? AND status='running' AND lease_owner=?",
          effect,
          owner
        )
      );
    }
    function result(ctx: Context, status: "succeeded" | "failed" | "cancelled") {
      if (complete(db, effect, owner, status, ctx.now))
        record(ctx, key, String(row.kind), { effect, status });
    }
    const session = currentRun(db, p.item_id);
    if (!session || session.id !== key) {
      write((ctx) => result(ctx, "cancelled"));
      return;
    }
    const choice = { ...(p.choice ?? session.choice) };
    let folder: string | undefined;
    let projectFolder = false;
    try {
      const current = turns.get(key);
      if (!valid()) return;
      if (p.cancel) {
        await stop(key);
        if (valid() && row.state === "cancelled")
          run(
            db,
            "UPDATE effect_outbox SET status='cancelled',completed_at=? WHERE run_id=? AND kind='prompt_engine' AND status='pending' AND rowid<(SELECT rowid FROM effect_outbox WHERE id=?)",
            clock(),
            key,
            effect
          );
      } else if (p.answer && current) {
        if (!current.waiting || p.request_id !== current.waiting.key) {
          write((ctx) => result(ctx, "cancelled"));
          return;
        }
        const token = current.waiting.token;
        current.waiting = undefined;
        await host.answer(key, token, p.answer);
        if (valid() && turns.get(key) === current) write((ctx) => nextPermission(ctx, current));
      } else {
        // 使い切っていたら、新しく始める作業だけは、設定の代わりのモデルで始める
        const spare = fallback(db, key, choice, clock());
        if (spare) Object.assign(choice, spare);
        const provider = available(db, choice.engine, true, clock(), choice.model);
        // 初回の調査中やサインアウト中は、まだ選べるモデルがなかったことがある。
        if (!choice.model) choice.model = provider.models.find((m) => !m.hidden)?.name ?? "";
        const efforts = effortsOf(provider, choice.model);
        if (!efforts.includes(choice.effort)) choice.effort = efforts[0] ?? choice.effort;
        if (!permitted(db, p, choice)) throw Error();
        if (JSON.stringify(choice) !== JSON.stringify(session.choice)) {
          const { engine, ...settings } = choice;
          write((ctx) => {
            update(db, "runs", key, {
              ...settings,
              agent_id: provider.id,
              ...(engine !== session.choice.engine ? { session_id: null } : {})
            });
            update(db, "items", p.item_id, { agent_id: provider.id, source: engine });
            changed(ctx, p.item_id, true);
          });
        }
        const waiting = cleanup.wait(one(db, "SELECT copy_path FROM runs WHERE id=?", key)?.copy_path);
        if (waiting) await waiting;
        if (!valid()) return;
        const saved = required(
          one(
            db,
            `SELECT r.*,i.project_id,CASE WHEN i.project_id IS NULL THEN r.scratch_path ELSE coalesce(f.path,(SELECT path FROM project_folders WHERE project_id=i.project_id ORDER BY seq LIMIT 1)) END folder
          FROM runs r JOIN items i ON i.id=r.item_id LEFT JOIN project_folders f ON f.id=r.folder_id
          WHERE r.id=? AND i.deleted_at IS NULL`,
            key
          )
        );
        folder = String(saved.folder ?? "");
        projectFolder = !!saved.project_id;
        if (!projectFolder) checkScratch(folder);
        if (!saved.folder) throw Error();
        let cwd = await workspaces.resolve(String(saved.folder));
        if (!valid()) return;
        let rebuilt = false;
        if (typeof saved.copy_path === "string") {
          if (isAbsolute(saved.copy_path)) {
            folder = saved.copy_path;
            projectFolder = false;
            try {
              cwd = await workspaces.resolve(saved.copy_path);
            } catch (error) {
              if (!(await workspaces.copyMissing?.(saved.copy_path))) throw error;
              rebuilt = true;
            }
          }
          if (rebuilt || !isAbsolute(saved.copy_path)) {
            rebuilt ||= saved.copy_path.startsWith("rebuild/");
            const copyKey = rebuilt ? id("copy") : basename(saved.copy_path);
            let copy = null;
            try {
              // Git の管理下にないフォルダなら null。そのときは元のフォルダを使う
              copy = await workspaces.createCopy(cwd, copyKey);
            } catch (error) {
              // Git がない Mac でも始められる。ほかの失敗では、分けて作業する約束を破らずに止める
              if (!(error instanceof Failure) || error.code !== "not_connected") throw error;
            }
            if (!valid()) return;
            if (rebuilt && !copy) throw Error("folder");
            update(db, "runs", key, { copy_path: copy?.path ?? null });
            if (copy) cwd = copy.path;
            write((ctx) => changed(ctx, p.item_id, true));
          }
        }
        if (!valid()) return;
        folder = undefined;
        let lost = false;
        const mcp = servers(db, gateway.url),
          octree_calendar = agentConnectors(db).some((c) => c.service === "google_calendar"),
          config = JSON.stringify({ cwd, choice, mcp, octree_calendar });
        if (sessions.get(key)?.config !== config) {
          if (sessions.has(key)) await stop(key, false);
          if (!valid()) return;
          bindFolder(db, key, cwd);
          const token = gateway.issue(key);
          const opened = await host.open({
            ...choice,
            run_id: key,
            cwd,
            session_id: typeof saved.session_id === "string" ? saved.session_id : null,
            purpose: "work",
            instructions: instructions(db),
            octree_calendar,
            mcp: [
              { name: "octree", url: gateway.url, headers: { Authorization: "Bearer " + token } },
              ...servers(db, gateway.url, token)
            ]
          });
          if (!valid()) {
            await stop(key, false);
            return;
          }
          // エンジンの側に前の会話が残っていなかった。新しい会話に、これまでのやり取りを渡す
          lost = !!saved.session_id && !opened.resumed;
          sessions.set(key, { config, idle: clock() });
          update(db, "runs", key, { session_id: opened.session_id });
        }
        const stream = new Stream(key, p.item_id, choice, cwd);
        let folderDiff: Folder | undefined,
          tracked = false;
        if (workspaces.snapshot && workspaces.changes) {
          let start: string | null;
          try {
            start = await workspaces.snapshot(cwd);
          } catch {
            start = null;
          }
          if (!valid()) return;
          // 同じリポジトリ内の移動も、開き直したあとも、別の場所の差分を混ぜない。
          const location = createHash("sha256").update(cwd).digest("hex");
          const last = one(
            db,
            "SELECT json_extract(payload,'$.location') location FROM run_events WHERE run_id=? AND event_type='folder' ORDER BY seq DESC LIMIT 1",
            key
          );
          const reset = rebuilt || (!!last && last.location !== location);
          const base = !reset && typeof saved.base === "string" ? saved.base : start;
          tracked = !!base;
          if (start && base) folderDiff = { start, base, dirty: false, next: 0 };
          if (!last || reset || base !== saved.base)
            write((ctx) => {
              if (!last || reset) record(ctx, key, "folder", { location });
              if (reset) stream.resetChange(ctx);
              update(db, "runs", key, { base });
            });
        }
        available(db, choice.engine, true, clock(), choice.model);
        if (!permitted(db, p, choice)) throw Error();

        const input = parts(db, p, choice.engine, lost);
        if (rebuilt)
          input.unshift({
            type: "text",
            text: "The working copy was recreated from the current project folder, so recheck its contents before continuing."
          });
        stream.since = Number(one(db, "SELECT coalesce(max(seq),0) n FROM run_events")?.n);
        turns.set(key, {
          stream,
          folder: folderDiff,
          tracked,
          permissions: [],
          records: [],
          flushed: clock()
        });
        // ここから先は、エンジンが受け取ったかもしれない
        run(db, "UPDATE effect_outbox SET payload=json_set(payload,'$.handed',1) WHERE id=?", effect);
        await host.prompt(key, input);
      }
      if (valid()) write((ctx) => result(ctx, "succeeded"));
    } catch (cause) {
      if (!valid()) return;
      const code = cause instanceof Failure ? cause.code : cause instanceof Error ? cause.message : null;

      write((ctx) => {
        result(ctx, "failed");
        if (code === "usage_exhausted" || code === "rate_limited") {
          const limits = limitsOf(available(db, choice.engine, false), choice.model).filter(
            (u) => u.percent >= 100 && u.resets_at && u.resets_at > ctx.now
          );
          record(ctx, key, "ended", {
            type: "ended",
            reason: "failed",
            error: code,
            resets_at: Math.max(0, ...limits.map((u) => u.resets_at ?? 0)) || null
          });
        }
        const t = turns.get(key);
        if (t) flush(ctx, t, true);
        if (t?.waiting) withdraw(ctx, t.stream, t.waiting.key);
        finish(
          ctx,
          t?.stream ?? new Stream(key, p.item_id, choice, "."),
          folder === undefined ? { code } : { code, folder, projectFolder }
        );
      });
      await stop(key);
    }
  }
  function stream(ctx: Context) {
    asks.stream(ctx);
    for (const t of turns.values()) {
      if (t.records.length && ctx.now - t.flushed >= 250) flush(ctx, t);
      const f = t.folder;
      if (f?.dirty && !f.reading && !f.ending && ctx.now >= f.next) void refresh(t, f);
    }
  }
  // 閉じるとき（quitting）と、開いたとき。開いたときにまだ動いている印が残っていたら、前は落ちて終わっている
  // 止めた作業には、次に開いたらすぐ続ける予約を付ける。本人が止めたものには付けない
  function recover(quitting = false) {
    run(
      db,
      `UPDATE ask_turns SET state='stopped',compaction=nullif(compaction,'running')
       WHERE state='answering' AND format='markdown'`
    );
    write((ctx) => {
      const again = getSettings(db).continue_on_open;
      for (const row of all(
        db,
        "SELECT id,item_id FROM runs WHERE routine_target IS NULL AND state IN ('working','queued','waiting_user')"
      )) {
        const key = String(row.id);
        stopSends(ctx, key, String(row.item_id));
        pause(ctx, key);
        if (!quitting) record(ctx, key, "crashed", {});
        // 続けるたびに落ちるなら、くり返さずに止めておく
        const crashes = one(
          db,
          `SELECT count(*) n FROM run_events WHERE run_id=? AND event_type='crashed'
            AND seq>coalesce((SELECT max(seq) FROM run_events WHERE run_id=? AND event_type='ended'),0)`,
          key,
          key
        )?.n;
        if (again && Number(crashes) < 3) {
          // 利用上限の予約と区別する（すぐにまた上限になったとき、自動の再開をあきらめないように）
          update(db, "runs", key, { resume_at: ctx.now, waiting_for: REOPEN });
        }
      }
      run(
        db,
        "UPDATE effect_outbox SET status='cancelled',completed_at=? WHERE kind='prompt_engine' AND status='pending' AND json_extract(payload,'$.cancel')=1",
        ctx.now
      );
      run(
        db,
        "UPDATE effect_outbox SET status='cancelled',completed_at=? WHERE kind IN ('prompt_engine','answer_request') AND status='running'",
        ctx.now
      );
    });
  }
  return {
    start(request) {
      queue("start_thread", request);
    },
    prompt(request) {
      queue("reply_thread", request);
    },
    resume(key, now) {
      requeue(key, now);
      if (one(db, pending, key)) return;
      const item_id = required(one(db, "SELECT item_id FROM runs WHERE id=?", key)).item_id;
      enqueue(db, id("op"), now, "prompt_engine", { item_id, retry: true }, now, key);
    },
    cancel(key, now) {
      const t = turns.get(key);
      const ctx: Context = {
        db,
        now,
        events: [],
        opId: id("op"),
        caller: { actor: "system" },
        route: { result: "allow" }
      };
      if (t) flush(ctx, t, true);
      pause(ctx, key);
      afterTransaction(db, (ok) => {
        if (ok) void stop(key);
      });
    },
    ask: asks.ask,
    stopAsk: (key) => asks.stopAsk(key),
    stream,
    recover,
    tick() {
      if (closed) return;
      write((ctx) => {
        stream(ctx);
        for (const r of all(
          db,
          `SELECT r.id,r.item_id,r.waiting_for FROM runs r JOIN items i ON i.id=r.item_id
          WHERE r.resume_at<=? AND r.state='stopped' AND i.deleted_at IS NULL AND i.state='in_progress'`,
          ctx.now
        )) {
          const item = String(r.item_id);
          if (currentRun(db, item)?.id !== r.id) continue;
          resumeRun(ctx, item, String(r.id), r.waiting_for !== REOPEN);
          changed(ctx, item, true);
        }
      });
      for (const [key, session] of sessions) {
        if (!one(db, "SELECT 1 FROM runs WHERE id=?", key)) void stop(key);
        else if (!turns.has(key) && !jobs.has(key) && clock() - session.idle >= 600000) void stop(key, false);
      }
      cleanup.tick();
      for (const row of transaction(db, claim)) {
        const key = String(row.run_id);
        jobs.set(
          key,
          dispatch(row).finally(() => jobs.delete(key))
        );
      }
    },
    async close() {
      closed = true;
      unlisten();
      // 途中の読み取りが、一時フォルダを片づけるのを待つ
      const reading = Promise.allSettled([...turns.values()].flatMap((t) => t.folder?.reading ?? []));
      await Promise.race([reading, new Promise((done) => setTimeout(done, 1500))]);
      await cleanup.close();
      await asks.close();
      write((ctx) => {
        for (const t of turns.values()) flush(ctx, t, true);
      });
      recover(true);
      const keys = new Set([...sessions.keys(), ...jobs.keys()]);
      await Promise.allSettled([
        ...Array.from(keys, (key) => stop(key, turns.has(key) || jobs.has(key))),
        ...stopping.values(),
        ...jobs.values()
      ]);
      await Promise.allSettled([host.dispose(), gateway.close()]);
    }
  } satisfies EnginePort & { recover(quitting?: boolean): void; tick(): void; close(): Promise<void> };
}
