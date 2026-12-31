import type { Trust } from "@shared/codes";
import { z } from "zod";
import { Attachment, AttachmentView } from "@shared/model/item";
import type { Automation } from "@shared/model/world";
import { id, insert, json, one, update, type Db } from "../db";
import { askChats } from "../db/items";
import { imageType, readAttachment } from "../files/storage";
import { fail, getItem, required } from "./context";
import { services } from "./services";

export const outsideAttachment = z.union(Attachment.options.filter((a) => a.shape.kind.value !== "chat"));

// 下書きなど、入力検査で添付欄が落ちる操作でも先に断る
export function hasChat(input: unknown) {
  return (
    input !== null &&
    typeof input === "object" &&
    "attachments" in input &&
    Array.isArray(input.attachments) &&
    input.attachments.some((a: unknown) => a && typeof a === "object" && "kind" in a && a.kind === "chat")
  );
}

// 行列も再送も1通のIDをたどるので、その1通の添付に送信時の相談を残す。画面には AttachmentView だけを返す
export function storedAttachments(db: Db, attachments: AttachmentView[]) {
  return attachments.map((a) => {
    if (a.kind !== "chat") return a;
    const exchanges = [];
    let remaining = 32000;
    let omitted = false;
    const turns = db.prepare(
      "SELECT question,answer,refs FROM ask_turns WHERE chat_id=? AND state!='answering' AND trim(answer)!='' ORDER BY seq DESC"
    );
    for (const turn of turns.iterate(required(a.src))) {
      const names = AttachmentView.array()
        .parse(json(turn.refs) ?? [])
        .map((v) => v.name);
      const exchange = {
        question: turn.question,
        ...(names.length ? { attachments: names } : {}),
        answer: turn.answer
      };
      remaining -= JSON.stringify(exchange).length + 1;
      // いちばん新しい1往復だけは、長くても頭から入るだけ渡す
      if (remaining < 0 && !exchanges.length) {
        exchange.question = String(turn.question).slice(0, 7000);
        exchange.answer = String(turn.answer).slice(0, 24000);
      } else if (remaining < 0) {
        omitted = true;
        break;
      }
      exchanges.push(exchange);
    }
    return { ...a, snapshot: { earlier_exchanges_omitted: omitted, exchanges: exchanges.reverse() } };
  });
}

type Upload = Extract<Attachment, { data: string }>;
type Saved = Automation["attachments"][number];
const limit = 10 * 1024 * 1024;
function decode(data: string) {
  if (data.length > 4 * Math.ceil(limit / 3)) fail("invalid_request", "Choose a file up to 10 MiB.");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > limit || bytes.toString("base64") !== data)
    fail("invalid_request", "Check the file and its size.");
  return bytes;
}
function save(
  db: Db,
  owner: string,
  a: Upload | Saved | { name: string; kind: "image" | "file"; bytes: Buffer },
  message?: string | null,
  trust: Trust = "user"
) {
  const storage = services(db).storage;
  const name = a.name.split(/[/\\]/).at(-1)?.replaceAll("\0", "") || "file";
  const bytes =
    "bytes" in a ? a.bytes : "data" in a ? decode(a.data) : readAttachment(storage.root, a.src.slice(5));
  const type = imageType(bytes);
  if (a.kind === "image" && !type) fail("invalid_request", "Choose a PNG, JPEG or WebP image.");
  const key = id("art");
  // 元の拡張子で Chromium がスクリプトと判断しないよう、表示名はDBだけに置く。
  const ext = type ?? "bin";
  const path = storage.write(owner, key, ext, bytes);
  const src = "file:" + path;
  // 相談と自動の作業の添付は、元の案件の成果物に混ぜない。
  if (message !== undefined) {
    const data =
      a.kind === "image"
        ? { kind: a.kind, caption: name, images: [{ label: name, src }] }
        : { kind: a.kind, src, size: bytes.length };
    insert(db, "artifacts", {
      id: key,
      item_id: owner,
      message_id: message,
      kind: a.kind,
      name,
      data,
      file_path: path,
      trust
    });
  }
  return { key, view: { kind: a.kind, name, src } };
}
export function attachIncoming(db: Db, owner: string, message: string, name: string, bytes: Buffer) {
  return save(
    db,
    owner,
    { name, bytes, kind: imageType(bytes) ? "image" : "file" },
    message,
    "external_untrusted"
  ).view;
}
export function automationFiles(db: Db, owner: string, files: Attachment[]): Saved[] {
  return files.map((a) => {
    if (!("data" in a)) fail("invalid_request", "Attach an image or file.");
    return save(db, owner, a).view;
  });
}
export function attach(
  db: Db,
  item: string,
  a: Attachment | Saved,
  message?: string | null,
  trust: Trust = "user"
): AttachmentView {
  if (a.kind === "pin") {
    const pin = required(one(db, "SELECT * FROM pins WHERE item_id=? AND id=?", item, a.pin_id));
    update(db, "pins", a.pin_id, { sent: true });
    return { kind: "pin", name: "Pin " + String(pin.n), src: a.pin_id };
  }
  if (a.kind === "artifact") {
    const art = required(one(db, "SELECT * FROM artifacts WHERE item_id=? AND id=?", item, a.artifact_id));
    return { kind: a.kind, name: String(art.name || art.kind), src: a.artifact_id };
  }
  if (a.kind === "chat") {
    const chat = required(askChats(db, item).find((c) => c.id === a.chat_id));
    return { kind: a.kind, name: chat.title, src: chat.id };
  }
  return save(db, item, a, message, trust).view;
}
// 既存の判断の行列には、ファイル本体の代わりに参照だけを渡す。
export function replyAttachments(
  db: Db,
  item: string,
  files: Attachment[],
  trust: Trust,
  uploaded: string[]
): Attachment[] {
  if (files.length) getItem(db, item);
  return files.map((a) => {
    if ("data" in a) {
      const artifact_id = save(db, item, a, null, trust).key;
      uploaded.push(artifact_id);
      return { kind: "artifact", artifact_id };
    }
    if (a.kind !== "chat") attach(db, item, a);
    return a;
  });
}
// 返信の1通に出す形。画像とファイルは、成果物の中身から場所を取る
export function replyViews(db: Db, item: string, files: Attachment[]): AttachmentView[] {
  return files.flatMap((a): AttachmentView[] => {
    if (a.kind === "pin") {
      const pin = one(db, "SELECT n FROM pins WHERE item_id=? AND id=?", item, a.pin_id);
      return pin ? [{ kind: "pin", name: "Pin " + String(pin.n), src: a.pin_id }] : [];
    }
    if (a.kind === "chat") return [attach(db, item, a)];
    if (a.kind !== "artifact") return [];
    const row = one(db, "SELECT * FROM artifacts WHERE item_id=? AND id=?", item, a.artifact_id);
    if (!row) return [];
    const name = String(row.name || row.kind);
    return row.file_path && (row.kind === "image" || row.kind === "file")
      ? [{ kind: row.kind, name, src: "file:" + String(row.file_path) }]
      : [{ kind: "artifact", name, src: a.artifact_id }];
  });
}
