import { effortsOf, ranOut } from "@shared/engines";
import { SEND_UNDO_MS } from "@shared/model/connect";
import { destination } from "../connectors/sender";
import { conversation } from "../db/conversations";
import { Priority } from "@shared/codes";
import { holdsRepo, replaceFolder } from "./projects";
import { getSettings } from "../db/settings";
import { scratchPath } from "../files/scratch";
import { available } from "./providers";
import type { OpParsed } from "@shared/ops";
import type { DiffComment, ItemDetail, ItemSummary, ModelChoice, Option } from "@shared/model/item";
import { Engine, type DecisionKind, type NextKind, type Outcome, type ReplyRoute } from "@shared/codes";
import { id, insert, one, update, type Db } from "../db";
import { itemTrust } from "../db/access";
import { detail, itemRow, appendMessage, saveDraft } from "../db/items";
import { sourceName } from "../db/search";
import { sendingChoice } from "../db/policies";
import { projects, waitingSends, engines } from "../db/world";
import { services } from "./services";
import { enqueue } from "../db/effects";
import { learnAnswer, learnHide, recordSend, learnPriority } from "./learning";
import { callerTrust } from "../policy";
import { replyAttachments, replyViews } from "./attachments";
import { withFiles, writeMessage } from "./messages";
import { saveUndo, type Change } from "./undo";
import { replyLine, threadHandlers } from "./threads";
import { changed, fail, getItem, required, type Context } from "./context";

export function saveReplyDraft(ctx: Context, item: ItemSummary, body: string) {
  if (!item.connector_id || !item.sender?.trim())
    fail(
      "invalid_request",
      "Choose an item with a connected service and a recipient. Use reply to continue agent work."
    );
  if (!saveDraft(ctx.db, item, body, ctx.now, ctx.caller))
    fail("not_allowed", "The user edited this draft. Leave it for the user to send.");
}

function recipient({ item, draft }: ItemDetail) {
  return draft?.to.trim() || item.sender?.trim() || sourceName(item);
}

export function priority(ctx: Context, { item_id, priority }: OpParsed<"set_priority">) {
  const item = getItem(ctx.db, item_id);
  if (services(ctx.db).live && item.priority_source !== "ai" && ctx.caller.actor !== "user")
    fail("not_allowed");
  const previous: Change = {
    item: {
      priority: Priority.parse(required(itemRow(ctx.db, item_id)).priority),
      priority_source: item.priority_source
    }
  };
  const learned = learnPriority(ctx, item, previous, priority);
  update(ctx.db, "items", item_id, {
    priority,
    priority_source: ctx.caller.actor === "user" ? "user" : "ai"
  });
  const undo = saveUndo(ctx, item_id, id("undo"), ctx.now + 4000, previous);
  if (undo && !learned && !previous.skipLearning) services(ctx.db).priorities?.schedule(undo, priority);
  return { item: changed(ctx, item_id), learned, undo };
}

