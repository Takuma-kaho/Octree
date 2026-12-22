import { Settings } from "@shared/model/settings";
import { all, json, run, type Db } from ".";

export function getSettings(db: Db) {
  return Settings.parse(
    Object.fromEntries(all(db, "SELECT * FROM settings").map((r) => [String(r.key), json(r.value)]))
  );
}
export function changeSettings(db: Db, changes: Partial<Settings>, now: number) {
  for (const [key, value] of Object.entries(changes))
    run(
      db,
      "INSERT INTO settings VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
      key,
      JSON.stringify(value),
      now
    );
  return getSettings(db);
}
