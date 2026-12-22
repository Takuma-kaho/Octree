import { one, run, type Db } from ".";
export const streakKey = (account: string, target: string) =>
  JSON.stringify(["send", account, target, "send_reply"]);
export function count(db: Db, key: string) {
  return Number(one(db, "SELECT count FROM learning_counts WHERE key=?", key)?.count ?? 0);
}
export function setCount(db: Db, key: string, n: number) {
  run(
    db,
    "INSERT INTO learning_counts VALUES (?,?) ON CONFLICT(key) DO UPDATE SET count=excluded.count",
    key,
    n
  );
}
