import { all, id, insert, json, one, run, update, type Db, type Row } from "../../db";
import { currentRun } from "../../db/items";
import { changed, Failure, required, type Context } from "../../ops/context";
import { decide } from "../../ops/decisions";
import { writeMessage } from "../../ops/messages";
import { account, delay } from "../accounts";
import { RateLimited, type Connector } from "../types";
import { inspectPull, type Report } from "./checks";
import { linkPull, setChange } from "../../ops/code-change";

const watching = `SELECT p.*,c.secret_ref,i.state_changed_at FROM pulls p JOIN items i ON p.id=i.id
 JOIN connectors c ON c.id=p.connector_id JOIN connector_scopes s ON s.connector_id=c.id AND s.remote_id=p.repo
 WHERE c.enabled AND c.agents_allowed AND c.state='connected' AND s.selected AND i.deleted_at IS NULL
 AND p.state NOT IN ('merged','closed') AND
 ((i.state='in_progress' AND i.work_state='queued' AND p.state='checking') OR
 (i.state='needs_decision' AND EXISTS(SELECT 1 FROM proposals WHERE id=p.proposal_id AND state='open')))`;

const checksOf = (r: Report) => ({
  kind: "test_result",
  summary: r.passed + " / " + r.total + " passed",
  rows: r.rows
});
const questionOf = (p: Row) => (json(p.details) as Partial<Report> | null)?.question;
const waiting = "i.state='in_progress' AND i.work_state='queued' AND i.deleted_at IS NULL";
// このアカウントでは、もう見に行けない（切った、止めた、エージェントに使わせない、範囲から外した）。
// 鍵の期限切れは、つなぎ直せば続けられるので入れない
const barred = `NOT EXISTS(SELECT 1 FROM connectors c JOIN connector_scopes s ON s.connector_id=c.id
 WHERE c.id=p.connector_id AND s.remote_id=p.repo AND s.selected AND c.enabled AND c.agents_allowed
 AND c.state!='disconnected')`;
// 待っていた案件は、気づかれないまま残さずに本人へ戻す。あとでつなぎ直しても、勝手にはマージしない
function giveUp(ctx: Context) {
  const { db, now } = ctx;
  run(db, `UPDATE pulls AS p SET auto_merge=0 WHERE auto_merge AND ${barred}`);
  for (const row of all(
    db,
    `SELECT p.id FROM pulls p JOIN items i ON i.id=p.id WHERE p.state='checking' AND ${waiting} AND ${barred}`
  )) {
    const item_id = String(row.id);
    const choice = currentRun(db, item_id)?.choice;
    const message = writeMessage(ctx, item_id, {
      engine: choice?.engine ?? null,
      model: choice?.model ?? null,
      author_kind: "agent",
      kind: "question",
      headline: LOST,
      body: null,
      trust: "local_workspace"
    });
    update(db, "items", item_id, {
      state: "needs_decision",
      work_state: null,
      prep: "none",
      reason: "review_needed",
      ai_line: LOST,
      unread: true,
      current_from_seq: message.seq,
      state_changed_at: now
    });
    changed(ctx, item_id, true);
  }
}
const LOST = "GitHub isn’t connected, so this pull request isn’t being watched";