type DecisionOp = "decide" | "answer_request" | "reply" | "reply_by_voice" | "mark_done" | "hide";
type Input = {
  [N in DecisionOp]: {
    name: N;
    input: OpParsed<N>;
  };
}[DecisionOp];
interface Plan {
  kind: DecisionKind;
  status: string;
  state: ItemSummary["state"];
  outcome?: Outcome;
  option?: Option;
  body?: string;
  choice?: ModelChoice | null;
  answer?: string;
  external?: NextKind;
  connector?: string;
  request?: string;
  // 届いた Issue を、新しいスレッドでエージェントに頼む
  handoff?: boolean;
}
// 「エージェントに頼む」。文は、頼む欄に書いてもらう
const asks = (o: Option) => o.next_kind === "continue_work" && o.next_state === "needs_decision";
// エンジンの案件なら、別のエンジンに替えても同じ案件で続ける。ほかは、新しい案件で始める
const staysHere = (item: ItemSummary) => !item.app && Engine.safeParse(item.source).success;
// 途中の作業を終わりにできるのは、本人だけ。アプリの作業は、アプリが終える
const finishes = (item: ItemSummary, human: boolean) => human && item.state === "in_progress" && !item.app;
// 動いていれば止める（まだ送っていないものも止まる）。取り消すと「停止中」に戻り、続きの予約も戻る
function stopFirst(ctx: Context, item_id: string): Change["run"] {
  const { db } = ctx;
  const row = required(
    one(db, "SELECT id,state,resume_at FROM runs WHERE item_id=? ORDER BY rowid DESC", item_id)
  );
  if (row.state !== "stopped") threadHandlers.stop_run(ctx, { item_id });
  update(db, "runs", String(row.id), { resume_at: null });
  return row.state === "stopped" ? { id: row.id!, resume_at: row.resume_at! } : undefined;
}
// 差分に出ている行を指しているか
const onDiff = (d: ItemDetail) => (c: DiffComment) => {
  const diff = d.artifacts.find((a) => a.id === c.artifact_id)?.content;
  const hunks = diff?.kind === "code_change" ? diff.files.find((f) => f.path === c.path)?.hunks : null;
  return !!hunks?.some((hunk) => {
    const length = hunk.lines.filter((l) => l.sign !== (c.side === "old" ? "+" : "-")).length;
    const start = c.side === "old" ? hunk.old_start : hunk.new_start;
    return c.line >= start && c.line < start + length;
  });
};
function plan(db: Db, d: ItemDetail, op: Input, human: boolean): Plan {
  const { item, proposal, request, draft } = d;
  if (
    item.state !== "needs_decision" &&
    !(op.name === "mark_done" && finishes(item, human)) &&
    !(
      human &&
      item.pull &&
      item.work_state === "queued" &&
      ["hide", "reply", "reply_by_voice"].includes(op.name)
    )
  )
    fail("duplicate");
  // アプリからの問いは、続きの作業もアプリが受け持つ。
  const app =
    item.app &&
    one(db, "SELECT 1 FROM app_requests WHERE item_id=? AND op IN ('ask_decision','post_update')", item.id)
      ? item.app
      : null;
  switch (op.name) {
    case "hide":
      return { kind: "hide", status: "Hidden", body: op.input.reason?.trim(), state: "hidden" };
    case "mark_done":
      return { kind: "done", status: "Marked done", state: "done", outcome: "marked_done" };
    case "reply":
    case "reply_by_voice": {
      const body = op.input.body.trim();
      if (app) {
        if (!body || (op.name === "reply" && (op.input.comments.length || op.input.attachments.length)))
          fail("invalid_request");
        return { kind: "reply", body, status: "Answered " + app.name, state: "done", outcome: "replied" };
      }
      if (
        op.name === "reply" &&
        op.input.choice &&
        human &&
        item.connector_id &&
        proposal?.options.some(asks)
      ) {
        if (op.input.comments.length) fail("invalid_request");
        if (!one(db, "SELECT 1 FROM connectors WHERE id=? AND agents_allowed", item.connector_id))
          fail("not_allowed", "Allow agents to use this account first.");
        return {
          kind: "instruct",
          body,
          choice: op.input.choice,
          status: "Started in " + sourceName({ ...item, source: op.input.choice.engine }),
          state: "done",
          handoff: true
        };
      }
      const comments = op.name === "reply" ? op.input.comments : [];
      if (!body && !comments.length && (op.name !== "reply" || !op.input.attachments.length))
        fail("invalid_request");
      if (item.connector_id || item.origin === "connector" ? comments.length : !comments.every(onDiff(d)))
        fail("invalid_request", "Comment on a line of a diff in this agent thread.");
      if (item.origin === "connector" && !item.connector_id)
        fail("not_connected", "Reconnect this account first.");
      // 返す相手がいないもの（失敗した CI など）への返信は、エージェントに頼む
      const talk = conversation(db, item.id);
      const agent = !!talk?.external_id && !talk.reply;
      const engine = d.run?.choice.engine ?? getSettings(db).default_model.engine;
      if (item.connector_id && !agent)
        return {
          kind: "reply",
          body,
          status: "Sent to " + recipient(d),
          state: "done",
          external: "send_reply",
          connector: item.connector_id,
          outcome: "replied"
        };
      const choice = op.name === "reply" ? op.input.choice : null;
      const other = choice && choice.engine !== item.source;
      return {
        kind: "instruct",
        body,
        choice,
        status: replyLine(item, choice, agent ? sourceName({ ...item, source: engine }) : draft?.to),
        state: other && !staysHere(item) ? "done" : "in_progress"
      };
    }
    case "decide":
    case "answer_request": {
      if (op.name === "decide" && request && request.kind !== "question")
        fail("human_only", "Use answer_request to answer this permission request.");
      const optionId = op.input.option_id;
      const option = required(proposal?.options.find((o) => o.id === optionId));
      // 終わったことを、元の Issue にコメントする。文が要る
      const comment =
        op.name === "decide" && option.next_kind === "comment" && option.next_state === "needs_decision"
          ? op.input.draft_body?.trim()
          : undefined;
      if (comment)
        return {
          kind: "approve",
          option,
          body: comment,
          status: "Commented",
          state: "done",
          outcome: "replied",
          external: "comment",
          connector: accountOf(db, option)
        };
      if (option.next_state === "needs_decision" || !option.result_text)
        fail("invalid_request", "Write a reply first.");
      if (app && op.name === "decide")
        return { kind: "approve", option, state: "done", status: "Answered " + app.name };
      const p: Plan = { kind: "approve", status: option.result_text, state: option.next_state, option };
      if (op.name === "answer_request") {
        if (!request || request.id !== op.input.request_id || option.next_kind !== "answer_request")
          fail("invalid_request");
        p.answer = required(request.answers.find((a) => a.option_id === optionId)).answer;
        p.request = request.id;
      } else if (request) p.request = request.id;
      const kind = option.next_kind;
      if (kind === "send_reply") {
        p.body = (op.name === "decide" ? op.input.draft_body?.trim() : null) || required(draft).body;
        if (!p.body.trim()) fail("invalid_request");
        p.kind = "reply";
        p.outcome = "sent";
      }
      // 承認は、書きかけのコメントを付けずに、承認だけを送る
      if (
        kind === "comment" &&
        op.name === "decide" &&
        !one(db, "SELECT coalesce(action,rsvp,event,move) alone FROM options WHERE id=?", option.id)?.alone
      )
        p.body = op.input.draft_body?.trim() || draft?.body;
      if (kind === "merge" && option.next_state === "done") p.outcome = "merged";
      if (kind === "post") {
        p.outcome = "posted";
        const post = d.artifacts.find((a) => a.content.kind === "post")?.content;
        if (post?.kind === "post") p.body = post.text;
      }
      if (option.result_text === "Marked done") p.outcome = "marked_done";
      if (option.next_state === "done" && ["send_reply", "merge", "comment", "post"].includes(kind)) {
        p.external = kind;
        p.connector = accountOf(db, option);
      }
      return p;
    }
  }
}

