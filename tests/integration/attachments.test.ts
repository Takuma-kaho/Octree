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
    expect(b.call("choose_folder", {})).toEqual({ ok: true, value: { path: dir } });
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
    expect(b.call("export_data", {}).ok).toBe(true);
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
