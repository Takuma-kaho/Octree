import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { weakest } from "../policy";
import { Trust, type ErrorCode } from "@shared/codes";
import { ItemSummary, type ItemDetail } from "@shared/model/item";
import { OPS, type OpName } from "@shared/ops";
import { all, one, update, type Db } from "../db";
import { readAttachment, imageType } from "../files/storage";
import { services } from "../ops/services";
import { search } from "../db/search";
import { type Identity, appCanRead, authorize, identify, itemTrust } from "../db/access";

export const MAX_BYTES = 5 * 1024 * 1024;
const messages: Partial<Record<ErrorCode, string>> = {
  not_allowed:
    "Missing or invalid key. Ask the user to connect this app in Settings › Providers › Use Octree from outside.",
  paused: "The user has paused this app.",
  over_limit: "This needs a higher access level. Use ask_decision to ask the user instead.",
  human_only: "Only the user can do this.",
  invalid_request: "Check the operation arguments and try again.",
  not_found: "No request with this id.",
  too_large: "Artifact is too large. Send a link instead.",
  busy: "Too many requests. Try again in 60 seconds."
};
export function error(code: ErrorCode, hint?: string) {
  const message = messages[code] ?? "The operation could not be completed.";
  return {
    code,
    message,
    retryable: code === "busy",
    hint: hint ?? messages[code] ?? "Refresh the item and check its state."
  };
}
export function result(data: Record<string, unknown>, isError = false): CallToolResult {
  const text = JSON.stringify(data);
  if (Buffer.byteLength(text) > MAX_BYTES) return result(error("too_large"), true);
  return { isError, content: [{ type: "text", text }] };
}

