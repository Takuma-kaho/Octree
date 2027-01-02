import { AskChat, AskTurn, Pin, ItemSummary, ItemDetail, Message, Run, Proposal } from "@shared/model/item";
import { Artifact } from "@shared/model/artifact";
import { all, one, insert, update, id, json, type Row, type Db } from ".";
import { itemTrust } from "./access";
import { callerTrust, weakest, type Caller } from "../policy";
import { sendingChoice } from "./policies";
import { conversation, copies } from "./conversations";

function clientApp(value: unknown) {
  const app = json(value) as { kind: string; name: string } | null;
  return app?.kind ? app : null;
}
// 失敗した CI の会話。外の番号が「リポジトリ@知らせの題」（ほかの知らせは、@ のあとが番号だけ）
export const isCi = (r: Row) => r.source === "github" && /^[^@]+@.*\D/.test(String(r.external_id));
function batch(r: Row) {
  if (r.state === "done") return r.untouched && isCi(r) ? { kind: "closed", option_id: null } : null;
  if (r.state !== "needs_decision" || r.asking) return null;
  const option = json(r.batch_option) as { id: string; kind: string } | null;
  if (option?.kind === "merge") return { kind: "merge", option_id: option.id };
  if (option) return r.prep === "drafted" && r.connector_id ? { kind: "draft", option_id: option.id } : null;
  if (isCi(r)) return { kind: "ci", option_id: null };
  return r.reason === "fyi" ? { kind: "report", option_id: null } : null;
}
export function summary(r: Row) {
  // 許可待ちの間だけ高く見せる。取り消し・中断でも元の値は失わない。
  const priority = r.temporary_high && r.priority !== "urgent" ? "high" : r.priority;
  return ItemSummary.parse({
    ...r,
    priority,
    sender: r.sender_name,
    unread: !!r.unread,
    batch: batch(r),
    pull: json(r.pull),
    app: clientApp(r.app)
  });
}
// 一覧と変更のお知らせには、いまの作業の予約だけを載せる。
export const itemColumns = `items.*, (SELECT json_object('number',number,'url',url,'state',state,'passed',passed,'total',total,
 'auto_merge',json(CASE WHEN auto_merge THEN 'true' ELSE 'false' END)) FROM pulls WHERE id=items.id) AS pull, EXISTS(SELECT 1 FROM requests WHERE item_id=items.id AND state='pending'
 AND json_extract(detail,'$.temporary_high')=1) AS temporary_high,
 EXISTS(SELECT 1 FROM requests WHERE item_id=items.id AND state='pending') AS asking,
 CASE WHEN items.state='needs_decision' THEN (SELECT json_object('id',o.id,'kind',o.next_kind) FROM proposals p
  JOIN options o ON o.proposal_id=p.id WHERE p.item_id=items.id AND p.state='open' AND o.next_kind IN ('merge','send_reply')
  AND o.next_state!='needs_decision' AND o.result_text!='' AND coalesce(o.action,o.rsvp,o.event,o.move) IS NULL
  AND NOT EXISTS(SELECT 1 FROM conversations WHERE item_id=items.id AND event IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM pulls WHERE id=items.id AND state='blocked')
  ORDER BY o.seq LIMIT 1) END AS batch_option,
 items.state='done' AND items.outcome='marked_done' AND NOT EXISTS(SELECT 1 FROM decisions
  WHERE item_id=items.id AND undone_at IS NULL AND at>=items.arrived_at) AS untouched,
 (SELECT json_object('kind',kind,'name',name) FROM client_apps WHERE id=items.client_app_id AND items.origin='other_app') AS app, CASE WHEN work_state='stopped' THEN
  (SELECT resume_at FROM runs WHERE item_id=items.id ORDER BY rowid DESC LIMIT 1) END AS resume_at`;
