import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import type { FetchMessageObject } from "imapflow";
import { fail } from "../../ops/context";
import type { Incoming, Person, ReplyTo } from "../types";
import { content } from "./body";

export const noReply = (address: string) =>
  /(?:^|[._+-])(?:do[._-]?not[._-]?reply|no[._-]?reply|donotreply|no[._-]?response)(?:[._+@-]|$)/i.test(
    address.split("@")[0]!
  );
const people = (field?: AddressObject | AddressObject[]): Person[] =>
  [field ?? []]
    .flat()
    .flatMap((group) =>
      group.value.flatMap(({ name, address }) => (address ? [{ name: name || address, address }] : []))
    );

export function automatic(mail: ParsedMail) {
  return (
    people(mail.from).some((p) => noReply(p.address)) ||
    mail.headerLines.some(({ key, line }) => {
      const value = line.slice(line.indexOf(":") + 1).trim();
      return (
        key === "list-id" ||
        key === "list-unsubscribe" ||
        (key === "auto-submitted" && !/^no\b/i.test(value)) ||
        (key === "precedence" && /^(bulk|list|junk)\b/i.test(value))
      );
    })
  );
}

export function replyTo(mail: ParsedMail, self: string[]): ReplyTo | null {
  const seen = new Set(self.map((s) => s.toLowerCase()));
  function include({ address }: Person) {
    const id = address.toLowerCase();
    if (noReply(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  }
  const to = people(mail.replyTo ?? mail.from).filter(include);
  if (!to.length) return null;
  const cc = [...people(mail.to), ...people(mail.cc)].filter(include);
  return {
    to,
    cc,
    meta: {
      subject: mail.subject ?? "",
      message_id: mail.messageId ?? "",
      references: [mail.references ?? []].flat().join(" ")
    }
  };
}
// 予定の招待・変更・中止・返事を運ぶメール。添えられただけの予定（METHOD:PUBLISH）は、ふつうのメール
function invitation(mail: ParsedMail) {
  return mail.attachments.some(
    ({ contentType, headers, content }) =>
      contentType === "text/calendar" &&
      /^(?:request|cancel|reply|counter|declinecounter)$/i.test(
        (headers.get("content-type") as { params?: Record<string, string> } | undefined)?.params?.method ??
          /^METHOD:(\w+)/m.exec(content.toString("utf8", 0, 4000))?.[1] ??
          ""
      )
  );
}
// Gmail が付け直したときも、送ったときの ID で見分ける
function original(mail: ParsedMail) {
  const line = mail.headerLines.find(({ key }) => key === "x-google-original-message-id")?.line;
  return line && /<[^<>\s]+>/.exec(line)?.[0];
}
export function title(subject: string, body: string) {
  return (
    subject
      .replace(/^(?:\s*(?:re|fw|fwd|aw|wg|sv|rv|res|tr|答复|回复|回覆|转发|轉寄|返信|転送)\s*[:：])+/i, "")
      .trim() ||
    body
      .trim()
      .match(/^[^。！？!?\n]*?(?:[。！？!?]|\.(?=\s|$)|\n|$)/)?.[0]
      ?.trim()
      .slice(0, 150) ||
    ""
  );
}

export function url(email: string, id: string) {
  return (
    "https://mail.google.com/mail/u/?authuser=" +
    encodeURIComponent(email) +
    "#all/" +
    BigInt(id).toString(16)
  );
}
export async function conversation(
  email: string,
  id: string,
  scope: string | null,
  rows: FetchMessageObject[],
  category: boolean
): Promise<Incoming> {
  const messages = [];
  let latest: ParsedMail | undefined;
  const self = [email];
  let subject = "",
    planned = false;
  for (const row of rows) {
    const mail = await simpleParser(row.source ?? fail("not_found"), {
      skipHtmlToText: true,
      skipTextToHtml: true,
      keepCidLinks: true
    });
    const from = people(mail.from)[0] ?? { name: "", address: "" };
    const mine = !!row.labels?.has("\\Sent") || from.address.toLowerCase() === email.toLowerCase();
    if (mine) self.push(from.address);
    else latest = mail;
    subject ||= mail.subject ?? "";
    planned = invitation(mail);
    messages.push({
      id: original(mail) ?? mail.messageId ?? row.emailId ?? fail("not_found"),
      mine,
      from,
      at: new Date(row.internalDate ?? mail.date ?? 0).getTime(),
      ...(await content(mail))
    });
  }
  return {
    id,
    scope,
    title: title(subject, messages[0]?.body ?? ""),
    url: url(email, id),
    kind: "message",
    messages,
    automatic: category || (!!latest && automatic(latest)),
    reply: latest ? replyTo(latest, self) : null,
    ...(planned ? { calendar: true } : {}),
    change: null
  };
}
