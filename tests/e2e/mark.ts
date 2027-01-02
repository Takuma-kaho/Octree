import { DatabaseSync } from "node:sqlite";

// データにある文字を全部、記号の混ざった文に書きかえ、どの画面でも文字のまま出ることを確かめる。
// 画面や項目が増えても、書き忘れた esc をここで見つける（コーディング規約 4-1）
export const MARK = `<b data-leak>"' data-leak="1" data-leak='1'</b>`;

// 人が書いた文。訳の型（Running {x}）と同じ形にしておき、訳されずにそのまま出ることも確かめる
const WRITTEN = new Set([
  "items.title",
  "items.sender_name",
  "messages.body",
  "messages.headline",
  "projects.name",
  "automations.text",
  "rules.text"
]);

// 作業の記録（Read 14 files など）は、画面の言葉として訳す
const LOG = /^((Read|Changed|Updated) \d|\d+ agents?$)/;

// 決まった値、場所、番号。書きかえると、データとして読めなくなる
const FIXED =
  /(^|_)(id|key|kind|state|engine|source|service|src|image|form|sign|zone|hash|ref|path|efforts|days|found_in|answer)$|^(op|url|to_at)$/;
const deep = (v: unknown, name = ""): unknown => {
  if (typeof v === "string") return FIXED.test(name) || v === "" ? v : v + MARK;
  if (Array.isArray(v)) return v.map((x) => deep(x, name));
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, k)]));
  return v;
};

// 表にある文字の項目を全部書きかえる。値が決まっている項目は CHECK が断るので、そのまま残る
export function markAll(file: string): Set<string> {
  const db = new DatabaseSync(file);
  const marked = new Set<string>();
  const skip =
    /^(settings|logs|op_receipts|undo_changes|effect_outbox|run_events|search_index.*|demo_.*|sync_state|learning_counts)$/;
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all();
  for (const { name: table } of tables) {
    if (skip.test(String(table))) continue;
    const columns = db.prepare(`PRAGMA table_info("${String(table)}")`).all();
    for (const { name: column, type } of columns) {
      const at = String(column);
      if (type !== "TEXT" || FIXED.test(at)) continue;
      for (const { rowid, value } of db
        .prepare(`SELECT rowid, "${at}" value FROM "${String(table)}"`)
        .all()) {
        if (typeof value !== "string" || value === "") continue;
        const json = /^[[{]/.test(value);
        try {
          db.prepare(`UPDATE "${String(table)}" SET "${at}"=? WHERE rowid=?`).run(
            json
              ? JSON.stringify(deep(JSON.parse(value), at))
              : (WRITTEN.has(`${String(table)}.${at}`) && !LOG.test(value) ? "Running " : "") + value + MARK,
            rowid ?? null
          );
          marked.add(`${String(table)}.${at}`);
        } catch {
          break; // 決まった値しか入らない項目
        }
      }
    }
  }
  db.close();
  return marked;
}