export function itemRow(db: Db, key: string) {
  return one(db, `SELECT ${itemColumns} FROM items WHERE id=? AND deleted_at IS NULL`, key);
}
export function messages(db: Db, key: string) {
  return all(db, "SELECT * FROM messages WHERE item_id=? ORDER BY seq", key).map(messageFromRow);
}
// 質問のないチャットは出さない
export function askChats(db: Db, item: string): AskChat[] {
  return all(
    db,
    `SELECT c.id,coalesce(nullif(f.question,''),json_extract(f.refs,'$[0].name'),'') title,l.engine,l.at
     FROM ask_chats c
     JOIN ask_turns f ON f.id=(SELECT id FROM ask_turns WHERE chat_id=c.id ORDER BY seq LIMIT 1)
     JOIN ask_turns l ON l.id=(SELECT id FROM ask_turns WHERE chat_id=c.id ORDER BY at DESC,seq DESC LIMIT 1)
     WHERE c.item_id=? ORDER BY l.at DESC,l.seq DESC`,
    item
  ).map((c) => AskChat.parse(c));
}
export function askTurnFromRow(row: Row) {
  return AskTurn.parse({
    ...row,
    attachments: json(row.refs) ?? [],
    answer: row.answer ?? "",
    format: row.format ?? "markdown"
  });
}
export function pinFromRow(row: Row) {
  return Pin.parse({ ...row, sent: !!row.sent });
}
export function messageFromRow(m: Row) {
  return Message.parse({
    ...m,
    failed: !!m.failed,
    command: json(m.command),
    work: json(m.work),
    comments: json(m.comments),
    image: json(m.image),
    attachments: json(m.attachments)
  });
}
// 落ちたときは、まだ動いていた助手の終わりも届かない。
export function stopAgents(db: Db, runId: string, now: number) {
  for (const row of all(
    db,
    `SELECT * FROM messages WHERE item_id=(SELECT item_id FROM runs WHERE id=?)
      AND kind='work_log' AND json_extract(work,'$.kind')='agents'`,
    runId
  )) {
    const { id, work } = messageFromRow(row);
    const active = work?.agents?.filter((a) => a.state === "working");
    if (!active?.length) continue;
    for (const a of active) {
      a.state = "stopped";
      a.doing = null;
      a.ended_at = now;
    }
    update(db, "messages", id, { work });
  }
}
type Extras = "id" | "attachments" | "comments" | "image" | "quote";
type NewMessage = Omit<Message, "seq" | Extras> & Partial<Pick<Message, Extras>>;
export function appendMessage(db: Db, itemId: string, message: NewMessage): Message {
  const seq = Number(one(db, "SELECT coalesce(max(seq),0)+1 n FROM messages WHERE item_id=?", itemId)?.n);
  const value = {
    attachments: [],
    comments: [],
    image: null,
    quote: null,
    ...message,
    seq,
    id: message.id ?? id("msg")
  };
  insert(db, "messages", { ...value, item_id: itemId });
  return value;
}
export function saveDraft(db: Db, item: ItemSummary, body: string, at: number, caller: Caller) {
  const old = one(
    db,
    "SELECT id,author_kind,body,original_body FROM messages WHERE item_id=? AND kind='draft'",
    item.id
  );
  const user = caller.actor === "user";
  // 前の版で編集された文も守る。AIの再提案は次の編集の比較元になる。
  if (!user && old && (old.author_kind === "user" || old.body !== old.original_body)) return false;
  // 既存の下書きも案件の印に含まれる（データ構造設計4章）。
  const trust = weakest(itemTrust(db, item.id), callerTrust(caller));
  if (old) update(db, "messages", String(old.id), { body, trust, ...(!user ? { original_body: body } : {}) });
  else {
    const m = appendMessage(db, item.id, {
      kind: "draft",
      author_kind: user ? "user" : "agent",
      author_name: null,
      author_color: null,
      author_address: null,
      engine: null,
      model: null,
      label: null,
      headline: null,
      failed: false,
      body,
      to: item.sender ?? "",
      work: null,
      command: null,
      trust,
      at
    });
    update(db, "messages", m.id, { send_label: "Send", original_body: body });
  }
  update(db, "items", item.id, { prep: "drafted" });
  return true;
}
export function artifact(r: Row) {
  return Artifact.parse({ ...r, content: json(r.data) });
}
// エンジンと「Open in」で、同じ作業場所を使う。フォルダの指定がなければプロジェクトの先頭。
export function runWithFolder(db: Db, target: { run_id: string } | { item_id: string }) {
  const byRun = "run_id" in target;
  return one(
    db,
    `SELECT r.*,i.project_id,CASE WHEN i.project_id IS NULL THEN r.scratch_path ELSE coalesce(f.path,
      (SELECT path FROM project_folders WHERE project_id=i.project_id ORDER BY seq LIMIT 1)) END folder
      FROM runs r JOIN items i ON i.id=r.item_id LEFT JOIN project_folders f ON f.id=r.folder_id
      WHERE i.deleted_at IS NULL AND ${byRun ? "r.id=?" : "r.item_id=? ORDER BY r.rowid DESC LIMIT 1"}`,
    byRun ? target.run_id : target.item_id
  );
}
export function currentRun(db: Db, key: string) {
  const r = one(
    db,
    `SELECT r.*,a.engine,CASE WHEN i.project_id IS NULL THEN r.scratch_path ELSE f.path END folder_path FROM runs r JOIN items i ON i.id=r.item_id JOIN agents a ON a.id=r.agent_id LEFT JOIN project_folders f ON f.id=r.folder_id WHERE r.item_id=? ORDER BY r.rowid DESC LIMIT 1`,
    key
  );
  return r
    ? Run.parse({
        ...r,
        choice: r,
        doing: r.state === "working" ? json(r.doing) : null,
        separate_copy: r.copy_path !== null
      })
    : null;
}
// 作業中か、エンジンが確認の答えを待っている。このあいだは、作業するフォルダを変えられない
export function holds(db: Db, key: string) {
  const state = currentRun(db, key)?.state;
  return (
    state === "working" ||
    state === "queued" ||
    !!one(db, "SELECT 1 FROM requests WHERE item_id=? AND state='pending'", key)
  );
}
function proposal(db: Db, key: string) {
  const p = one(db, "SELECT * FROM proposals WHERE item_id=? AND state='open'", key);
  if (!p) return null;
  const options = all(db, "SELECT * FROM options WHERE proposal_id=? ORDER BY seq", p.id!).map((o) => ({
    ...o,
    recovery: json(o.recovery),
    event: json(o.event),
    recommended: !!o.recommended,
    recommend_reason: o.recommend_reason
  }));
  return Proposal.parse({
    ...p,
    options,
    recommend_reason: options.find((o) => o.recommended)?.recommend_reason ?? null
  });
}
// いちばん新しい提案の予定。選んだものがあればそれ、なければ1つめ
function eventChange(db: Db, key: string) {
  return json(
    one(
      db,
      `SELECT o.event FROM options o LEFT JOIN decisions d ON d.option_id=o.id AND d.undone_at IS NULL
       WHERE o.proposal_id=(SELECT id FROM proposals WHERE item_id=? ORDER BY rowid DESC LIMIT 1) AND o.event IS NOT NULL
       ORDER BY d.id IS NULL,o.seq LIMIT 1`,
      key
    )?.event
  );
}
export function currentDraft(db: Db, key: string) {
  return one(
    db,
    `SELECT id message_id,"to",body,send_label,engine FROM messages WHERE item_id=? AND kind='draft' ORDER BY seq DESC LIMIT 1`,
    key
  );
}
export function detail(db: Db, row: Row) {
  const item = summary(row),
    key = item.id;
  const draft = currentDraft(db, key);
  const request = one(
    db,
    "SELECT * FROM requests WHERE item_id=? AND state='pending' ORDER BY created_at LIMIT 1",
    key
  );
  const talk = conversation(db, key);
  const plans = "SELECT id||'_report' FROM runs WHERE item_id=?";
  const plan = json(
    one(
      db,
      "SELECT a.data FROM artifacts a JOIN runs r ON a.id=r.id||'_report' WHERE r.item_id=? ORDER BY r.rowid DESC LIMIT 1",
      key
    )?.data
  ) as { steps: { name: string; estimate: string }[] } | null;
  const artifacts = all(
    db,
    `SELECT * FROM artifacts WHERE item_id=? AND id NOT IN (${plans}) ORDER BY rowid`,
    key,
    key
  ).map(artifact);
  // 同じ1通では、絵や試作品、作業の差分、ほかの順。落ちたチェックがあれば、それを先に見せて、差分は最後
  for (const diff of artifacts.filter((a) => a.message_id && a.id.endsWith("_code_change"))) {
    const same = artifacts.filter((a) => a.message_id === diff.message_id);
    if (same.length < 2) continue;
    const failed = same.some(
      ({ content }) => content.kind === "test_result" && content.rows.some((r) => r.failed)
    );
    const rank = (a: Artifact) =>
      a === diff ? (failed ? 3 : 1) : ["image", "prototype", "comparison"].includes(a.content.kind) ? 0 : 2;
    same.sort((a, b) => rank(a) - rank(b));
    let index = 0;
    for (const [i, a] of artifacts.entries())
      if (a.message_id === diff.message_id) artifacts[i] = same[index++]!;
  }
  return ItemDetail.parse({
    item,
    messages: messages(db, key),
    current_from_seq: row.current_from_seq,
    artifacts,
    todo: plan?.steps.map((s) => ({ text: s.name, done: s.estimate !== "" })) ?? [],
    picks: all(
      db,
      `SELECT o.label,o.label=o.result_text own,d.at FROM decisions d JOIN options o ON o.id=d.option_id
       WHERE d.item_id=? AND d.undone_at IS NULL AND d.reply_text IS NULL ORDER BY d.rowid`,
      key
    ).map((p) => ({ ...p, own: !!p.own })),
    proposal: proposal(db, key),
    request: request ? { ...request, answers: json(request.engine_options) } : null,
    draft: draft ?? null,
    // カレンダーへの返事は、任せる範囲を持たない（いつも本人が決める）
    sending:
      draft && item.sender && item.connector_id && !talk?.event
        ? sendingChoice(db, item.connector_id, item.sender)
        : null,
    cc: copies(db, key),
    event: talk?.event ?? null,
    change: eventChange(db, key),
    decision:
      one(
        db,
        "SELECT d.*,o.label chosen_label FROM decisions d LEFT JOIN options o ON o.id=d.option_id WHERE d.item_id=? AND d.undone_at IS NULL ORDER BY d.rowid DESC LIMIT 1",
        key
      ) ?? null,
    run: currentRun(db, key),
    automation_id: row.automation_id ?? null,
    trigger:
      one(
        db,
        "SELECT i.id item_id,i.source,i.sender_name sender,i.title,i.arrived_at at FROM items i WHERE i.id=? AND i.deleted_at IS NULL AND i.origin='connector'",
        row.parent_item_id ?? null
      ) ?? null,
    // 返信に付けたピンは、ほかのチャットを開いていても外れない。だから、全部のチャットの分を渡す
    pins: all(db, "SELECT * FROM pins WHERE item_id=? ORDER BY n", key).map(pinFromRow),
    ask: {
      reads: row.ask_reads ?? "",
      suggestions: json(row.ask_suggestions) ?? [],
      chat_id: row.ask_chat_id ?? null,
      turns: all(
        db,
        "SELECT * FROM ask_turns WHERE item_id=? AND chat_id=? ORDER BY seq",
        key,
        row.ask_chat_id ?? null
      ).map(askTurnFromRow),
      chats: askChats(db, key)
    }
  });
}
