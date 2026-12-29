import { services } from "../../app/main/ops/services";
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
import { expect, it, vi } from "vitest";
import { createBackend } from "../../app/main/ops/entry";
import { one } from "../../app/main/db";
import { getSettings } from "../../app/main/db/settings";
import { attachmentResponse } from "../../app/main/files/storage";

it("保存先を選んで書き出し、すべて消したらデモに戻る", async () => {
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
    expect(await b.call("export_data", {})).toEqual({ ok: true, value: { path: null } });
    destination = join(dir, "missing", "export.zip");
    expect(await b.call("export_data", {})).toMatchObject({ error: { code: "busy" } });
    destination = zip;
    expect(b.call("save_draft", { item_id: "itm_D04", body: "private: contact+octree@example.org" }).ok).toBe(
      true
    );
    const comments = [
      { artifact_id: "art_D01_1", path: "src/sync/queue.ts", side: "new", line: 13, body: "この順番で" }
    ];
    expect(
      b.call("reply", { item_id: "itm_D01", body: "", choice: null, attachments: [], comments }).ok
    ).toBe(true);
    b.call("set_setting", { changes: { sound: false } });
    b.db.exec("UPDATE items SET deleted_at=1 WHERE id='itm_P02'");
    expect(await b.call("export_data", {})).toEqual({ ok: true, value: { path: zip } });
    const data = readFileSync(zip);
    expect(data.readUInt32LE()).toBe(0x04034b50);
    expect(data.readUInt32LE(data.length - 22)).toBe(0x06054b50);
    const body = data.subarray(41, 41 + data.readUInt32LE(18)).toString();
    expect(JSON.parse(body)).toMatchObject({ format: 1, settings: { sound: false } });
    expect(body).toContain("この順番で");
    expect(body).toContain("private: [redacted]");
    expect(body).not.toContain("contact+octree@example.org");
    expect(body).not.toMatch(/itm_P02|token_hash|secret_ref|@minato\.example|@personal\.example/);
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

it("長い本文を短くしてから全消去しても、DB・履歴・更新前コピーに断片を残さない", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-clear-"));
  const path = join(dir, "app.db");
  const b = createBackend({ path });
  try {
    const marker = "previous-private-text-547920";
    const save = (body: string) => b.call("save_draft", { item_id: "itm_D04", body });
    expect(save(marker.repeat(5000)).ok).toBe(true);
    b.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    expect(readFileSync(path).includes(marker)).toBe(true);
    // 旧版で短縮され、すでに空き領域に残っている本文も全消去の対象。
    b.db.exec("PRAGMA secure_delete=OFF");
    expect(save("短い").ok).toBe(true);
    b.db.exec("PRAGMA secure_delete=ON; PRAGMA wal_checkpoint(TRUNCATE)");
    expect(readFileSync(path).includes(marker)).toBe(true);
    expect(b.call("set_setting", { changes: { sound: false } }, undefined, "op_before").ok).toBe(true);
    const backup = path + ".v5.12345678-1234-4234-8234-123456789abc.bak";
    writeFileSync(backup, marker);
    for (const name of ["files", "secrets", "copies", "logs"]) {
      mkdirSync(join(dir, name), { recursive: true });
      writeFileSync(join(dir, name, "old"), marker);
    }
    // 確定前にファイルを移すと、この瞬間の強制終了で旧DBが添付を失う。
    b.db.function("file_in_place", () => Number(existsSync(join(dir, "files", "old"))));
    b.db.exec(
      "CREATE TRIGGER intact BEFORE INSERT ON logs WHEN NEW.op='delete_all' AND file_in_place()=0 BEGIN SELECT RAISE(ABORT,'missing'); END"
    );
    expect(b.call("delete_all", {}).ok).toBe(true);
    expect(one(b.db, "SELECT 1 FROM op_receipts")).toBeUndefined();
    expect(one(b.db, "SELECT 1 FROM logs WHERE op!='delete_all'")).toBeUndefined();
    expect(existsSync(backup)).toBe(false);
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile())
        expect(readFileSync(join(entry.parentPath, entry.name)).includes(marker), entry.name).toBe(false);
    }
    expect(statSync(path + "-wal").size).toBe(0);
  } finally {
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
it("起動時は削除途中のフォルダと持ち主のない添付だけを片付ける", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-orphans-"));
  const path = join(dir, "app.db");
  const b = createBackend({ path });
  try {
    expect(
      b.call("reply", {
        item_id: "itm_D04",
        body: "返信",
        choice: null,
        attachments: [{ kind: "file", mime: "text/plain", name: "a.txt", data: "YQ==" }]
      }).ok
    ).toBe(true);
    b.close();
    for (const sub of [".delete-old", "files/itm_orphan", "files/aut_orphan"]) {
      mkdirSync(join(dir, sub), { recursive: true });
      writeFileSync(join(dir, sub, "art_old.bin"), "old");
    }
    const next = createBackend({ path });
    try {
      expect(existsSync(join(dir, ".delete-old"))).toBe(false);
      expect(readdirSync(join(dir, "files"))).toEqual(["itm_D04"]);
      expect(readdirSync(join(dir, "files", "itm_D04"))).toHaveLength(1);
    } finally {
      next.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("全消去の確定直後に終了しても、起動時にコピーとログを消す", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-reset-"));
  const path = join(dir, "app.db");
  const backup = path + ".v5.12345678-1234-4234-8234-123456789abc.bak";
  try {
    const b = createBackend({ path });
    try {
      writeFileSync(backup, "private");
      mkdirSync(join(dir, "logs"));
      // 確定後の片付けだけを中断し、次の起動で再開できるか確かめる。
      vi.spyOn(services(b.db).storage, "finishReset").mockImplementation(() => {
        throw Error("中断");
      });
      expect(b.call("delete_all", {}).ok).toBe(false);
      expect(existsSync(backup)).toBe(true);
      // 復旧時に消えてしまう新しい添付を、保存済みと伝えない。
      expect(
        b.call("reply", {
          item_id: "itm_D04",
          body: "次の返信",
          choice: null,
          attachments: [{ kind: "file", mime: "text/plain", name: "next.txt", data: "YQ==" }]
        })
      ).toMatchObject({ error: { code: "busy" } });
    } finally {
      b.close();
    }
    const next = createBackend({ path });
    try {
      expect(existsSync(backup)).toBe(false);
      expect(existsSync(join(dir, "logs"))).toBe(false);
    } finally {
      next.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["export_data", "choose_folder"] as const)(
  "%s の選択中にも時刻処理と取り消しが動き、閉じたときは記録しない",
  async (name) => {
    const dialog = Promise.withResolvers<string | null>();
    const states: boolean[] = [];
    let now = 1800000000000;
    const choose = (): Promise<string | null> => {
      states.push(b.db.isTransaction);
      return dialog.promise;
    };
    const b = createBackend({ clock: () => now, dialogs: { saveExport: choose, chooseFolder: choose } });
    try {
      expect((await b.call(name, {}, { actor: "other_app", id: "cli_02" })).ok).toBe(false);
      expect(states).toEqual([]);
      expect(b.call("decide", { item_id: "itm_D01", option_id: "opt_D01_1", draft_body: null }).ok).toBe(
        true
      );
      const pending = b.call(name, {}, undefined, "op_dialog");
      expect(states).toEqual([false]);
      expect(b.call("mark_done", { item_id: "itm_D04" }).ok).toBe(true);
      const undo_id = one(b.db, "SELECT id FROM undo_changes WHERE item_id='itm_D04'")?.id;
      expect(b.call("undo", { undo_id }).ok).toBe(true);
      now += 10000;
      b.tick();
      expect(one(b.db, "SELECT state FROM outbound WHERE item_id='itm_D01'")?.state).toBe("sent");
      dialog.resolve(null);
      expect(await pending).toMatchObject({ ok: true, value: { path: null } });
      expect(one(b.db, "SELECT 1 FROM logs WHERE op=?", name)).toBeUndefined();
      expect(one(b.db, "SELECT 1 FROM op_receipts WHERE op_id='op_dialog'")).toBeUndefined();
    } finally {
      b.close();
    }
  }
);
it("選択後に書き出し、同じ操作IDで再び選ばせない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-dialog-"));
  const path = join(dir, "chosen.zip");
  const saveExport = vi.fn(() => Promise.resolve(path));
  const b = createBackend({ dialogs: { saveExport } });
  try {
    for (let i = 0; i < 2; i++)
      expect(await b.call("export_data", {}, undefined, "op_zip")).toEqual({ ok: true, value: { path } });
    expect(saveExport).toHaveBeenCalledOnce();
    expect(existsSync(path)).toBe(true);
  } finally {
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
