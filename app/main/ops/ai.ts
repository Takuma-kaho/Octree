import { agentConnector } from "../connectors/lookup";
import { prepareReply } from "./sorting";
import { Engine } from "@shared/codes";
import type { OpParsed } from "@shared/ops";
import { aiOps } from "@shared/ops/ai";
import { all, id, insert, json, one, run, update, type Db } from "../db";
import { itemTrust } from "../db/access";
import { appendMessage } from "../db/items";
import { inputHash } from "../db/receipts";
import { artifactImports, type PageFile } from "../files/artifacts";
import { imageType } from "../files/storage";
import { changed, fail, getItem, required, type Context } from "./context";
import { services, type Operations } from "./services";

// 頼みを送る直前の run_events.seq を境にする。同じ時刻に届いた報告も区別できる。
export function hasRunOutput(db: Db, runId: string, afterSeq: number) {
  return !!one(
    db,
    "SELECT 1 FROM run_events WHERE run_id=? AND seq>? AND event_type IN ('ask_decision','post_update')",
    runId,
    afterSeq
  );
}

// 先に渡された成果物を、この作業の次の報告か問いに一度だけ載せる。
// 同じ種類・同じ名前のものは新しいほうだけ。一緒に渡されたもの（with_）があれば、そちらを見せる
export function attachLoose(
  db: Db,
  runId: string,
  message_id: string,
  with_: { name: string; kind: string }[] = []
) {
  const seen = new Set(with_.map((a) => a.kind + "\n" + a.name));
  for (const a of all(
    db,
    `SELECT id,kind,name FROM artifacts WHERE message_id IS NULL AND id IN
    (SELECT json_extract(payload,'$.artifact_id') FROM run_events WHERE run_id=? AND event_type='add_artifact')
    ORDER BY rowid DESC`,
    runId
  )) {
    const key = String(a.kind) + "\n" + String(a.name);
    if (!seen.has(key)) run(db, "UPDATE artifacts SET message_id=? WHERE id=?", message_id, a.id!);
    seen.add(key);
  }
}

function owner({ db, caller }: Context, itemId?: string) {
  if (caller.actor !== "agent") fail("not_allowed");
  const row = required(
    one(
      db,
      `SELECT r.item_id,r.model,a.engine FROM runs r JOIN agents a ON a.id=r.agent_id
 WHERE r.id=? AND r.rowid=(SELECT max(rowid) FROM runs WHERE item_id=r.item_id)`,
      caller.id
    )
  );
  const key = String(row.item_id);
  if (itemId !== undefined && itemId !== key) fail("not_allowed");
  return {
    item: getItem(db, key),
    runId: caller.id,
    trust: caller.trust,
    engine: Engine.parse(row.engine),
    model: String(row.model)
  };
}
type Owner = ReturnType<typeof owner>;
type Ask = OpParsed<"ask_decision">;
function store(ctx: Context, work: Owner, files: Ask["artifacts"], message_id: string | null) {
  if (
    Buffer.byteLength(JSON.stringify(files)) > 5 * 1024 * 1024 ||
    files.filter((a) => a.content.kind === "image").length > 4
  )
    fail("too_large");
  const item_id = work.item.id;
  const source = artifactImports(ctx.db, work.runId, services(ctx.db).storage, item_id);
  return files.map(({ name, content }) => {
    const key = id("art");
    let pages: PageFile[] | null = null;
    let data,
      file_path = null;
    // 試作品からほかの案件や任意のファイルを指せないようにする。
    if (content.kind === "prototype" && "pages" in content) {
      const snapshot = source.prototype(content.pages);
      pages = snapshot.files;
      data = { kind: "prototype", demo: null, html_pages: snapshot.html_pages };
    } else if (content.kind === "prototype") {
      if (content.html_pages.length > 5) fail("too_large");
      pages = [];
      data = content;
      if (!content.demo && !content.html_pages.length) fail("invalid_request");
      for (const [index, page] of content.html_pages.entries()) {
        const saved = one(
          ctx.db,
          `SELECT a.pages,p.key FROM artifacts a,json_each(a.data,'$.html_pages') p
          WHERE a.item_id=? AND a.kind='prototype' AND json_extract(p.value,'$.src')=?`,
          item_id,
          page.src
        );
        if (!saved) fail("not_allowed");
        if (saved.pages)
          for (const f of json(saved.pages) as PageFile[])
            if (f.page === saved.key) pages.push({ ...f, page: index });
      }
    } else if (content.kind === "image") {
      const bytes = "path" in content ? source.image(content.path) : Buffer.from(content.data, "base64");
      const type = imageType(bytes);
      if (
        !type ||
        ("data" in content && (content.mime !== "image/" + type || bytes.toString("base64") !== content.data))
      )
        fail("invalid_request", "Check the image bytes and MIME type.");
      file_path = services(ctx.db).storage.write(item_id, key, type, bytes);
      data = { kind: "image", caption: content.caption, images: [{ label: name, src: "file:" + file_path }] };
    } else data = content;
    insert(ctx.db, "artifacts", {
      id: key,
      item_id,
      message_id,
      name,
      kind: content.kind,
      data,
      file_path,
      pages,
      trust: work.trust
    });
    return key;
  });
}