const iso = (time: number) => new Date(time).toISOString();
function separate(trust: Trust, fields: Record<string, unknown>) {
  return trust === "external_untrusted" ? { trust, untrusted_text: fields } : { trust, ...fields };
}
function page<T>(rows: T[], offset: number) {
  return {
    rows: rows.slice(offset, offset + 20),
    next_cursor: rows.length > offset + 20 ? String(offset + 20) : null
  };
}
export function present(
  db: Db,
  runId: string,
  name: OpName,
  value: unknown,
  offset: number,
  input: Record<string, unknown>,
  identity: Identity = { actor: "agent", id: runId },
  now = Date.now()
) {
  const source = (key: string) => seen(itemTrust(db, key));
  // 外から来た文を読んだ作業は、以後それを前提に扱う
  function seen(trust: Trust) {
    if (identity.actor === "agent" && trust === "external_untrusted") update(db, "runs", runId, { trust });
    return trust;
  }
  function summary(item: ItemSummary, detail?: ItemDetail) {
    const trust = source(item.id);
    const facts = { priority: item.priority, arrived_at: iso(item.arrived_at), project_id: item.project_id };
    const more = detail
      ? detail.artifacts.map((a) => ({ tool: "get_artifact", artifact_id: a.id }))
      : [{ tool: "get_item", item_id: item.id }];
    const history = detail
      ? all(
          db,
          `SELECT d.id,d.kind,d.at,o.label chosen_label,d.reply_text FROM decisions d
      LEFT JOIN options o ON d.option_id=o.id WHERE d.item_id=? AND d.undone_at IS NULL ORDER BY d.at DESC,d.rowid DESC LIMIT 21 OFFSET ?`,
          item.id,
          offset
        )
      : [];
    const next_cursor =
      detail && (detail.messages.length > offset + 20 || history.length > 20) ? String(offset + 20) : null;
    return {
      id: item.id,
      kind: item.source,
      state: item.state,
      key_facts: facts,
      more,
      ...(detail ? { next_cursor } : {}),
      ...separate(trust, {
        title: item.title,
        summary: item.ai_line?.slice(0, 500),
        sender: item.sender,
        ...(detail
          ? {
              // その日のほかの予定まで、案件を読むだけの相手に見せない
              proposal: detail.proposal && {
                ...detail.proposal,
                options: detail.proposal.options.map((o) => ({ ...o, event: undefined }))
              },
              draft: detail.draft?.body,
              messages: detail.messages
                .slice()
                .reverse()
                .slice(offset, offset + 20)
                .reverse()
                .map((m) => ({ id: m.id, kind: m.kind, at: iso(m.at), headline: m.headline, body: m.body })),
              history: history.slice(0, 20).map((d) => ({ ...d, at: iso(Number(d.at)) })),
              artifacts: detail.artifacts.map((a) => ({ id: a.id, kind: a.content.kind, name: a.name }))
            }
          : {})
      })
    };
  }
  if (name === "search_connector" || name === "read_connector")
    return separate("external_untrusted", OPS[name].output.parse(value));
  if (name === "list_items") {
    const { items, next_cursor } = OPS.list_items.output.parse(value);
    return { items: items.map((i) => summary(i)), next_cursor };
  }
  if (name === "search") {
    const { items } = OPS.search.output.parse(value);
    // 操作の入口が先頭20件で切るため、続きは同じ検索結果を案件ごとの認可に通す。
    let hits = items;
    if (items.length === 20) {
      const caller = identify(db, identity);
      if (!caller) return { items: [], next_cursor: null };
      hits = search(db, OPS.search.input.parse(input).query).items.filter(
        ({ item }) =>
          (caller.actor !== "other_app" || appCanRead(db, caller.id, item.id, now)) &&
          authorize(db, caller, "get_item", { item_id: item.id }).result === "allow"
      );
    }
    const { rows, next_cursor } = page(hits, offset);
    return { items: rows.map((i) => summary(i.item)), next_cursor };
  }
  if (name === "get_item") {
    const detail = OPS.get_item.output.parse(value);
    return summary(detail.item, detail);
  }
  if (name === "get_artifact") {
    const a = OPS.get_artifact.output.parse(value);
    const content =
      a.content.kind === "image"
        ? {
            ...a.content,
            images: a.content.images.map(({ label, src }) => {
              if (!src.startsWith("file:" + a.item_id + "/")) return { label };
              const bytes = readAttachment(services(db).storage.root, src.slice(5));
              const type = imageType(bytes);
              return type ? { label, mime: "image/" + type, data: bytes.toString("base64") } : { label };
            })
          }
        : a.content;
    return {
      id: a.id,
      item_id: a.item_id,
      kind: a.content.kind,
      ...separate(source(a.item_id), { title: a.name, content })
    };
  }
  if (name === "list_projects") {
    const { rows, next_cursor } = page(OPS.list_projects.output.parse(value).projects, offset);
    return {
      projects: rows.map(({ id, name, folders }) => ({
        id,
        name,
        folders: folders.map((f) => ({ id: f.id, path: f.path }))
      })),
      next_cursor
    };
  }
  if (name === "list_rules") {
    const { rows, next_cursor } = page(OPS.list_rules.output.parse(value).rules, offset);
    return {
      rules: rows.map(({ id, kind, text, enabled }) => {
        const row = one(db, "SELECT origin_item_id,trust FROM rules WHERE id=?", id);
        // もとの案件を片付けたあとは、そのとき残した出どころ
        const trust = seen(
          weakest(
            Trust.nullable().parse(row?.trust ?? null) ?? "user",
            row?.origin_item_id ? itemTrust(db, String(row.origin_item_id)) : "user"
          )
        );
        return { id, kind, enabled, ...separate(trust, { text }) };
      }),
      next_cursor
    };
  }
  if (name === "search_decisions") {
    const { history, next_cursor } = OPS.search_decisions.output.parse(value);
    return {
      history: history.map(({ id, item_id, kind, at, trust, ...fields }) => ({
        id,
        item_id,
        kind,
        at: iso(at),
        ...separate(trust, fields)
      })),
      next_cursor
    };
  }
  if (name === "get_decision" || name === "wait_for_decision") {
    const { request_id, state, trust, option_id, ...fields } = OPS.get_decision.output.parse(value);
    return {
      request_id,
      state,
      option_id,
      ...separate(trust, fields),
      hint:
        state === "waiting"
          ? "Still waiting. Call wait_for_decision again or check later."
          : state === "dismissed"
            ? "The user dismissed this request."
            : undefined
    };
  }
  if (value && typeof value === "object" && "item" in value) {
    const item = ItemSummary.parse(value.item);
    return { id: item.id, state: item.state, more: [{ tool: "get_item", item_id: item.id }] };
  }
  return value as Record<string, unknown>;
}
