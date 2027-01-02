import { isAbsolute } from "node:path";
import { appCanRead } from "../db/access";
import type { WorkingFolder } from "../files/names";
import type { OpParsed } from "@shared/ops";
import type { itemOps } from "@shared/ops/items";
import { all, one, run, update, type Db } from "../db";
import { saveDraft, artifact, detail, itemColumns, itemRow, runWithFolder, summary } from "../db/items";
import { notices, overview, projects, rules } from "../db/world";
import { policies, setPolicy } from "../db/policies";
import { search } from "../db/search";
import { changeSettings } from "../db/settings";
import { changed, fail, getItem, required, type Context } from "./context";
import { decide, priority, saveReplyDraft } from "./decisions";
import { reviewWaiting } from "./outbox";
import { move } from "./move";
import { undo, unhide } from "./undo";
import { services, type Operations } from "./services";
import { conversation } from "../db/conversations";

type Supported =
  | "open_notification_settings"
  | keyof typeof itemOps
  | "list_rules"
  | "list_projects"
  | "set_setting"
  | "set_policy";

export function itemFolder(db: Db, item_id: string): WorkingFolder | null {
  const row = runWithFolder(db, { item_id });
  if (!row) return null;
  const copy = typeof row.copy_path === "string" && isAbsolute(row.copy_path) ? row.copy_path : null;
  const original = String(row.folder ?? "");
  return { path: copy ?? original, original: copy ? original : null, scratch: !row.project_id };
}

