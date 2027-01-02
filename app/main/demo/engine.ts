import { Doing, Message, type ModelChoice, type AskTurn } from "@shared/model/item";
import { messageFromRow, stopAgents } from "../db/items";
import { all, id, insert, one, json, run, update, type Db } from "../db";
import { getSettings } from "../db/settings";
import { reindex } from "../db/search";
import { writeMessage, notifyTurn } from "../ops/messages";
import type { Context } from "../ops/context";
import { answerFor, nextActivity } from "./content";

const entry = Message.pick({
  kind: true,
  body: true,
  engine: true,
  model: true,
  trust: true,
  work: true,
  command: true
}).extend({
  id: Message.shape.id.optional(),
  image: Message.shape.image.default(null),
  doing: Doing.nullable().default(null)
});
type Line = Pick<Message, "kind" | "body"> &
  Partial<Pick<Message, "work" | "command" | "image" | "id">> & { doing?: Doing };
const interval = 2600;
function drawing(): Line[] {
  // 開き直しても作成中の1通を特定できるよう、完成の予定にも同じIDを残す。
  const image = {
    id: id("msg"),
    kind: "work_log",
    body: null,
    work: { kind: "made_image", count: 1 }
  } as const;
  const name = "画像";
  return [
    { kind: "report", body: "まずは1枚、描いてみます。" },
    { ...image, image: { name, src: null }, doing: { kind: "drawing", text: name } },
    { ...image, image: { name, src: "demo:0" } },
    {
      kind: "report",
      body: "1枚できました。色ちがいも試しています。",
      doing: { kind: "note", text: "色を変えて、見くらべています" }
    }
  ];
}
const work: Line[] = [
  {
    kind: "report",
    body: "頼まれたことを読んで、関係するところを探しています。",
    doing: { kind: "reading", text: "src/search.ts" }
  },
  {
    kind: "work_log",
    body: "Read 6 files",
    work: { kind: "read_files", count: 6 },
    doing: { kind: "searching", text: "変更が必要な箇所" }
  },
  {
    kind: "report",
    body: "直すところが分かりました。まず小さく変えて、動きを確かめます。",
    doing: { kind: "changing", text: "src/search.ts" }
  },
  {
    kind: "work_log",
    body: "Changed 2 files",
    work: { kind: "changed_files", count: 2 },
    doing: { kind: "running", text: "npm test" }
  },
  {
    kind: "command",
    body: "npm test",
    doing: { kind: "note", text: "テストの結果を確認しています" },
    command: {
      line: "npm test",
      summary: "20 passed",
      exit_code: 0,
      output: [
        "> memo-app@0.4.0 test",
        "> vitest run",
        "",
        " ✓ src/search.test.ts (8)",
        " ✓ src/sync.test.ts (12)",
        "",
        " Test Files  2 passed (2)",
        "      Tests  20 passed (20)",
        "   Duration  1.84s"
      ].join("\n")
    }
  },
  { kind: "report", body: "変えたところを確かめています。終わったら、まとめて知らせます。" }
];
interface Request {
  context?: Context;
  runId: string;
  choice: ModelChoice;
  message: Message;
  now: number;
}
export interface EnginePort {
  start(request: Request): void;
  prompt(request: Request): void;
  cancel(runId: string, now: number): void;
  resume(runId: string, now: number): void;
  ask(item: string, turn: AskTurn, choice: ModelChoice, now: number, retry?: boolean): void;
  stopAsk?(key: string): string;
  stream(ctx: Context): void;
}
export function setDoing({ db, events }: Context, runId: string, item_id: string, doing: Doing | null) {
  const value = doing && JSON.stringify(doing);
  if (
    run(db, "UPDATE runs SET doing=? WHERE id=? AND state='working' AND doing IS NOT ?", value, runId, value)
      .changes
  )
    events.push({ type: "run.doing", item_id, doing });
}
export function demoEngine(db: Db, random = Math.random, started = Date.now()): EnginePort {
  let next = started + interval;
  function queue({ runId, choice, now, message }: Request, lines: Line[], headDelay: number) {
    const last = one(db, "SELECT max(due_at) due FROM demo_messages WHERE run_id=?", runId);
    let due = Math.max(now, Number(last?.due ?? now));
    // 見出しだけが出る段階は、本文のない報告にする。
    const head: Line = { kind: "report", body: null };
    const script = /画像|絵|イラスト|ロゴ|バナー|image|logo|illustration|banner/i.test(message.body ?? "")
      ? drawing()
      : [head, ...lines];
    script.forEach((line, i) => {
      due += i === 0 ? headDelay : i === 1 ? 1500 : line.image?.src ? interval : 1300;
      insert(db, "demo_messages", {
        run_id: runId,
        due_at: due,
        message: {
          engine: choice.engine,
          model: choice.model,
          trust: "local_workspace",
          work: null,
          command: null,
          ...line
        }
      });
    });
  }
  return {
    start(request) {
      queue(request, work, 500);
    },
    prompt(request) {
      queue(request, [{ kind: "report", body: "わかりました。いまの作業に入れて進めます。" }], 900);
    },
    cancel(runId, now) {
      stopAgents(db, runId, now);
      run(db, "UPDATE demo_messages SET due_at=due_at-? WHERE run_id=?", now, runId);
    },
    resume(runId, now) {
      run(db, "UPDATE demo_messages SET due_at=due_at+? WHERE run_id=?", now, runId);
    },
    ask(item, turn, choice, now) {
      const extra = ["high", "max", "xhigh"].includes(choice.effort) ? 700 : 0;
      const delay = Math.floor((1700 + random() * 800 + extra) * (choice.speed === "fast" ? 0.6 : 1));
      insert(db, "demo_answers", { turn_id: turn.id, due_at: now + delay, answer: answerFor(item, turn) });
    },
    stream(ctx) {
      const { now } = ctx;
      if (now >= next) {
        next = now + interval;
        for (const row of all(
          db,
          `SELECT r.id,r.item_id,json_extract(r.doing,'$.text') current_text
          FROM runs r JOIN items i ON i.id=r.item_id
          WHERE r.state='working' AND i.work_state='working' AND i.state='in_progress' AND i.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM demo_messages q WHERE q.run_id=r.id)`
        )) {
          const item = String(row.item_id);
          const doing = nextActivity(item, String(row.current_text));
          if (doing) setDoing(ctx, String(row.id), item, doing);
        }
      }
      const hold = getSettings(db).show_work === "when_done";
      // 停止中の行には残り時間を入れているため、作業中と順番待ちへの返信だけを時刻と比べる。
      const due = all(
        db,
        `SELECT q.rowid,q.run_id,q.message,r.item_id,r.trust FROM demo_messages q JOIN runs r ON r.id=q.run_id JOIN items i ON i.id=r.item_id
        WHERE r.state IN ('working','queued') AND i.work_state=r.state AND i.deleted_at IS NULL AND q.due_at<=?
        AND (?=0 OR NOT EXISTS (SELECT 1 FROM demo_messages tail WHERE tail.run_id=q.run_id AND tail.due_at>?))
        ORDER BY q.due_at,q.rowid`,
        now,
        Number(hold),
        now
      );
      const dirty = new Set<string>();
      for (const row of due) {
        const item = String(row.item_id);
        const { doing, ...message } = entry.parse(json(row.message));
        if (message.id && message.image?.src) {
          const saved = one(
            db,
            "UPDATE messages SET image=? WHERE id=? AND item_id=? RETURNING *",
            JSON.stringify(message.image),
            message.id,
            item
          );
          if (saved)
            ctx.events.push({ type: "thread.message", item_id: item, message: messageFromRow(saved) });
        } else
          writeMessage(ctx, item, {
            ...message,
            author_kind: "agent",
            trust: row.trust === "external_untrusted" ? "external_untrusted" : "local_workspace"
          });
        setDoing(ctx, String(row.run_id), item, doing);
        run(db, "DELETE FROM demo_messages WHERE rowid=?", row.rowid!);
        dirty.add(item);
      }
      for (const item of dirty) reindex(db, item);
      for (const row of all(
        db,
        `SELECT a.* FROM demo_answers a JOIN ask_turns t ON t.id=a.turn_id JOIN items i ON i.id=t.item_id
        WHERE a.due_at<=? AND t.state='answering' AND i.deleted_at IS NULL ORDER BY a.due_at,a.rowid`,
        now
      )) {
        const key = String(row.turn_id);
        update(db, "ask_turns", key, { state: "done", answer: row.answer });
        run(db, "DELETE FROM demo_answers WHERE turn_id=?", key);
        notifyTurn(ctx, key);
      }
    }
  };
}
