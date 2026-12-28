import { crc32 } from "node:zlib";
import { existsSync } from "node:fs";
import { services } from "../../app/main/ops/services";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { OPS } from "@shared/ops";
import { createBackend } from "../../app/main/ops/entry";
import { attachmentResponse } from "../../app/main/files/storage";
import { fixture } from "./fixture";

const choice = {
  engine: "claude_code",
  model: "Opus 5.5",
  effort: "medium",
  speed: "standard",
  permission: "auto"
} as const;
const image = {
  kind: "image",
  mime: "image/jpeg",
  name: "../../hidden.svg",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
} as const;
const file = {
  kind: "file",
  mime: "application/json",
  name: "../test.json",
  data: Buffer.from('{"text":"hello"}').toString("base64")
} as const;
const ask = { item_id: "itm_D11", choice, question: "", attachments: [image], replace_turn_id: null };
it("画像の形式を確認し、失敗した操作の添付は残さない", () => {
  const { call, invoke, db, advance } = fixture();
  const invalid = { error: { code: "invalid_request" } };
  for (const data of [Buffer.from("<svg/>").toString("base64"), "not base64", "A".repeat(14 * 1024 * 1024)])
    expect(invoke("ask", { ...ask, attachments: [file, { ...image, data }] })).toMatchObject(invalid);
  expect(call("get_storage", {}).items).toBe(0);
  db.exec("CREATE TRIGGER reject_file BEFORE INSERT ON logs BEGIN SELECT RAISE(ABORT,'no'); END");
  expect(invoke("ask", ask)).toMatchObject({ error: { code: "busy" } });
  db.exec("DROP TRIGGER reject_file");
  expect(call("get_storage", {}).items).toBe(0);
  const { turn } = call("ask", ask);
  expect(turn.attachments[0]?.src).toMatch(/^file:itm_D11\/art_[a-z0-9-]+\.png$/);
  expect(turn.attachments[0]?.name).toBe("hidden.svg");
  advance(3000);
  const d = call("get_item", { item_id: ask.item_id });
  expect(d.ask.turns[0]?.answer).toContain("画像も見ました。");
  expect(d.artifacts).toHaveLength(1);
  expect(
    invoke("ask", { ...ask, attachments: [{ kind: "artifact", artifact_id: "art_D01_1" }] })
  ).toMatchObject({ error: { code: "not_found" } });
});
it("添付だけの自動の作業を編集して実行し、案件のファイルを読み出せる", () => {
  const { call } = fixture();
  const input = {
    text: "",
    mode: "ask_first",
    choice,
    repeat: { kind: "similar", days: [], time: null, date: null, every: null },
    match_text: null,
    enabled: true,
    project_id: null
  } as const;
  const { automation } = call("save_automation", {
    ...input,
    id: null,
    attachments: [file],
    keep_attachments: [],
    repeat: { ...input.repeat, days: [] }
  });
  const { automation: edited } = call("save_automation", {
    ...input,
    id: automation.id,
    attachments: [],
    keep_attachments: [automation.attachments[0]!.src],
    repeat: { ...input.repeat, days: [] }
  });
  expect(edited.attachments).toEqual(automation.attachments);
  const { item } = call("run_automation", { automation_id: automation.id });
  expect(item.title).toBe("test.json");
  const detail = call("get_item", { item_id: item.id });
  expect(detail.artifacts[0]?.message_id).toBe(detail.messages[0]?.id);
  expect(detail.artifacts[0]?.content.kind).toBe("file");
});
it("添付を独立したファイルとして表示・書き出しし、判断の行列には参照だけを渡す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-attach-"));
  const zip = join(dir, "export.zip");
  const b = createBackend({
    path: join(dir, "app.db"),
    dialogs: { saveExport: () => zip, chooseFolder: () => dir }
  });
  try {
    expect(await b.call("choose_folder", {})).toEqual({ ok: true, value: { path: dir, short: dir } });
    const result = b.call("ask", ask);
    if (!result.ok) throw Error(result.error.code);
    const src = OPS.ask.output.parse(result.value).turn.attachments[0]!.src!.slice(5);
    const r = attachmentResponse(join(dir, "files"), src);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await r.arrayBuffer()).toString("base64")).toBe(image.data);
    expect(b.call("reply", { item_id: "itm_D04", body: "返答", choice: null, attachments: [file] }).ok).toBe(
      true
    );
    expect(JSON.stringify(b.db.prepare("SELECT payload FROM outbound").all())).not.toContain(file.data);
    expect(readdirSync(join(dir, "files", "itm_D04"))).toHaveLength(1);
    expect((await b.call("export_data", {})).ok).toBe(true);
    if (process.platform !== "win32") {
      execFileSync("unzip", ["-t", zip]);
      expect(execFileSync("unzip", ["-p", zip, "files/" + src]).toString("base64")).toBe(image.data);
    }
  } finally {
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["", "画像を確認"])("画像付きの相談を添付の再指定なしでやり直す（%s）", (question) => {
  const { call, advance } = fixture();
  const { turn } = call("ask", { ...ask, question });
  const retry = call("ask", { ...ask, question, replace_turn_id: turn.id, attachments: [] });
  expect(retry.turn.attachments).toEqual(turn.attachments);
  advance(3000);
  expect(call("get_item", { item_id: ask.item_id }).ask.turns[0]?.answer).toContain("画像も見ました");
});