function ask(ctx: Context, p: Row, r: Report, auto: boolean) {
  const { db, now } = ctx;
  const item_id = String(p.id);
  const question = required(r.question);
  const { engine, model } = required(currentRun(db, item_id)).choice;
  const message = writeMessage(ctx, item_id, {
    engine,
    model,
    author_kind: "agent",
    kind: "question",
    headline: question,
    body: null,
    trust: "external_untrusted"
  });
  const proposal_id = id("prp"),
    option_id = id("opt");
  insert(db, "proposals", { id: proposal_id, item_id, question, state: "open", created_at: now });
  insert(db, "options", {
    id: option_id,
    proposal_id,
    seq: 1,
    connector_id: p.connector_id,
    recommended: true,
    ...(r.fix
      ? {
          label: "Fix it",
          pull_action: "fix",
          result_text: "Working",
          next_kind: "continue_work",
          next_state: "in_progress"
        }
      : { label: "Merge", result_text: "Merged", next_kind: "merge", next_state: "done" })
  });
  const artifact = { item_id, message_id: message.id, trust: "external_untrusted" };
  if (r.total)
    insert(db, "artifacts", {
      ...artifact,
      id: id("art"),
      name: "Checks",
      kind: "test_result",
      data: checksOf(r)
    });
  for (const line of r.errors)
    insert(db, "artifacts", {
      ...artifact,
      id: id("art"),
      name: "",
      kind: "error",
      data: { kind: "error", line, note: "" }
    });
  run(
    db,
    "UPDATE artifacts SET message_id=? WHERE id=(SELECT id||'_code_change' FROM runs WHERE item_id=? ORDER BY rowid DESC LIMIT 1)",
    message.id,
    item_id
  );
  update(db, "pulls", item_id, { proposal_id, auto_merge: false });
  update(db, "items", item_id, {
    state: "needs_decision",
    work_state: null,
    prep: "proposed",
    reason: "decision_needed",
    ai_line: question,
    unread: true,
    // 質問に答えた回のあとなら、その答えから。前の問いを替えるときは、新しい問いだけ
    current_from_seq: p.proposal_id
      ? message.seq
      : Math.min(Number(one(db, "SELECT current_from_seq n FROM items WHERE id=?", item_id)?.n), message.seq),
    state_changed_at: now
  });
  // この版を自動で取り込む、と先に本人が選んでいた。照合・取り消し・失敗時の復元も手動と共通
  if (auto)
    decide(
      { ...ctx, caller: { actor: "user" } },
      { name: "decide", input: { item_id, option_id, draft_body: null } }
    );
  else changed(ctx, item_id, true);
}
function apply(ctx: Context, p: Row, r: Report) {
  const { db, now } = ctx;
  const item = String(p.id);
  const moved = p.head !== r.head || p.branch !== r.branch || p.base !== r.base;
  const auto = !!p.auto_merge && !moved;
  const { change, ...report } = r,
    details = r.question ? report : {};
  update(db, "pulls", item, {
    checked_at: now,
    head: r.head,
    base: r.base,
    branch: r.branch,
    state: r.state,
    auto_merge: auto && r.state === "checking",
    passed: r.passed,
    total: r.total,
    details,
    ...(moved ? { pushed_at: now } : {})
  });
  const work = currentRun(db, item);
  if (change && work) setChange(ctx, { item, run: work.id, trust: "external_untrusted" }, change);
  if (
    !moved &&
    p.state === r.state &&
    p.passed === r.passed &&
    p.total === r.total &&
    p.details === JSON.stringify(details)
  )
    return;
  if (moved || p.state !== r.state) linkPull(db, item);
  // 残りのチェックが進んだだけで、問いは同じ。聞き直さず、数だけ新しくする
  if (!moved && p.proposal_id && r.question && r.question === questionOf(p)) {
    run(
      db,
      `UPDATE artifacts SET data=? WHERE item_id=? AND kind='test_result' AND name='Checks'
       AND message_id=(SELECT id FROM messages WHERE item_id=? AND headline=? ORDER BY seq DESC LIMIT 1)`,
      JSON.stringify(checksOf(r)),
      item,
      item,
      r.question
    );
    return changed(ctx, item, true);
  }
  if (p.proposal_id)
    run(db, "UPDATE proposals SET state='replaced' WHERE id=? AND state='open'", p.proposal_id);
  if (r.question) return ask(ctx, p, r, auto && !!r.ready);
  if (r.state === "checking") {
    if (p.proposal_id) {
      update(db, "pulls", item, { proposal_id: null });
      update(db, "items", item, {
        current_from_seq: Number(one(db, "SELECT max(seq) n FROM messages WHERE item_id=?", item)?.n) + 1,
        state: "in_progress",
        work_state: "queued",
        ai_line: null,
        prep: "none",
        unread: false,
        state_changed_at: now
      });
    }
  } else {
    // 次に変えるものは、新しい変更として数えはじめる
    run(db, "UPDATE runs SET base=NULL WHERE item_id=?", item);
    update(db, "items", item, {
      state: "done",
      work_state: null,
      unread: false,
      outcome: "marked_done",
      state_changed_at: now,
      ai_line: r.state === "merged" ? "Closed: the PR was merged" : "Closed: the PR was closed"
    });
  }
  changed(ctx, item, !!p.proposal_id || moved);
}

export function pullWatcher(
  db: Db,
  github: Connector,
  clock: () => number,
  write: (fn: (ctx: Context) => void) => void,
  expired: (ctx: Context, connector_id: string) => void,
  closed: () => boolean
) {
  let running = false;
  const retries = new Map<string, { attempts: number; until: number }>();
  const limited = new Map<string, number>();
  run(db, "UPDATE pulls SET checked_at=NULL WHERE state='checking'");
  async function poll() {
    if (!github.githubApi || running) return;
    running = true;
    try {
      if (
        one(
          db,
          `SELECT 1 FROM pulls p JOIN items i ON i.id=p.id
           WHERE (p.auto_merge OR (p.state='checking' AND ${waiting})) AND ${barred}`
        )
      )
        write(giveUp);
      const due = all(
        db,
        watching +
          " AND (p.checked_at IS NULL OR p.checked_at+CASE WHEN p.state='checking' THEN 60000 ELSE 600000 END<=?)",
        clock()
      );
      for (const row of due) {
        if (closed()) return;
        const item = String(row.id),
          key = String(row.connector_id);
        // 送り直した・つなぎ直したときは、前の失敗で待たせない
        const turn = [item, row.pushed_at, row.secret_ref].join(" ");
        const retry = retries.get(turn);
        if (Math.max(retry?.until ?? 0, limited.get(key) ?? 0) > clock()) continue;
        // 通信中に止めた、返信した、別の版を送った案件には、古い結果を使わない
        const fresh = () =>
          one(
            db,
            watching +
              " AND p.id=? AND p.head=? AND p.pushed_at=? AND c.secret_ref IS ? AND i.state_changed_at=? AND p.proposal_id IS ?",
            item,
            row.head!,
            row.pushed_at!,
            row.secret_ref!,
            row.state_changed_at!,
            row.proposal_id!
          );
        if (!fresh()) continue;
        try {
          const api = await github.githubApi(account(db, key).auth);
          const report = await inspectPull(
            api,
            String(row.repo),
            Number(row.number),
            String(row.head),
            clock() - Number(row.pushed_at),
            row.checked_at === null
          );
          if (closed()) return;
          const current = fresh();
          if (current) write((ctx) => apply(ctx, current, report));
          retries.delete(turn);
        } catch (error) {
          const attempts = (retry?.attempts ?? 0) + 1;
          const until = clock() + delay(attempts);
          retries.set(turn, { attempts, until });
          if (error instanceof Failure && error.code === "auth_expired" && !closed() && fresh())
            write((ctx) => expired(ctx, key));
          if (error instanceof RateLimited) limited.set(key, Math.max(until, error.until ?? 0));
        }
      }
    } finally {
      running = false;
    }
  }
  return () => void poll();
}