function recommend(db: Db, work: Owner, { question, options }: Ask) {
  const find = (label: unknown) => options.find((o) => o.label === label);
  const rules = all(
    db,
    `SELECT text,json_extract(effect,'$.answer') answer FROM rules
 WHERE state='active' AND kind='recommendation' AND json_extract(condition,'$.kind')='question'
 AND json_extract(condition,'$.detail.text')=? ORDER BY created_at DESC`,
    question
  );
  for (const rule of rules) {
    const option = find(rule.answer);
    if (option) return { option, reason: String(rule.text) };
  }
  const history = all(
    db,
    `SELECT o.label FROM decisions d JOIN proposals p ON d.proposal_id=p.id
 JOIN items i ON d.item_id=i.id LEFT JOIN options o ON d.option_id=o.id
 WHERE p.question=? AND i.project_id IS ? AND i.deleted_at IS NULL AND d.undone_at IS NULL AND d.decided_by='user'
 ORDER BY d.at DESC,d.rowid DESC LIMIT 2`,
    question,
    work.item.project_id
  );
  const repeated = history.length === 2 && history[0]?.label === history[1]?.label && find(history[0]?.label);
  if (repeated)
    return {
      option: repeated,
      reason:
        services(db).language === "ja" ? "前の2回も同じ選択でした。" : "You chose this the last two times."
    };
  return {
    option: options.find((o) => o.recommended) ?? options.find((o) => o.next_state === "done") ?? options[0],
    reason: null
  };
}

function publish(ctx: Context, work: Owner, input: Ask | OpParsed<"post_update">) {
  const { db, now } = ctx;
  const { item, engine, model, trust } = work;
  const item_id = item.id;
  const ask = "question" in input;
  if (
    !["needs_decision", "in_progress"].includes(item.state) ||
    one(db, "SELECT 1 FROM requests WHERE item_id=? AND state='pending'", item_id)
  )
    fail("not_allowed");
  const message = appendMessage(db, item_id, {
    kind: ask ? "proposal" : "report",
    author_kind: "agent",
    engine,
    model,
    trust,
    at: now,
    headline: ask ? input.question : null,
    body: ask ? input.explanation : input.body,
    author_name: null,
    author_address: null,
    author_color: null,
    label: null,
    to: null,
    failed: false,
    work: null,
    command: null
  });
  attachLoose(
    db,
    work.runId,
    message.id,
    input.artifacts.map(({ name, content }) => ({ name, kind: content.kind }))
  );
  const artifact_ids = store(ctx, work, input.artifacts, message.id);
  ctx.events.push({ type: "thread.message", item_id, message });
  const pending = one(db, "SELECT 1 FROM proposals WHERE item_id=? AND state='open'", item_id);
  if (ask || !pending) {
    update(db, "items", item_id, {
      state: "needs_decision",
      work_state: null,
      current_from_seq: message.seq,
      reason: ask ? "decision_needed" : "fyi",
      prep: ask ? "proposed" : "none",
      ai_line: ask ? input.question : input.body.slice(0, 240),
      unread: true,
      state_changed_at: now,
      outcome: null,
      ...(services(db).live
        ? item.priority_source === "ai"
          ? { priority: input.priority ?? (!ask ? "low" : input.urgent ? "urgent" : "medium") }
          : {}
        : !ask || input.urgent
          ? { priority: ask ? "urgent" : "low", priority_source: "ai" }
          : {})
    });
  }
  return { item_id, artifact_ids };
}

