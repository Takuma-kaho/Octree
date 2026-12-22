import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openDatabase, one } from "../../app/main/db";
import { initial } from "../../app/main/db/migrations/001-initial";
import { sending } from "../../app/main/db/migrations/002-sending";
import { receipts } from "../../app/main/db/migrations/003-receipts";
import { seed } from "../../app/main/demo/seed";
import { createBackend } from "../../app/main/ops/entry";
it("受領記録の更新済みDBからも移行し、閉じていた間の実行は一度だけにする", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-migration-")),
    path = join(dir, "app.db");
  const version3 = openDatabase(path, [initial, sending, receipts]);
  const now = 1800000000000;
  seed(version3, now, "ja");
  version3.exec("UPDATE automations SET next_run_at=1 WHERE id='aut_03'");
  version3.close();
  try {
    for (let i = 0; i < 2; i++) {
      const b = createBackend({ path, clock: () => now });
      try {
        b.tick();
        expect(one(b.db, "SELECT count(*) n FROM items WHERE automation_id='aut_03'")?.n).toBe(1);
        expect(one(b.db, "PRAGMA user_version")?.user_version).toBe(4);
        expect(one(b.db, "PRAGMA foreign_key_check")).toBeUndefined();
      } finally {
        b.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
