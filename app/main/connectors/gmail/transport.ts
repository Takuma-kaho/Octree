import { createHash } from "node:crypto";
import { ImapFlow, type ImapFlowOptions } from "imapflow";
import { createTransport, type SendMailOptions, type SMTPTransportOptions } from "nodemailer";
import { Failure, fail } from "../../ops/context";
import type { Account, Outgoing } from "../types";

type Client = Pick<
  ImapFlow,
  | "usable"
  | "connect"
  | "close"
  | "on"
  | "list"
  | "mailboxOpen"
  | "search"
  | "fetchAll"
  | "messageFlagsAdd"
  | "messageFlagsRemove"
>;
interface Smtp {
  sendMail(mail: SendMailOptions): Promise<unknown>;
  close(): void;
  on(event: "error", handle: (error: Error) => void): unknown;
}
export interface Options {
  imap?: (options: ImapFlowOptions) => Client;
  smtp?: (options: SMTPTransportOptions) => Smtp;
}
const timeout = 20000;
// bytes は、添付の大きいメールで打ち切らないための目安（遅い網で毎秒100KB）
export async function timed<T>(job: Promise<T>, bytes = 0): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      job,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Failure("timeout", "Try again later.")), timeout + bytes / 100);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function failure(error: unknown, sending = false): never {
  if (error instanceof Failure) throw error;
  const { code, authenticationFailed, responseCode } = (error ?? {}) as {
    code?: string;
    authenticationFailed?: boolean;
    responseCode?: number;
  };
  if (authenticationFailed || code === "EAUTH" || responseCode === 535) fail("auth_expired");
  if (sending && responseCode && responseCode >= 500 && responseCode < 600) fail("send_failed");
  fail(sending || /timeout|timedout/i.test(code ?? "") ? "timeout" : "not_connected");
}
export function messageId(key: string) {
  return "<" + createHash("sha256").update(key).digest("hex") + "@octree.local>";
}
function valid(address: string) {
  return /^[^\s<>,;:"@\\]+@[^\s<>,;:"@\\]+$/u.test(address);
}
function outgoing(email: string, out: Outgoing): SendMailOptions {
  const reply = out.thread !== null;
  const parent = out.meta.message_id;
  const subject = reply
    ? "Re: " + (out.meta.subject ?? out.subject ?? "").replace(/^(?:re:\s*)+/i, "")
    : (out.subject ?? "");
  if (
    !valid(email) ||
    !out.to.length ||
    [...out.to, ...out.cc].some((p) => !valid(p.address) || /[\r\n]/.test(p.name)) ||
    [subject, parent, out.meta.references, ...out.files.flatMap((f) => [f.name, f.mime])].some(
      (s) => s && /[\r\n]/.test(s)
    )
  )
    fail("invalid_request");
  return {
    from: email,
    to: out.to,
    cc: out.cc,
    subject,
    text: out.body,
    textEncoding: "base64",
    messageId: messageId(out.key),
    ...(reply && parent
      ? { inReplyTo: parent, references: [out.meta.references, parent].filter(Boolean).join(" ") }
      : {}),
    attachments: out.files.map((f) => ({ filename: f.name, contentType: f.mime, content: f.data })),
    disableFileAccess: true,
    disableUrlAccess: true
  };
}

class Session {
  client?: Client;
  private password?: string;
  private idle?: NodeJS.Timeout;
  private tail = Promise.resolve();
  constructor(
    private options: Options,
    private expire: () => void
  ) {}
  run<T>(operation: () => Promise<T>, closing = false) {
    clearTimeout(this.idle);
    const result = this.tail.then(operation);
    const done = result.then(
      () => {},
      () => {}
    );
    this.tail = done;
    void done.then(() => {
      if (this.tail !== done) return;
      if (closing) {
        this.expire();
        return;
      }
      this.idle = setTimeout(() => {
        this.disconnect();
        this.expire();
      }, 300000).unref();
    });
    return result;
  }
  disconnect() {
    clearTimeout(this.idle);
    const client = this.client;
    this.client = undefined;
    this.password = undefined;
    client?.close();
  }
  async imap<T>({ account, credential }: Account, work: (client: Client) => Promise<T>) {
    try {
      if (!this.client?.usable || this.password !== credential.app_password) {
        this.disconnect();
        const make = this.options.imap ?? ((config) => new ImapFlow(config));
        const client = make({
          host: "imap.gmail.com",
          port: 993,
          secure: true,
          logger: false,
          disableBinary: true,
          auth: { user: account, pass: credential.app_password! },
          connectionTimeout: timeout,
          greetingTimeout: timeout
        });
        this.client = client;
        this.password = credential.app_password;
        client.on("error", () => {
          if (this.client === client) this.disconnect();
        });
        await timed(client.connect());
      }
      return await work(this.client);
    } catch (error) {
      this.disconnect();
      return failure(error);
    }
  }
  async send({ account, credential }: Account, out: Outgoing) {
    const mail = outgoing(account, out);
    let smtp: Smtp | undefined;
    try {
      const make = this.options.smtp ?? ((options) => createTransport(options));
      smtp = make({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        logger: false,
        auth: { user: account, pass: credential.app_password },
        connectionTimeout: timeout,
        greetingTimeout: timeout,
        socketTimeout: timeout
      });
      const errors = new Promise<never>((_, reject) => smtp?.on("error", reject));
      await timed(Promise.race([smtp.sendMail(mail), errors]));
      return messageId(out.key);
    } catch (error) {
      return failure(error, true);
    } finally {
      smtp?.close();
    }
  }
}
export function sessions(options: Options) {
  const pool = new Map<string, Session>();
  // 取り込みに時間がかかっても、送るほうを待たせない
  function session({ account }: Account, use: "read" | "send") {
    const key = account.toLowerCase() + " " + use;
    let item = pool.get(key);
    if (!item) {
      item = new Session(options, () => pool.delete(key));
      pool.set(key, item);
    }
    return item;
  }
  return {
    imap: <T>(a: Account, work: (client: Client) => Promise<T>, use: "read" | "send" = "read") => {
      const item = session(a, use);
      return item.run(() => item.imap(a, work));
    },
    send: (a: Account, out: Outgoing) => {
      const item = session(a, "send");
      return item.run(() => item.send(a, out));
    },
    async close(a?: Account) {
      for (const [key, item] of pool) {
        if (a && key.split(" ")[0] !== a.account.toLowerCase()) continue;
        await item.run(() => Promise.resolve(item.disconnect()), true);
      }
    }
  };
}
export type { Client };
