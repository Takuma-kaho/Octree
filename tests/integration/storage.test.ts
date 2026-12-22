import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  existsSync,
  readdirSync,
  statSync,
  symlinkSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createBackend } from "../../app/main/ops/entry";
import { one } from "../../app/main/db";
import { getSettings } from "../../app/main/db/settings";
import { attachmentResponse } from "../../app/main/files/storage";

it("保存先を選んで書き出し、すべて消したらデモに戻る", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-export-"));
  const path = join(dir, "app.db"),
    zip = join(dir, "test.zip");
  const events: string[] = [];
  let destination: string | null = null;
  const b = createBackend({
    path,
    dialogs: { saveExport: () => destination },
    emit: (e) => events.push(e.type)
  });
  try {
    expect(b.call("export_data", {})).toEqual({ ok: true, value: { path: null } });
    destination = join(dir, "missing", "export.zip");
    expect(b.call("export_data", {})).toMatchObject({ error: { code: "busy" } });
    destination = zip;
    b.call("set_setting", { changes: { sound: false } });
    b.db.exec("UPDATE items SET deleted_at=1 WHERE id='itm_P02'");
    expect(b.call("export_data", {})).toEqual({ ok: true, value: { path: zip } });
    const data = readFileSync(zip);
    expect(data.readUInt32LE()).toBe(0x04034b50);
    expect(data.readUInt32LE(data.length - 22)).toBe(0x06054b50);
    const body = data.subarray(41, 41 + data.readUInt32LE(18)).toString();
    expect(JSON.parse(body)).toMatchObject({ format: 1, settings: { sound: false } });
    expect(body).not.toMatch(/itm_P02|token_hash|secret_ref|@minato-cafe.jp|@gmail.com/);
    // 同じフォルダに書き出した ZIP は、アプリのデータとして数えない
    const bytes = readdirSync(dir)
      .filter((f) => f.startsWith("app.db"))
      .reduce((sum, f) => sum + statSync(join(dir, f)).size, 0);
    expect(b.call("get_storage", {})).toEqual({ ok: true, value: { items: bytes, logs: 0, settings: 0 } });
    const files = join(dir, "files");
    mkdirSync(files);
    writeFileSync(join(files, "before"), "old");
    b.db.exec("CREATE TRIGGER reject_reset BEFORE INSERT ON logs BEGIN SELECT RAISE(ABORT,'no'); END");
    expect(b.call("delete_all", {})).toMatchObject({ error: { code: "busy" } });
    expect(existsSync(join(files, "before"))).toBe(true);
    b.db.exec("DROP TRIGGER reject_reset");
    expect(b.call("delete_all", {})).toEqual({ ok: true, value: {} });
    expect(existsSync(files)).toBe(false);
    expect(events.at(-1)).toBe("data.deleted");
    expect(getSettings(b.db).sound).toBe(true);
    expect(one(b.db, "PRAGMA foreign_key_check")).toBeUndefined();
  } finally {
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
it("添付をHTMLとして実行させず、リンクや範囲外を読まない", () => {
  const root = mkdtempSync(join(tmpdir(), "octree-read-"));
  try {
    mkdirSync(join(root, "itm_a"));
    writeFileSync(join(root, "itm_a/art_a.png"), "<svg onload='bad'/>");
    symlinkSync(join(root, "itm_a"), join(root, "itm_b"));
    const r = attachmentResponse(root, "itm_a/art_a.png");
    expect(r.headers.get("content-type")).toBe("application/octet-stream");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    for (const p of ["itm_b/art_a.png", "../art_a.png", "itm_a/%2e%2e/art_a.png"])
      expect(attachmentResponse(root, p).status).toBe(404);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
