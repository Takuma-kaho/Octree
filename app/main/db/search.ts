import type { Project } from "@shared/model/world";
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

// 自動選択では、同じ言葉を何度書いても点を増やさない（処理ロジック3-1）。
const common = new Set(
  "確認 修正 変更 追加 対応 調査 作業 実装 更新 削除 改善 表示 画面 内容 部分 問題 不具合 必要 お願い 今日 至急 テスト エラー fix check please the and for update add change this that"
    .split(" ")
    .map(fold)
);
const weak = new Set(
  "ボタン フォーム ページ デザイン サイト ファイル ログイン メニュー button form page login"
    .split(" ")
    .map(fold)
);
function terms(text: string) {
  return new Set(
    (text.normalize("NFKC").match(/[\p{Script=Han}々]{2,}|[ァ-ヶー]{2,}|[a-zA-Z][a-zA-Z0-9]{2,}/gu) ?? [])
      .map(fold)
      .filter((w) => !common.has(w))
  );
}
export function automaticProject(db: Db, active: Project[], text: string) {
  const query = fold(text);
  const named = active
    .filter((p) => query.includes(fold(p.name)))
    .sort((a, b) => b.name.length - a.name.length);
  if (named.length) return named[0]!.name.length === named[1]?.name.length ? undefined : named[0];
  const words = [...terms(text)].slice(0, 8);
  if (!words.length || !active.length) return;
  const scores = new Map<string, number>();
  function score(key: string, source: string, folder = false) {
    const value = fold(source);
    let points = 0;
    for (const word of words) {
      if (!value.includes(word)) continue;
      points += weak.has(word) ? 1 : folder || word.length >= 4 ? 5 : 3;
    }
    scores.set(key, Math.max(scores.get(key) ?? 0, points));
  }
  for (const p of active)
    for (const f of p.folders) {
      score(p.id, f.path.split("/").filter(Boolean).at(-1) ?? "", true);
      if (f.github_repo)
        score(
          p.id,
          f.github_repo
            .split("/")
            .at(-1)!
            .replace(/\.git$/, ""),
          true
        );
    }
  // 頻出語は候補を途中で切ると偏るため、語ごと除く。
  const keys = new Set<string>();
  for (const w of words) {
    const short = [...w].length < 3;
    const hits = all(
      db,
      `SELECT item_id FROM search_index WHERE ${short ? "instr(title,?) OR instr(body,?)" : "search_index MATCH ?"} LIMIT 129`,
      ...(short ? [w, w] : ['{title body} : "' + w + '"'])
    );
    if (hits.length <= 128) for (const hit of hits) keys.add(String(hit.item_id));
  }
  if (keys.size) {
    const rows = all(
      db,
      `SELECT i.project_id,i.title,(SELECT group_concat(m.body,char(10)) FROM messages m WHERE m.item_id=i.id AND m.author_kind='user' AND m.kind='message') request
 FROM items i WHERE i.id IN (${[...keys].map(() => "?").join(",")}) AND i.deleted_at IS NULL AND i.state!='hidden' AND i.project_id IS NOT NULL AND i.origin='user'`,
      ...keys
    );
    for (const row of rows)
      score(String(row.project_id), String(row.title) + "\n" + String(row.request ?? ""));
  }
  const ranked = active
    .map((project) => ({ project, points: scores.get(project.id) ?? 0 }))
    .sort((a, b) => b.points - a.points);
  const best = ranked[0]!;
  return best.points >= 5 && best.points >= 2 * (ranked[1]?.points ?? 0) ? best.project : undefined;
}
