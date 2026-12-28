import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openDatabase, one } from "../../app/main/db";
import { initial } from "../../app/main/db/migrations/001-initial";
import { sending } from "../../app/main/db/migrations/002-sending";
import { receipts } from "../../app/main/db/migrations/003-receipts";
import { work } from "../../app/main/db/migrations/004-work";
import { messageFiles } from "../../app/main/db/migrations/005-message-files";
import { postImages } from "../../app/main/db/migrations/006-post-images";
import { createBackend } from "../../app/main/ops/entry";
it("受領記録の更新済みDBからも移行し、閉じていた間の実行は一度だけにする", async () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-migration-")),
    path = join(dir, "app.db");
  const version3 = openDatabase(path, [initial, sending, receipts]);
  const now = 1800000000000;
  version3.exec(readFileSync(new URL("./version-3.sql", import.meta.url), "utf8"));
  version3.close();
  try {
    for (let i = 0; i < 2; i++) {
      const b = createBackend({
        path,
        clock: () => now,
        dialogs: { saveExport: () => join(dir, "export.zip") }
      });
      try {
        expect(b.call("get_item", { item_id: "itm_D07" })).toMatchObject({
          ok: true,
          value: {
            artifacts: [
              {
                content: {
                  chosen_image: 1,
                  images: ["Gradient", "Light", "Dark"].map((name, i) => ({ name, src: "demo:" + i }))
                }
              }
            ]
          }
        });
        expect((await b.call("export_data", {})).ok).toBe(true);
        b.tick();
        expect(one(b.db, "SELECT count(*) n FROM items WHERE automation_id='aut_03'")?.n).toBe(1);
        expect(one(b.db, "PRAGMA user_version")?.user_version).toBe(23);
        expect(one(b.db, "PRAGMA foreign_key_check")).toBeUndefined();
      } finally {
        b.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("6版の差分コメントだけを移し、検索結果と書き出しに本文を残す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-comments-"));
  const path = join(dir, "app.db"),
    zip = join(dir, "export.zip");
  try {
    const old = openDatabase(path, [initial, sending, receipts, work, messageFiles, postImages]);
    try {
      old.exec(readFileSync(new URL("./version-6.sql", import.meta.url), "utf8"));
    } finally {
      old.close();
    }
    const b = createBackend({ path, dialogs: { saveExport: () => zip } });
    try {
      expect(b.call("get_item", { item_id: "itm_D07" })).toMatchObject({
        value: {
          messages: [
            {
              label: null,
              body: null,
              image: null,
              comments: [
                { artifact_id: "art_1", path: "src/a:b.ts", side: "new", line: 42, body: "移行前の指摘" }
              ]
            },
            { label: "src/a.ts:3", body: "報告", comments: [] },
            { label: "メモ:3行", body: "本文", comments: [] }
          ]
        }
      });
      expect(b.call("search", { query: "移行前の指摘" })).toMatchObject({
        value: { items: [{ excerpt: { text: "移行前の指摘" } }] }
      });
      expect((await b.call("export_data", {})).ok).toBe(true);
      expect(readFileSync(zip).includes("移行前の指摘")).toBe(true);
      expect(one(b.db, "PRAGMA foreign_key_check")).toBeUndefined();
    } finally {
      b.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