function decision(ctx: Context, { request_id }: OpParsed<"get_decision">) {
  const { item, runId } = owner(ctx);
  const row = required(
    one(
      ctx.db,
      `SELECT p.state,d.kind,d.option_id,o.label,d.reply_text FROM proposals p
 LEFT JOIN decisions d ON d.proposal_id=p.id AND d.undone_at IS NULL LEFT JOIN options o ON o.id=d.option_id
 WHERE p.id=? AND p.item_id=? AND EXISTS(SELECT 1 FROM run_events WHERE run_id=? AND event_type='ask_decision' AND json_extract(payload,'$.request_id')=p.id)`,
      request_id,
      item.id,
      runId
    )
  );
  const state =
    row.state === "open"
      ? "waiting"
      : row.state === "replaced"
        ? "expired"
        : row.kind === "hide"
          ? "dismissed"
          : "decided";
  const trust = itemTrust(ctx.db, item.id);
  if (trust === "external_untrusted") update(ctx.db, "runs", runId, { trust });
  return aiOps.get_decision.output.parse({
    request_id,
    state,
    option_id: row.option_id,
    chosen_label: row.label,
    reply_text: row.reply_text,
    trust
  });
}

function outside({ caller, db }: Context) {
  if (caller.actor === "agent") update(db, "runs", caller.id, { trust: "external_untrusted" });
}
export const aiHandlers: Operations<keyof typeof aiOps> = {
  search_connector(ctx, { service, limit }) {
    if (!ctx.hits) fail("not_connected");
    const hits = ctx.hits.slice(0, limit);
    for (const hit of hits) {
      if (
        agentConnector(ctx.db, hit.connector_id).service !== hit.service ||
        (service && hit.service !== service)
      )
        fail("not_allowed");
    }
    outside(ctx);
    return { hits };
  },
  read_connector(ctx, { connector_id, id }) {
    agentConnector(ctx.db, connector_id);
    if (!ctx.conversation) fail("not_connected");
    if (ctx.conversation.id !== id) fail("not_found");
    outside(ctx);
    const { title, url, messages } = ctx.conversation;
    return {
      title,
      url,
      messages: messages.map(({ from, mine, body, at }) => ({ from: from.name, mine, body, at }))
    };
  },
  draft_message(ctx, { connector_id, to, subject, body }) {
    const { db, now, caller } = ctx;
    const { service } = agentConnector(db, connector_id);
    if (/[\r\n\0]/.test(to + (subject ?? "")) || /[\u202a-\u202e\u2066-\u2069]/u.test(to))
      fail("invalid_request");
    const item_id = id("itm");
    const engine = caller.actor === "agent" ? owner(ctx).engine : null;
    insert(db, "items", {
      id: item_id,
      origin: "agent",
      source: service,
      connector_id,
      sender_name: to,
      title: subject?.trim() ? to + " · " + subject : to,
      state: "needs_decision",
      reason: "decision_needed",
      prep: "drafted",
      priority: "medium",
      priority_source: "ai",
      unread: true,
      arrived_at: now,
      state_changed_at: now
    });
    insert(db, "conversations", {
      item_id,
      connector_id,
      external_id: null,
      subject,
      reply: { to: [{ name: to, address: to }], cc: [], meta: {} }
    });
    prepareReply(ctx, item_id, body, engine, "Send");
    changed(ctx, item_id, true);
    return { item_id };
  },
  ask_decision(ctx, input) {
    const { db, now } = ctx;
    const work = owner(ctx, input.item_id);
    const run_id = work.runId;
    const hash = inputHash({ key: input.request_key });
    const prior = one(
      db,
      "SELECT payload FROM run_events WHERE run_id=? AND event_type='ask_decision' AND json_extract(payload,'$.hash')=?",
      run_id,
      hash
    );
    if (prior) return aiOps.ask_decision.output.parse(json(prior.payload));
    if (
      new Set(input.options.map((o) => o.label)).size !== input.options.length ||
      input.options.filter((o) => o.recommended).length > 1
    )
      fail("invalid_request");
    const result = publish(ctx, work, input);
    const { item_id } = result;
    const request_id = id("prp");
    const { option, reason } = recommend(db, work, input);
    run(db, "UPDATE proposals SET state='replaced' WHERE item_id=? AND state='open'", item_id);
    insert(db, "proposals", {
      id: request_id,
      item_id,
      question: input.question,
      explain: input.explanation,
      state: "open",
      created_at: now
    });
    input.options.forEach((entry, i) =>
      insert(db, "options", {
        id: id("opt"),
        proposal_id: request_id,
        seq: i + 1,
        label: entry.label,
        next_kind: "continue_work",
        next_state: entry.next_state,
        result_text: entry.label,
        recommended: entry === option,
        recommend_reason: entry === option ? reason : null
      })
    );
    const payload = { ...result, request_id, hash };
    insert(db, "run_events", { run_id, event_type: "ask_decision", payload, at: now });
    changed(ctx, item_id, true);
    return payload;
  },
  post_update(ctx, input) {
    const work = owner(ctx, input.item_id);
    const result = publish(ctx, work, input);
    insert(ctx.db, "run_events", {
      run_id: work.runId,
      event_type: "post_update",
      payload: result,
      at: ctx.now
    });
    changed(ctx, result.item_id, true);
    return result;
  },
  add_artifact(ctx, input) {
    const work = owner(ctx, input.item_id);
    const artifact_id = required(store(ctx, work, [input], null)[0]);
    insert(ctx.db, "run_events", {
      run_id: work.runId,
      event_type: "add_artifact",
      payload: { artifact_id },
      at: ctx.now
    });
    changed(ctx, work.item.id, true);
    return { item_id: work.item.id, artifact_id };
  },
  get_decision: decision,
  // 待ち時間は書き込みの外（MCP）で扱う。
  wait_for_decision: decision,
  search_decisions({ db, caller }, { query, cursor }) {
    const offset = Number(cursor ?? 0);
    const rows = all(
      db,
      `SELECT d.id,d.item_id,d.at,d.kind,d.reply_text,p.question,o.label chosen_label FROM decisions d JOIN items i ON d.item_id=i.id
 LEFT JOIN proposals p ON d.proposal_id=p.id LEFT JOIN options o ON d.option_id=o.id
 WHERE d.undone_at IS NULL AND i.deleted_at IS NULL AND (i.connector_id IS NULL OR i.connector_id IN (SELECT id FROM connectors WHERE enabled AND agents_allowed AND state='connected'))
 AND instr(lower(coalesce(p.question,i.title)||' '||coalesce(o.label,'')||' '||coalesce(d.reply_text,'')),lower(?))>0
 ORDER BY d.at DESC,d.rowid DESC LIMIT 21 OFFSET ?`,
      query,
      offset
    );
    const history = rows.slice(0, 20).map((row) => ({ ...row, trust: itemTrust(db, String(row.item_id)) }));
    if (caller.actor === "agent" && history.some((r) => r.trust === "external_untrusted"))
      update(db, "runs", caller.id, { trust: "external_untrusted" });
    return aiOps.search_decisions.output.parse({
      history,
      next_cursor: rows.length > 20 ? String(offset + 20) : null
    });
  }
};
