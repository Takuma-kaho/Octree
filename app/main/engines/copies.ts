import { all, one, run, type Db } from "../db";
import type { Workspaces } from "./types";

// 同じコピーを引き継いだ案件もすべて終わってから、1分に1か所だけ調べる。
export function copyCleanup(
  db: Db,
  workspaces: Workspaces,
  clock: () => number,
  busy: (key: string) => boolean
) {
  let next = 0,
    last = "",
    pending: Promise<void> | undefined,
    path = "";
  function unused() {
    const rows = all(
      db,
      `SELECT r.id,r.state,i.state item_state,i.state_changed_at FROM runs r JOIN items i ON i.id=r.item_id WHERE r.copy_path=?`,
      path
    );
    return (
      rows.length > 0 &&
      rows.every(
        (r) =>
          r.item_state === "done" &&
          Number(r.state_changed_at) <= clock() - 600000 &&
          !["working", "queued", "waiting_user"].includes(String(r.state)) &&
          !busy(String(r.id))
      )
    );
  }
  return {
    wait(folder: unknown) {
      return path === folder ? pending : undefined;
    },
    close() {
      return pending;
    },
    tick() {
      if (pending || next > clock()) return;
      next = clock() + 60000;
      const row = one(
        db,
        `SELECT r.copy_path FROM runs r JOIN items i ON i.id=r.item_id
      WHERE i.state='done' AND i.state_changed_at<=? AND r.copy_path LIKE '/%'
      ORDER BY r.copy_path<=?,r.copy_path LIMIT 1`,
        clock() - 600000,
        last
      );
      if (!row) return;
      path = last = String(row.copy_path);
      if (!unused()) return;
      pending = workspaces
        .removeCopy(path, unused)
        .then((removed) => {
          if (removed) run(db, "UPDATE runs SET copy_path='rebuild/' WHERE copy_path=?", path);
        })
        .catch(() => {})
        .finally(() => {
          pending = undefined;
        });
    }
  };
}