function accountOf(db: Db, option: Option) {
  const key = one(db, "SELECT connector_id FROM options WHERE id=?", option.id)?.connector_id;
  if (typeof key !== "string") fail("not_connected", "Reconnect this account first.");
  return key;
}
// GitHub の Issue なら、そのリポジトリのフォルダ。なければ、プロジェクトのはじめのフォルダ
function workFolder(db: Db, item: ItemSummary) {
  const folders = projects(db).find((p) => p.id === item.project_id)?.folders ?? [];
  const repo = conversation(db, item.id)?.reply?.meta.repo ?? null;
  return (folders.find((f) => holdsRepo(f, repo)) ?? folders[0])?.id ?? null;
}

function startWork(ctx: Context, d: ItemDetail, p: Plan, prev: Change, until: number, op: Input) {
  const { db, now, opId } = ctx;
  const { item, run } = d;
  const choice =
    p.choice ??
    run?.choice ??
    (services(db).live
      ? { ...getSettings(db).default_model, permission: "ask" as const }
      : {
          engine: "codex" as const,
          model: "GPT-5.5",
          effort: "medium" as const,
          speed: "standard" as const,
          permission: "auto" as const
        });
  const engine = engines(db).find((a) => a.engine === choice.engine);
  if (
    !engine ||
    (!services(db).live && (!engine.enabled || !["available", "update_available"].includes(engine.state)))
  )
    fail("agent_unavailable", "Choose an available engine.");
  const { model, effort, speed, permission } = choice;
  const trust = itemTrust(db, item.id);
  const other = p.choice && p.choice.engine !== item.source;
  if (other && staysHere(item)) {
    Object.assign(prev.item, { source: item.source, agent_id: itemRow(db, item.id)?.agent_id });
    update(db, "items", item.id, { source: engine.engine, agent_id: engine.id });
  } else if (other) {
    prev.child = id("itm");
    insert(db, "items", {
      id: prev.child,
      state: "in_progress",
      work_state: "working",
      origin: "user",
      agent_id: engine.id,
      parent_item_id: item.id,
      source: engine.engine,
      title: item.title,
      reason: "decision_needed",
      prep: "none",
      priority: required(itemRow(db, item.id)).priority,
      priority_source: item.priority_source,
      project_id: item.project_id,
      mode: item.mode,
      unread: false,
      arrived_at: now,
      state_changed_at: now
    });
  }
  const key = prev.child ?? item.id;
  const values = { state: "working", ended_at: null, model, effort, speed, permission };
  if (!other && run) {
    prev.run = required(
      one(db, "SELECT id,state,ended_at,model,effort,speed,permission FROM runs WHERE id=?", run.id)
    );
    update(db, "runs", run.id, values);
  } else {
    prev.new_run = id("run");
    insert(db, "runs", {
      id: prev.new_run,
      item_id: key,
      agent_id: engine.id,
      started_by: "user",
      ...(run
        ? required(
            one(
              db,
              // 同じスレッドのまま替えたエンジンは、前のエンジンが変えたものも引き継ぐ
              `SELECT folder_id,scratch_path,copy_path${prev.child ? "" : ",base"} FROM runs WHERE id=?`,
              run.id
            )
          )
        : {
            scratch_path: item.project_id ? null : scratchPath(ctx, key, item.title),
            folder_id: p.handoff ? workFolder(db, item) : null
          }),
      trust,
      started_at: now,
      ...values
    });
  }
  // 頼んだ Issue の中身は、外から来たものとして、始めるときに読む（engines/runtime-prompt）
  if (prev.child && !p.handoff) {
    const parentSummary = [
      item.title,
      ...d.messages
        .filter((m) => m.kind !== "draft")
        .map((m) =>
          [m.headline ?? m.body, ...m.comments.map((c) => `${c.path}:${c.line} ${c.body}`)]
            .filter(Boolean)
            .join("\n")
        )
        .filter(Boolean)
        .slice(-3)
    ].join("\n\n");
    appendMessage(db, key, {
      author_kind: "system",
      kind: "report",
      body: parentSummary,
      author_name: null,
      author_address: null,
      author_color: null,
      engine: null,
      model: null,
      label: null,
      headline: null,
      to: null,
      failed: false,
      work: null,
      command: null,
      trust,
      at: now
    });
  }
  const comments = op.name === "reply" ? op.input.comments : [];
  if (p.body !== undefined) {
    const message = writeMessage(ctx, key, {
      author_kind: "user",
      kind: "message",
      body: p.handoff ? p.body || null : p.body,
      comments,
      trust: ctx.caller.actor === "user" ? "user" : trust
    });
    if (op.name === "reply") withFiles(ctx, message, replyViews(db, item.id, op.input.attachments));
    prev.message = message.id;
  }
  enqueue(
    db,
    opId,
    now,
    p.answer ? "answer_request" : "prompt_engine",
    {
      item_id: key,
      message_id: prev.message,
      request_id: p.request,
      answer: p.answer,
      option_id: p.option?.id,
      choice,
      body: p.body,
      comments,
      attachments: op.name === "reply" ? op.input.attachments : [],
      parent_item_id: prev.child ? item.id : null
    },
    until,
    prev.new_run ?? run?.id
  );
  if (prev.child) changed(ctx, prev.child, true);
}
function send(
  ctx: Context,
  d: ItemDetail,
  p: Plan,
  prev: Change,
  decisionId: string,
  until: number,
  op: Input
) {
  const { db, now, opId, route, caller } = ctx;
  const { item, draft } = d;
  const account = required(p.connector);
  const connection = one(db, "SELECT * FROM connectors WHERE id=?", account);
  // 本人の判断は受け付け、期限切れで送れない場合は送信結果で差し戻す（処理ロジック5-2）。
  if (
    !connection?.enabled ||
    (connection.state !== "connected" && !(caller.actor === "user" && connection.state === "expired"))
  )
    fail("not_connected", "Reconnect this account first.");
  const key = id("out");
  const delegated = route.result === "grace" || route.result === "direct";
  const runId = caller.actor === "agent" ? caller.id : null;
  const to = p.external === "send_reply" ? recipient(d) : (item.sender ?? String(connection.account_label));
  const payload = {
    result_text: p.status,
    outcome: p.outcome ?? null,
    op: op.name,
    actor: caller.actor,
    caller_id: "id" in caller ? caller.id : null,
    option_id: p.option?.id,
    body: p.body ?? "",
    attachments: op.name === "reply" ? op.input.attachments : []
  };
  const target = services(db).hub ? destination(db, item.id, account, p.option?.id) : null;
  if (services(db).hub && (!target || (p.external === "send_reply" && !target.to.length)))
    fail("invalid_request");
  insert(db, "outbound", {
    destination: target
      ? {
          ...target,
          through: one(db, "SELECT coalesce(max(seq),0) n FROM messages WHERE item_id=?", item.id)?.n
        }
      : null,
    id: key,
    item_id: item.id,
    decision_id: decisionId,
    run_id: runId,
    connector_id: account,
    kind: p.external,
    level: delegated ? route.result : "human_first",
    trust: delegated ? route.trust : itemTrust(db, item.id),
    to,
    payload,
    state: "waiting",
    send_after: until,
    idempotency_key: id("send")
  });
  enqueue(db, opId, now, "send_outbound", { outbound_id: key }, until, runId);
  if (route.result === "grace")
    ctx.events.push({
      type: "send.waiting",
      send: required(waitingSends(db).find((s) => s.outbound_id === key))
    });
  if (
    draft &&
    p.external === "send_reply" &&
    p.option?.id === d.proposal?.options[0]?.id &&
    op.name === "decide" &&
    !delegated
  ) {
    const original = one(
      db,
      "SELECT original_body FROM messages WHERE id=?",
      draft.message_id
    )?.original_body;
    recordSend(ctx, item, prev, !!original && p.body === original);
    if (
      !services(db).live &&
      item.source === "gmail" &&
      item.sender &&
      sendingChoice(db, account, item.sender).level !== "human_first" &&
      !one(db, "SELECT 1 FROM effect_outbox WHERE kind='demo_arrival' AND status!='cancelled'")
    ) {
      enqueue(db, opId, now, "demo_arrival", { item_id: item.id, outbound_id: key }, until + 2000);
    }
  }
}