it.each(["js", "mjs"])("添付の%sを実行可能な名前や形式で配信しない", (ext) => {
  const { call, db } = fixture();
  const name = "script." + ext;
  const { turn } = call("ask", {
    ...ask,
    attachments: [{ ...file, name, data: Buffer.from("window.ran=true").toString("base64") }]
  });
  const path = turn.attachments[0]!.src!.slice(5);
  expect(turn.attachments[0]?.name).toBe(name);
  expect(path).toMatch(/\.bin$/);
  const response = attachmentResponse(services(db).storage.root, path);
  expect(response.headers.get("content-type")).toBe("application/octet-stream");
  expect(response.headers.get("content-disposition")).toBe("attachment");
  expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
});
it.each(["image", "file"] as const)("正しい形式の%sも復号後10MiBが上限", (kind) => {
  const { invoke } = fixture();
  const limit = 10 * 1024 * 1024;
  function data(size: number) {
    if (kind === "file") return Buffer.alloc(size, 65).toString("base64");
    // 有効なPNGの終端の前に、長さと検査値を持つ補助チャンクを足す。
    const png = Buffer.from(image.data, "base64");
    const chunk = Buffer.alloc(size - png.length, 65);
    chunk.writeUInt32BE(chunk.length - 12);
    chunk.write("tEXtMemo\0", 4);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    return Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]).toString("base64");
  }
  const upload =
    kind === "image"
      ? { ...image, name: "image.png", mime: "image/png" }
      : { ...file, name: "text.txt", mime: "text/plain" };
  const send = (size: number) => invoke("ask", { ...ask, attachments: [{ ...upload, data: data(size) }] });
  expect(send(limit).ok).toBe(true);
  expect(send(limit + 1)).toMatchObject({ error: { code: "invalid_request" } });
});
it("失敗したスレッドの添付フォルダを残さない", () => {
  const { invoke, db } = fixture();
  const root = services(db).storage.root;
  db.exec("CREATE TRIGGER reject_start BEFORE INSERT ON logs BEGIN SELECT RAISE(ABORT,'no'); END");
  expect(
    invoke("start_thread", {
      text: "作業",
      choice,
      folder_id: null,
      project_id: null,
      separate_copy: true,
      priority: null,
      repeat: null,
      match_text: null,
      mode: "ask_first",
      attachments: [file]
    })
  ).toMatchObject({ error: { code: "busy" } });
  expect(existsSync(root) ? readdirSync(root) : []).toEqual([]);
});
it("返信の取り消しは新規の添付だけを確定後に消し、再送で増やさない", () => {
  const { call, invoke, db } = fixture();
  const input = { item_id: "itm_D04", body: "返信", choice: null, attachments: [file] };
  const dir = join(services(db).storage.root, input.item_id);
  const before = call("get_item", { item_id: input.item_id }).artifacts;
  const result = call("reply", input);
  if (!("undo" in result)) throw Error("取り消しなし");
  const undo = { undo_id: result.undo!.id };
  db.exec("CREATE TRIGGER reject_undo BEFORE INSERT ON logs BEGIN SELECT RAISE(ABORT,'no'); END");
  expect(invoke("undo", undo).ok).toBe(false);
  expect(readdirSync(dir)).toHaveLength(1);
  db.exec("DROP TRIGGER reject_undo");
  call("undo", undo);
  expect(call("get_item", { item_id: input.item_id }).artifacts).toEqual(before);
  expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  call("reply", input);
  expect(readdirSync(dir)).toHaveLength(1);
});
it("自動の作業から外した添付と削除した作業の添付を消し、スレッドの表示を保つ", () => {
  const { call, db } = fixture();
  const root = services(db).storage.root;
  const base = {
    text: "作業",
    mode: "ask_first" as const,
    choice,
    repeat: { kind: "daily" as const, days: [], time: "9:00", date: null, every: null },
    match_text: null,
    project_id: null
  };
  const input = { ...base, id: null, enabled: true, attachments: [file, image], keep_attachments: [] };
  const { automation: a } = call("save_automation", input);
  const { item } = call("run_automation", { automation_id: a.id });
  const [first, second] = a.attachments.map((f) => f.src);
  const exists = (src: string) => existsSync(join(root, src.slice(5)));
  call("save_automation", { ...input, id: a.id, attachments: [], keep_attachments: [second!] });
  expect(exists(first!)).toBe(false);
  expect(exists(second!)).toBe(true);
  call("delete_automation", { automation_id: a.id });
  expect(exists(second!)).toBe(false);
  const started = call("start_thread", {
    ...base,
    attachments: [file],
    folder_id: null,
    priority: null,
    separate_copy: true
  });
  call("delete_automation", { automation_id: started.automation!.id });
  for (const id of [started.item.id, item.id]) {
    const files = call("get_item", { item_id: id }).messages[0]!.attachments;
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(exists(f.src!)).toBe(true);
  }
});
