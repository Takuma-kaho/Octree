import { all, json, one, type Db } from "../db";
import { askTurnFromRow, detail, itemColumns, pinFromRow } from "../db/items";
import { automations, projects, rules } from "../db/world";
import { getSettings } from "../db/settings";
import { readAttachment } from "./storage";
import { writeZip } from "./zip";

export function exportData(db: Db, root: string, path: string, now: number, appVersion: string) {
  const files = new Set<string>();
  const items = all(db, `SELECT ${itemColumns} FROM items WHERE deleted_at IS NULL`).map((row) => {
    const { item, messages, artifacts, ask } = detail(db, row);
    // 画面に出ていない相談も、やり取りとピンをチャットのIDでたどれるようにする。
    ask.turns = all(db, "SELECT * FROM ask_turns WHERE item_id=? ORDER BY seq", item.id).map(askTurnFromRow);
    const pins = all(db, "SELECT * FROM pins WHERE item_id=? ORDER BY chat_id,n", item.id).map((p) => ({
      ...pinFromRow(p),
      chat_id: p.chat_id
    }));
    for (const file of all(
      db,
      "SELECT json_extract(f.value,'$.src') src FROM artifacts a,json_each(a.pages) f WHERE f.type='object' AND a.item_id=? AND a.kind='prototype'",
      item.id
    ))
      files.add(String(file.src).slice(5));
    for (const a of artifacts) {
      const c = a.content;
      if (c.kind === "file") files.add(c.src.slice(5));
      if (c.kind === "image")
        for (const image of c.images) if (image.src.startsWith("file:")) files.add(image.src.slice(5));
    }
    for (const { image } of messages) if (image?.src?.startsWith("file:")) files.add(image.src.slice(5));
    for (const t of ask.turns)
      for (const a of t.attachments) if (a.src?.startsWith("file:")) files.add(a.src.slice(5));
    const sent = all(
      db,
      `SELECT id,decision_id,kind,"to",sent_at,payload FROM outbound WHERE item_id=? AND state='sent'`,
      item.id
    ).map(({ payload, ...rest }) => ({ ...rest, payload: json(payload) }));
    const decisions = all(db, "SELECT * FROM decisions WHERE item_id=? ORDER BY rowid", item.id);
    return {
      ...item,
      messages: messages.map((m) => ({ ...m, author_address: null })),
      artifacts: artifacts.map((a) =>
        a.content.kind === "prototype" && !a.content.demo
          ? { ...a, pages: json(one(db, "SELECT pages FROM artifacts WHERE id=?", a.id)?.pages) }
          : a
      ),
      ask,
      pins,
      decisions,
      sent
    };
  });
  const jobs = automations(db);
  for (const job of jobs) for (const a of job.attachments) files.add(a.src.slice(5));
  // ログイン情報を含む表は読まず、本文中に紛れたメールアドレスも除く。
  const body = JSON.stringify(
    {
      format: 1,
      exportedAt: new Date(now).toISOString(),
      appVersion,
      items,
      projects: projects(db),
      rules: rules(db),
      automations: jobs,
      settings: getSettings(db)
    },
    (_, value: unknown) =>
      typeof value === "string" ? value.replace(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/gi, "[redacted]") : value,
    2
  );
  function* entries(): Generator<[string, Buffer]> {
    yield ["export.json", Buffer.from(body)];
    yield ["files/", Buffer.alloc(0)];
    for (const file of files) yield ["files/" + file, readAttachment(root, file)];
  }
  writeZip(path, entries());
}