function project(db: Db, key: string) {
  return required(one(db, "SELECT id FROM projects WHERE id=?", key));
}
function settings(ctx: Context, input: OpParsed<"set_setting">) {
  const settings = changeSettings(ctx.db, input.changes, ctx.now);
  ctx.events.push({ type: "settings.changed", settings });
  return { settings };
}
export const handlers: Operations<Supported> = {
  list_editors: ({ editors }) => ({ editors: required(editors) }),
  // アプリが開くのを待つのは入口（entry.ts）
  open_folder: () => ({}),
  find_files: ({ foundFiles }) => required(foundFiles),
  read_file: ({ file }) => required(file),
  open_notification_settings({ db }) {
    services(db).dialogs.openNotificationSettings?.();
    return {};
  },
  cancel_auto_merge(ctx, { item_id }) {
    getItem(ctx.db, item_id);
    update(ctx.db, "pulls", item_id, { auto_merge: false });
    return { item: changed(ctx, item_id) };
  },
  get_overview: ({ db, now }) => overview(db, now),
  list_projects: ({ db }) => ({ projects: projects(db) }),
  list_rules: ({ db }) => ({ rules: rules(db) }),
  list_items({ db, caller, now }, { state, project_id, cursor }) {
    if (cursor !== null && !/^(0|[1-9]\d{0,8})$/.test(cursor))
      fail("invalid_request", "Use next_cursor from the previous page.");
    const offset = Number(cursor ?? 0);
    const page = all(
      db,
      `SELECT ${itemColumns} FROM items WHERE deleted_at IS NULL AND (? IS NULL OR client_app_id IS NULL OR (client_app_id=? AND NOT EXISTS(SELECT 1 FROM decisions d WHERE d.item_id=items.id AND d.undone_at IS NULL AND d.commit_at>?))) AND (? OR connector_id IS NULL OR connector_id IN (SELECT id FROM connectors WHERE enabled AND agents_allowed AND state='connected')) AND (? IS NULL OR state=?) AND (? IS NULL OR project_id=?) ORDER BY arrived_at DESC,rowid LIMIT 21 OFFSET ?`,
      caller.actor === "other_app" ? caller.id : null,
      caller.actor === "other_app" ? caller.id : null,
      now,
      Number(caller.actor === "user"),
      state,
      state,
      project_id,
      project_id,
      offset
    );
    return {
      items: page.slice(0, 20).map(summary),
      next_cursor: page.length > 20 ? String(offset + 20) : null
    };
  },
  get_item({ db, caller, now }, { item_id }) {
    if (caller.actor === "other_app" && !appCanRead(db, caller.id, item_id, now)) fail("not_found");
    const value = detail(db, required(itemRow(db, item_id)));
    // 相談は本人だけのもの。作業のエージェントにも、ほかのアプリにも、中身も履歴も渡さない
    if (caller.actor !== "user") {
      value.ask = { reads: "", suggestions: [], chat_id: null, turns: [], chats: [] };
      for (const m of value.messages) m.attachments = m.attachments.filter((a) => a.kind !== "chat");
    }
    return value;
  },
  get_artifact({ db, caller, now }, { artifact_id }) {
    const found = artifact(
      required(
        one(
          db,
          "SELECT a.* FROM artifacts a JOIN items i ON i.id=a.item_id WHERE a.id=? AND i.deleted_at IS NULL",
          artifact_id
        )
      )
    );
    if (caller.actor === "other_app" && !appCanRead(db, caller.id, found.item_id, now)) fail("not_found");
    return found;
  },
  search({ db, caller, now }, { query }) {
    if (query.includes("\0")) fail("invalid_request", "Remove the null character from the search text.");
    const result = search(db, query);
    if (caller.actor !== "user") {
      const allowed = new Set(
        all(db, "SELECT id FROM connectors WHERE enabled AND agents_allowed AND state='connected'").map(
          (c) => c.id
        )
      );
      result.items = result.items
        .filter(
          ({ item }) =>
            (!item.connector_id || allowed.has(item.connector_id)) &&
            (caller.actor !== "other_app" || appCanRead(db, caller.id, item.id, now))
        )
        .slice(0, 20);
    }
    return result;
  },
  set_view: settings,
  set_setting: settings,
  set_policy(ctx, input) {
    const { db, events, now } = ctx;
    required(one(db, "SELECT id FROM connectors WHERE id=?", input.connector_id));
    if (
      input.kind === "send_reply" ? !input.target?.trim() : !["post", "merge", "comment"].includes(input.kind)
    )
      fail("invalid_request", "Choose a recipient and a supported action.");
    setPolicy(db, input, now);
    const returned_item_ids = reviewWaiting(ctx);
    const list = policies(db);
    events.push({ type: "world.changed", lists: { policies: list } });
    for (const r of all(
      db,
      "SELECT id FROM items WHERE connector_id=? AND sender_name=? AND deleted_at IS NULL",
      input.connector_id,
      input.target
    ))
      events.push({ type: "item.detail_changed", item_id: String(r.id) });
    return { policies: list, returned_item_ids };
  },
  decide: (ctx, input) => decide(ctx, { name: "decide", input }),
  answer_request: (ctx, input) => decide(ctx, { name: "answer_request", input }),
  reply: (ctx, input) => decide(ctx, { name: "reply", input }),
  reply_by_voice: (ctx, input) => decide(ctx, { name: "reply_by_voice", input }),
  mark_done: (ctx, input) => decide(ctx, { name: "mark_done", input }),
  hide: (ctx, input) => decide(ctx, { name: "hide", input }),
  list_hidden({ db }) {
    const rows = all(
      db,
      `SELECT i.*,d.decided_by,d.reply_text FROM items i
      LEFT JOIN decisions d ON d.rowid=(SELECT rowid FROM decisions
        WHERE item_id=i.id AND kind='hide' AND undone_at IS NULL ORDER BY at DESC,rowid DESC LIMIT 1)
      WHERE i.state='hidden' AND i.deleted_at IS NULL
      ORDER BY coalesce(d.at,i.state_changed_at) DESC,d.rowid DESC,i.rowid DESC`
    );
    return {
      items: rows.map((row) => ({
        item: summary(row),
        by: row.decided_by === "policy" ? "rule" : "user",
        reason:
          row.decided_by === "user" && typeof row.reply_text === "string"
            ? row.reply_text.trim() || null
            : null
      }))
    };
  },
  unhide: (ctx, { item_id }) => unhide(ctx, item_id),
  undo: (ctx, { undo_id }) => undo(ctx, undo_id),
  set_priority: priority,
  set_cc(ctx, { item_id, address, included }) {
    const { db } = ctx;
    const talk = required(conversation(db, item_id));
    if (getItem(db, item_id).state !== "needs_decision") fail("duplicate");
    if (!talk.reply?.cc.some((p) => p.address === address)) fail("not_found");
    const off = talk.cc_off.filter((a) => a !== address);
    run(
      db,
      "UPDATE conversations SET cc_off=? WHERE item_id=?",
      JSON.stringify(included ? off : [...off, address]),
      item_id
    );
    return { item: changed(ctx, item_id, true) };
  },
  save_draft(ctx, { item_id, body }) {
    if (Buffer.byteLength(body) > 1048576) fail("too_large", "Shorten the draft.");
    const item = getItem(ctx.db, item_id);
    if (
      item.state !== "needs_decision" ||
      one(ctx.db, "SELECT id FROM outbound WHERE item_id=? AND state='waiting'", item_id)
    )
      fail("invalid_request");
    if (ctx.caller.actor === "other_app" && (services(ctx.db).live || item.app)) {
      if (!one(ctx.db, "SELECT 1 FROM items WHERE id=? AND client_app_id=?", item_id, ctx.caller.id))
        fail("not_allowed");
      if (!saveDraft(ctx.db, item, body, ctx.now, ctx.caller))
        fail("not_allowed", "The user edited this draft.");
    } else saveReplyDraft(ctx, item, body);
    return { item: changed(ctx, item_id, true) };
  },
  move_to_project: move,
  set_mode(ctx, { item_id, mode }) {
    update(ctx.db, "items", item_id, { mode });
    return { item: changed(ctx, item_id) };
  },
  mark_read(ctx, { item_id }) {
    update(ctx.db, "items", item_id, { unread: false });
    return { item: changed(ctx, item_id) };
  },
  mark_unread(ctx, { item_id }) {
    update(ctx.db, "items", item_id, { unread: true });
    return { item: changed(ctx, item_id) };
  },
  mark_project_read(ctx, { project_id }) {
    project(ctx.db, project_id);
    const rows = all(
      ctx.db,
      "UPDATE items SET unread=0 WHERE project_id=? AND unread AND deleted_at IS NULL RETURNING id",
      project_id
    );
    for (const row of rows) changed(ctx, String(row.id));
    return { changed: rows.length };
  },
  open_in_source({ db }, { item_id, reply }) {
    const item = getItem(db, item_id);
    if (
      item.connector_id &&
      !one(db, "SELECT id FROM connectors WHERE id=? AND enabled AND state='connected'", item.connector_id)
    )
      fail("not_connected", "Reconnect the account first.");
    if (item.connector_id && services(db).hub) {
      const talk = conversation(db, item_id);
      const post = talk?.reply?.meta.post;
      // X が受け取らない返信は、下書きを入れた X の画面から本人が送る
      const url =
        reply && item.source === "x" && post
          ? "https://x.com/intent/tweet?" +
            new URLSearchParams({
              in_reply_to: post,
              text: String(
                one(
                  db,
                  "SELECT body FROM messages WHERE item_id=? AND kind='draft' ORDER BY seq DESC LIMIT 1",
                  item_id
                )?.body ?? ""
              )
            }).toString()
          : required(talk?.url);
      if (!URL.canParse(url) || new URL(url).protocol !== "https:") fail("invalid_request");
      services(db).dialogs.openExternal?.(new URL(url).href);
    }
    return {};
  },
  dismiss_notice({ db, now, events }, { notice_id }) {
    if (
      !run(
        db,
        "UPDATE connectors SET notice_dismissed_at=? WHERE id=? AND state='expired' AND notice_dismissed_at IS NULL",
        now,
        notice_id
      ).changes
    )
      fail("not_found");
    events.push({ type: "world.changed", lists: { notices: notices(db) } });
    return {};
  }
};
