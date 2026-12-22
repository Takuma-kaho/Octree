import { SETTING_DEFAULTS, Settings } from "@shared/model/settings";
import { all, json, run, type Db } from ".";

export function getSettings(db: Db) {
  // あとから増えた設定は、前の版のデータにはない。はじめの値で補う
  return Settings.parse({
    ...SETTING_DEFAULTS,
    ...Object.fromEntries(all(db, "SELECT * FROM settings").map((r) => [String(r.key), json(r.value)]))
  });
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