export function decide(ctx: Context, op: Input) {
  const { db, now, route, caller } = ctx;
  const uploaded: string[] = [];
  if (op.name === "reply" && op.input.attachments.length) {
    const attachments = replyAttachments(
      db,
      op.input.item_id,
      op.input.attachments,
      callerTrust(caller),
      uploaded
    );
    op = { name: "reply", input: { ...op.input, attachments } };
  }
  const before = getItem(db, op.input.item_id);
  // PR のチェックを待っているだけなら、止めるエンジンはない。取り消すと、また待つ
  const waits = !!before.pull && before.work_state === "queued";
  const stopped =
    op.name === "mark_done" && finishes(before, caller.actor === "user") && !waits
      ? stopFirst(ctx, op.input.item_id)
      : undefined;
  const d = detail(db, required(itemRow(db, op.input.item_id)));
  const { item, proposal } = d;
  if (caller.actor !== "user" && op.name === "mark_done" && (item.reason !== "fyi" || d.request))
    fail("not_allowed");
  // 予定を作る・変える・消すのは、いつも本人が決める。任せる範囲があっても、ほかからは決めさせない
  if (caller.actor !== "user" && proposal?.options.some((o) => o.event)) fail("human_only");
  const p = plan(db, d, op, caller.actor === "user");
  if (
    p.option &&
    caller.actor !== "user" &&
    (one(db, "SELECT 1 FROM options WHERE id=? AND pull_action IS NOT NULL", p.option.id) ||
      (item.pull && p.external === "merge"))
  )
    fail("human_only");
  if (item.pull && p.state === "in_progress") update(db, "pulls", item.id, { auto_merge: false });
  if (op.name === "reply" && p.kind !== "instruct" && op.input.attachments.some((a) => a.kind === "chat"))
    fail("invalid_request");
  const recovery = p.option?.recovery;
  if (recovery) {
    if (caller.actor !== "user" || op.name !== "decide" || !d.run || d.run.state !== "failed")
      fail("human_only");
    if (recovery.kind === "schedule") fail("invalid_request");
    if (recovery.kind === "sign_in") available(db, recovery.engine, false);
    if (recovery.kind === "folder") {
      if (item.project_id !== recovery.project) fail("invalid_request");
      const folder_id = replaceFolder(
        ctx,
        recovery.project,
        recovery.path,
        required(op.input.replacement_folder)
      );
      update(db, "runs", d.run.id, { folder_id, copy_path: null });
    }
    if (recovery.kind === "switch") {
      const target = available(db, recovery.engine, false);
      const model = target.models.find((m) => !m.hidden && !ranOut(target, m.name, now))?.name;
      if (!model) fail("usage_exhausted", "Choose another engine or wait for usage to reset.");
      const efforts = effortsOf(target, model);
      const effort = efforts.includes("medium") ? "medium" : (efforts[0] ?? "medium");
      p.choice = { ...d.run.choice, engine: target.engine, model, effort, speed: "standard" };
      p.state = staysHere(item) ? "in_progress" : "done";
      p.status = "Started in " + sourceName({ ...item, source: target.engine });
    }
  }
  const delegated = route.result === "grace" || route.result === "direct";
  const until =
    now +
    (delegated
      ? route.result === "grace"
        ? 30000
        : 0
      : p.external && caller.actor === "user"
        ? SEND_UNDO_MS
        : 4000);
  const key = id("dec");
  const previous: Change = {
    item: {
      state: item.state,
      work_state: item.work_state,
      ai_line: item.ai_line,
      unread: item.unread,
      outcome: item.outcome,
      state_changed_at: item.state_changed_at
    },
    uploaded: uploaded.length ? uploaded : undefined,
    proposal: proposal?.id,
    request: d.request?.id,
    run: stopped
  };
  const learned = p.kind === "hide" ? learnHide(ctx, item, previous, p.body ?? "") : null;
  if (learned) p.status = "Hidden · rule learned";
  if (delegated && p.external === "send_reply") {
    p.status = "Replied for you";
    if (p.body !== undefined) saveReplyDraft(ctx, item, p.body);
  }
  const replyRoute: ReplyRoute =
    p.choice && p.choice.engine !== item.source && !staysHere(item)
      ? "new_thread_with_summary"
      : "same_thread";
  insert(db, "decisions", {
    id: key,
    item_id: item.id,
    proposal_id: proposal?.id ?? null,
    option_id: p.option?.id ?? null,
    kind: p.kind,
    decided_by: caller.actor === "user" ? "user" : "policy",
    policy_id: delegated ? route.policy_id : null,
    reply_text: p.external === "post" ? null : (p.body ?? null),
    reply_route: op.name.startsWith("reply") || recovery?.kind === "switch" ? replyRoute : null,
    commit_at: until,
    at: now
  });
  if (proposal) update(db, "proposals", proposal.id, { state: p.option ? "accepted" : "rejected" });
  if (p.request)
    update(db, "requests", p.request, { state: "answered", answered_by: "user", answer: p.answer ?? null });
  else if (d.request) update(db, "requests", d.request.id, { state: "cancelled" });
  if (p.request && p.answer && p.option) learnAnswer(ctx, item, previous, p.request, p.option.label);
  if (services(db).live && d.request && !p.answer && d.run) {
    previous.run = required(one(db, "SELECT id,state,ended_at FROM runs WHERE id=?", d.run.id));
    enqueue(
      db,
      ctx.opId,
      now,
      "prompt_engine",
      { item_id: item.id, cancel: true, request_id: d.request.id },
      until,
      d.run.id
    );
    if (p.state !== "in_progress") update(db, "runs", d.run.id, { state: "cancelled", ended_at: now });
  }
  if (p.external) send(ctx, d, p, previous, key, until, op);
  else if (p.state === "in_progress" || replyRoute === "new_thread_with_summary")
    startWork(ctx, d, p, previous, until, op);
  // 音声の表示は送信後の結果と分ける（処理ロジック5-3）。
  if (op.name === "reply_by_voice" && !(item.app && p.kind === "reply" && !p.external)) {
    p.state = "in_progress";
    p.status = "Transcribing reply";
    p.outcome = undefined;
  }
  // 自動送信は受領確認まで完了扱いにしない。
  const pending = delegated && p.external;
  update(db, "items", item.id, {
    state: pending ? "in_progress" : p.state,
    work_state: pending ? "queued" : p.state === "in_progress" ? "working" : null,
    ai_line: pending ? item.ai_line : p.status,
    outcome: pending ? null : (p.outcome ?? null),
    unread: false,
    state_changed_at: now
  });
  const undo = saveUndo(ctx, item.id, key, until, previous);
  return {
    item: changed(ctx, item.id, true),
    undo,
    learned,
    route: replyRoute,
    new_item_id: previous.child ?? null
  };
}
