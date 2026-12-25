import { EventEmitter } from "node:events";
import type { FetchQueryObject, SearchObject } from "imapflow";
import { createTransport, type SendMailOptions } from "nodemailer";
import { simpleParser } from "mailparser";
import { it, expect, vi, afterEach } from "vitest";
import { gmail } from "../../app/main/connectors/gmail";
import type { Client } from "../../app/main/connectors/gmail/transport";
import type { Outgoing, FetchRequest } from "../../app/main/connectors/types";

const account = "me@example.org",
  a = { account, credential: { email: account, app_password: "fake" } };
const request: FetchRequest = { cursor: null, since: 1000, open: [], scopes: ["INBOX"], feed: "all" };
const out: Outgoing = {
  key: "once",
  kind: "send_reply",
  action: null,
  rsvp: null,
  thread: "15",
  subject: null,
  to: [{ address: "a@example.org", name: "青木" }],
  cc: [{ address: "b@example.org", name: "B" }],
  body: "日本語の返信",
  meta: { message_id: "<1@example.org>", references: "<0@example.org>", subject: "Re: 質問" },
  files: [{ name: "資料.txt", mime: "text/plain", data: Buffer.from("資料") }]
};
function row(uid: number, threadId = String(uid), labels = ["\\Inbox"], from = "a@example.org") {
  return {
    seq: uid,
    uid,
    emailId: String(uid),
    threadId,
    labels: new Set(labels),
    internalDate: new Date(uid * 1000),
    envelope: { from: [{ address: from }] },
    source: Buffer.from(
      [
        "From: " + from,
        "Message-ID: <" + uid + "@example.org>",
        "Subject: Re: 質問",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "回答" + uid
      ].join("\r\n")
    )
  };
}
function setup(rows = [row(2)], fallback = false) {
  let path = "",
    validity = 1n;
  const box = (path: string, specialUse?: string) => ({ path, specialUse, flags: new Set() });
  const events = new EventEmitter();
  const list = vi.fn(() =>
    Promise.resolve([
      box("INBOX"),
      box("計画"),
      box("[Gmail]"),
      box("[Gmail]/送信済み", "\\Sent"),
      ...(fallback ? [] : [box("[Gmail]/すべて", "\\All")])
    ])
  );
  const open = vi.fn((p: string) => {
    path = p;
    return Promise.resolve({ uidValidity: validity, uidNext: Math.max(0, ...rows.map((r) => r.uid)) + 1 });
  });
  const search = vi.fn((q: SearchObject) => {
    const found = rows.filter((r) => {
      if (fallback && !r.labels.has(path === "INBOX" ? "\\Inbox" : "\\Sent")) return false;
      if (q.or) return q.or.some((s) => s.threadId === r.threadId);
      if (q.threadId) return q.threadId === r.threadId;
      if (q.gmailraw?.startsWith("{")) return r.uid === 4;
      if (q.gmailraw?.startsWith("rfc822msgid:")) return false;
      if (q.header) return !!q.header["X-Google-Original-Message-ID"];
      if (q.uid) {
        const [lo, hi] = String(q.uid).split(":").map(Number);
        return r.uid >= lo! && r.uid <= hi!;
      }
      return true;
    });
    return Promise.resolve(found.map((r) => r.uid));
  });
  const fetchAll = vi.fn((ids: number[], query: FetchQueryObject) =>
    Promise.resolve(
      rows.filter((r) => ids.includes(r.uid)).map((r) => (query.source ? r : { ...r, source: undefined }))
    )
  );
  const client = Object.assign(events, {
    usable: true,
    connect: vi.fn(() => Promise.resolve()),
    close: vi.fn(),
    list,
    mailboxOpen: open,
    search,
    fetchAll,
    messageFlagsAdd: vi.fn(() => Promise.resolve(true)),
    messageFlagsRemove: vi.fn(() => Promise.resolve(true))
  });
  const imap = vi.fn(() => client as unknown as Client);
  const smtp = Object.assign(new EventEmitter(), {
    sendMail: vi.fn<(mail: SendMailOptions) => Promise<unknown>>(() => Promise.resolve({})),
    close: vi.fn()
  });
  const make = vi.fn(() => smtp);
  return {
    connector: gmail({ imap, smtp: make }),
    client,
    imap,
    smtp,
    make,
    reset: () => {
      validity++;
    }
  };
}
afterEach(() => {
  vi.useRealTimers();
});
it("アカウントごとに順番に接続し、5分で閉じる", async () => {
  vi.useFakeTimers();
  const { connector, client, imap } = setup();
  const connected = await connector.connect({ email: account, app_password: "f a ke " });
  expect(connected).toEqual({
    ...a,
    scopes: [
      { id: "INBOX", name: "Inbox", selected: true },
      { id: "計画", name: "計画", selected: false }
    ]
  });
  expect(imap).toHaveBeenCalledWith(
    expect.objectContaining({
      host: "imap.gmail.com",
      port: 993,
      logger: false,
      auth: { user: account, pass: "fake" }
    })
  );
  const gate = Promise.withResolvers<void>();
  client.list.mockImplementationOnce(() => gate.promise.then(() => []));
  const jobs = [connector.scopes(a), connector.scopes(a)];
  await vi.advanceTimersByTimeAsync(1);
  expect(client.list).toHaveBeenCalledTimes(2);
  gate.resolve();
  await Promise.all(jobs);
  expect(imap).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(300000);
  expect(client.close).toHaveBeenCalledTimes(1);
  await connector.scopes(a);
  client.emit("error", new Error("secret"));
  await connector.scopes(a);
  expect(imap).toHaveBeenCalledTimes(3);
  await connector.close!();
  expect(client.close).toHaveBeenCalledTimes(3);
});
it("初回の期限、ラベル、分類、本人の別名の返信、アーカイブと UID の更新", async () => {
  const rows = [row(1), row(2, "15"), row(3, "16", ["計画"]), row(4, "17"), row(5, "18", [])];
  const { connector, client, reset } = setup(rows);
  const first = await connector.fetch(a, { ...request, scopes: null, open: ["16", "18"] });
  expect(first.items.map((i) => i.id)).toEqual(["15", "16", "17"]);
  expect(first.items[2]?.automatic).toBe(true);
  expect(first.closed).toEqual(["18"]);
  const every = await connector.fetch(a, { ...request, every: true });
  expect(every.items.map((x) => [x.id, x.aside])).toEqual([
    ["15", undefined],
    ["17", true]
  ]);
  rows.push(row(6, "15", ["\\Sent"], "alias@example.org"));
  rows[3]!.labels.clear();
  const next = await connector.fetch(a, {
    ...request,
    since: 9000,
    cursor: first.cursor,
    open: ["15", "16", "17"],
    scopes: null
  });
  expect(next.items).toHaveLength(1);
  expect(next.items[0]?.messages.map((m) => m.mine)).toEqual([false, true]);
  expect(next.items[0]?.reply?.to[0]?.address).toBe("a@example.org");
  expect(next.closed).toEqual(["15", "17"]);
  expect(client.messageFlagsAdd).not.toHaveBeenCalled();
  expect(client.messageFlagsRemove).not.toHaveBeenCalled();
  reset();
  expect((await connector.fetch(a, { ...request, cursor: next.cursor })).items).toHaveLength(1);
});
it("50会話ずつ取得し、古い順に直近30通を読む", async () => {
  const rows = Array.from({ length: 51 }, (_, i) => row(i + 2));
  const { connector } = setup(rows);
  const first = await connector.fetch(a, request);
  expect(first.more).toBe(true);
  expect(first.items).toHaveLength(50);
  const next = await connector.fetch(a, { ...request, cursor: first.cursor });
  expect(next.items.map((i) => i.id)).toEqual(["52"]);
  expect(next.more).toBe(false);
  for (let i = 53; i <= 83; i++) rows.push(row(i, "52"));
  const result = await connector.read(a, "52");
  expect(result.messages).toHaveLength(30);
  expect(result.messages[0]?.body).toBe("回答54");
  expect(result.messages.at(-1)?.body).toBe("回答83");
});
it("すべてのメールがなければ受信と送信を合わせる", async () => {
  const { connector } = setup([row(2, "15"), row(3, "15", ["\\Sent"])], true);
  const page = await connector.fetch(a, { ...request, open: ["15"] });
  expect(page.items[0]?.messages.map((m) => m.mine)).toEqual([false, true]);
  expect(page.closed).toEqual(["15"]);
});
it("日本語の検索、アーカイブと復帰で変更するのは Inbox だけ", async () => {
  const { connector, client } = setup([row(2, "15"), row(3, "15")]);
  const hits = await connector.search(a, "subject:質問", 3);
  expect(hits[0]).toMatchObject({ id: "15", excerpt: "回答3" });
  expect(client.search).toHaveBeenCalledWith({ gmailraw: "subject:質問" }, expect.anything());
  await connector.archive!(a, "15", true);
  await connector.archive!(a, "15", false);
  for (const method of [client.messageFlagsAdd, client.messageFlagsRemove])
    expect(method).toHaveBeenCalledWith([2, 3], ["\\Inbox"], { uid: true, useLabels: true, silent: true });
});
it("同じ鍵で同じIDを返し、書き換え前のIDも照合する。実際のメール形式でも確認する", async () => {
  const { connector, client, smtp, make } = setup();
  const id = await connector.send(a, out);
  expect(await connector.send(a, out)).toBe(id);
  expect(make).toHaveBeenCalledWith(
    expect.objectContaining({ host: "smtp.gmail.com", port: 465, secure: true })
  );
  expect(await connector.lookup(a, out)).toBe(id);
  expect(client.search).toHaveBeenCalledWith(
    { header: { "X-Google-Original-Message-ID": id } },
    expect.anything()
  );
  const stream = createTransport({ streamTransport: true, buffer: true });
  const { message } = await stream.sendMail(smtp.sendMail.mock.calls[0]![0]);
  const mail = await simpleParser(message);
  expect(mail.messageId).toBe(id);
  expect(mail.inReplyTo).toBe(out.meta.message_id);
  expect(mail.references).toEqual(["<0@example.org>", "<1@example.org>"]);
  expect(mail.subject).toBe("Re: 質問");
  expect(mail.text?.trim()).toBe(out.body);
  expect(mail.attachments[0]?.filename).toBe("資料.txt");
  expect(mail.headerLines.find((l) => l.key === "cc")?.line).toContain("b@example.org");
  if (!Buffer.isBuffer(message)) throw new Error("Expected a buffer");
  expect(message.toString()).not.toMatch(/format=flowed/i);
});
it.each(["address", "name"])("改行でのヘッダー追加を拒む %s", async (field) => {
  const { connector, make } = setup();
  await expect(
    connector.send(a, {
      ...out,
      to: [{ ...out.to[0]!, [field]: "a@example.org\r\nBcc: hidden@example.org" }]
    })
  ).rejects.toMatchObject({ code: "invalid_request" });
  expect(make).not.toHaveBeenCalled();
});
it.each([
  [550, "send_failed"],
  [535, "auth_expired"],
  [450, "timeout"],
  [0, "timeout"]
] as const)("SMTP %i", async (responseCode, code) => {
  const { connector, smtp } = setup();
  smtp.sendMail.mockRejectedValueOnce(Object.assign(new Error("secret"), { responseCode }));
  const result = connector.send(a, out);
  await expect(result).rejects.toMatchObject({ code });
  await expect(result).rejects.not.toThrow("secret");
});
it("認証失敗と通信障害を区別し、応答がなければ打ち切る", async () => {
  vi.useFakeTimers();
  const { connector, client } = setup();
  client.connect
    .mockRejectedValueOnce({ authenticationFailed: true })
    .mockRejectedValueOnce({ code: "ENOTFOUND" })
    .mockImplementationOnce(() => new Promise(() => {}));
  await expect(connector.connect(a.credential)).rejects.toMatchObject({ code: "auth_expired" });
  await expect(connector.connect(a.credential)).rejects.toMatchObject({ code: "not_connected" });
  const pending = expect(connector.connect(a.credential)).rejects.toMatchObject({ code: "timeout" });
  await vi.advanceTimersByTimeAsync(20000);
  await pending;
});
it("書きかけの返信を完了とみなさず、送信済みとして渡さない", async () => {
  const { connector } = setup([row(2, "15"), row(3, "15", ["\\Draft"], account)]);
  const page = await connector.fetch(a, { ...request, open: ["15"] });
  expect(page.closed).toEqual([]);
  expect(page.items[0]?.messages.map((m) => m.body)).toEqual(["回答2"]);
});
it("会話IDが不正ならラベルを書き換えない。戻すメールが見えなければ失敗を伝える", async () => {
  const { connector, client } = setup([]);
  await expect(connector.archive!(a, "", true)).rejects.toMatchObject({ code: "invalid_request" });
  expect(client.search).not.toHaveBeenCalled();
  await expect(connector.archive!(a, "15", false)).rejects.toMatchObject({ code: "not_found" });
  expect(client.messageFlagsRemove).not.toHaveBeenCalled();
});
