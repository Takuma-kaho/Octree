import type { ItemSummary } from "@shared/model/item";
import type { OpOutput } from "@shared/ops";
import { all, one, run, type Db } from ".";
import { itemRow, summary } from "./items";

export const fold = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96));
const graphemes = new Intl.Segmenter("ja", { granularity: "grapheme" });
type Range = [number, number];
// 検索は全文で正規化し、位置だけを元の書記素の両端へ戻す（検索の濁点対策）。
export function ranges(text: string, words: string[]): Range[] {
  const s = fold(text),
    spans: Range[] = [],
    hits: Range[] = [];
  for (const { index, segment } of graphemes.segment(text)) {
    const end = index + segment.length;
    for (let i = 0; i < fold(segment).length; i++) spans.push([index, end]);
  }
  for (const word of words) {
    if (!word) continue;
    for (let i = s.indexOf(word); i >= 0; i = s.indexOf(word, i + 1)) {
      hits.push([spans[i]?.[0] ?? 0, spans[i + word.length - 1]?.[1] ?? text.length]);
    }
  }
  const result: Range[] = [];
  for (const hit of hits.sort((a, b) => a[0] - b[0])) {
    const last = result.at(-1);
    if (last && hit[0] <= last[1]) last[1] = Math.max(last[1], hit[1]);
    else result.push(hit);
  }
  return result;
}
const names = {
  claude_code: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  gmail: "Gmail",
  slack: "Slack",
  x: "X",
  github: "GitHub",
  google_calendar: "Google Calendar",
  notion: "Notion",
  linear: "Linear",
  discord: "Discord"
};
export const sourceName = (item: ItemSummary) => names[item.source];
function lines(db: Db, key: string) {
  return all(
    db,
    `SELECT headline,body FROM messages WHERE item_id=? AND kind NOT IN ('work_log','command','outcome') UNION ALL
    SELECT NULL,json_extract(c.value,'$.body') FROM messages m,json_each(m.comments) c WHERE m.item_id=?
    UNION ALL SELECT NULL,reply_text FROM decisions WHERE item_id=? AND kind IN ('reply','instruct') AND undone_at IS NULL`,
    key,
    key,
    key
  )
    .flatMap((m) => [m.headline, m.body])
    .filter((s): s is string => typeof s === "string")
    .flatMap((s) => s.split("\n\n"));
}
export function reindex(db: Db, key: string) {
  run(db, "DELETE FROM search_index WHERE item_id=?", key);
  const r = itemRow(db, key);
  if (!r || r.state === "hidden") return;
  const item = summary(r);
  const project = one(db, "SELECT name FROM projects WHERE id=?", item.project_id)?.name;
  run(
    db,
    "INSERT INTO search_index VALUES (?,?,?,?,?)",
    key,
    fold(item.title),
    fold(lines(db, key).join("\n")),
    fold([item.sender, sourceName(item)].join("\n")),
    fold(String(project ?? ""))
  );
}
function excerpt(lines: string[], words: string[]) {
  for (const w of words) {
    const line = lines.find((s) => fold(s).includes(w));
    if (!line) continue;
    const at = ranges(line, [w])[0]?.[0] ?? 0;
    const text = (at > 12 ? "…" : "") + line.slice(Math.max(0, at - 12), at + 60);
    return { text, ranges: ranges(text, words) };
  }
  return null;
}
export function search(db: Db, query: string): OpOutput<"search"> {
  const words = [...new Set(fold(query).split(/\s+/).filter(Boolean))];
  const params: string[] = [];
  const clauses = words.map((w) => {
    if ([...w].length >= 3) {
      params.push('"' + w.replaceAll('"', '""') + '"');
      return "search_index MATCH ?";
    }
    params.push("%" + w.replace(/[!%_]/g, "!$&") + "%");
    return "(title||char(10)||body||char(10)||sender||char(10)||project) LIKE ? ESCAPE '!'";
  });
  const found = words.length
    ? all(
        db,
        `SELECT item_id,title,body,sender FROM search_index WHERE ${clauses.join(" AND ")}`,
        ...params
      ).filter((row) =>
        words.some((w) => [row.title, row.body, row.sender].some((v) => String(v).includes(w)))
      )
    : all(
        db,
        "SELECT id item_id FROM items WHERE opened_order IS NOT NULL AND state!='hidden' AND deleted_at IS NULL ORDER BY opened_order DESC LIMIT 5"
      );
  const items = found
    .map((r) => summary(itemRow(db, String(r.item_id))!))
    .map((item) => {
      const sender = item.sender ?? sourceName(item);
      const missing = words.filter((w) => !fold(item.title).includes(w) && !fold(sender).includes(w));
      return {
        item,
        title_ranges: ranges(item.title, words),
        sender_ranges: ranges(sender, words),
        excerpt: missing.length ? excerpt(lines(db, item.id), missing) : null
      };
    });
  const rank = (hit: (typeof items)[number]) =>
    hit.title_ranges.length ? 0 : hit.sender_ranges.length ? 1 : 2;
  if (words.length) items.sort((a, b) => rank(a) - rank(b) || b.item.arrived_at - a.item.arrived_at);
  const projects = words.length
    ? all(db, "SELECT * FROM projects WHERE state='active' ORDER BY sort")
        .filter((p) => words.every((w) => fold(String(p.name)).includes(w)))
        .map((p) => ({ project_id: String(p.id), name_ranges: ranges(String(p.name), words) }))
    : [];
  return { items, projects };
}
