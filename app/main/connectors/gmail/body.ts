import { simpleParser, type ParsedMail } from "mailparser";
import type { IncomingFile } from "../types";

const attribution =
  /^(?:On .+ wrote|.+(?:さんが書きました|のメール|書きました)|\d{4}年.*<.+@.+>|Am .+ schrieb .+|Le .+ a écrit\s*|El .+ escribió|Em .+ escreveu|.+(?:写道|寫道|님이 작성|님이 씀|작성자 .+님))\s*[:：]$/i;
const sender = /^(?:From|差出人|送信者|发件人|寄件者|보낸 사람|De|Von)\s*[:：]/i;
const sent =
  /^(?:Sent|Date|送信日時|日時|发送时间|寄件日期|보낸 날짜|Enviado|Envoyé|Gesendet|Fecha|Data)\s*[:：]/i;

// 引用の前置きは1行の短い文。長い行まで調べると、仕掛けのある1通でアプリごと固まる
const introduces = (line: string) => line.length <= 500 && attribution.test(line);
export function unquote(text: string) {
  const lines = text.trim().split(/\r?\n/);
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (
      /^[-_]{2,}\s*(?:Original Message|元のメッセージ|原始邮件|原始郵件|원본 메시지|Mensaje original|Mensagem original|Message d'origine|Ursprüngliche Nachricht)\s*[-_]{2,}$/i.test(
        line
      )
    )
      break;
    if (sender.test(line) && lines.slice(i + 1, i + 5).some((s) => sent.test(s.trim()))) {
      while (kept.length && /^[_\s-]*$/.test(kept.at(-1)!)) kept.pop();
      break;
    }
    if (/^[>＞]/.test(line)) continue;
    if (introduces(line)) continue;
    if (/^On /i.test(line) && introduces(line + " " + lines[i + 1]?.trim())) {
      i++;
      continue;
    }
    kept.push(lines[i]!);
  }
  return kept.join("\n").trim() || text.trim();
}

function attribute(tag: string, key: string) {
  const match = new RegExp("\\s" + key + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i").exec(tag);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
}

// 引用や非表示の要素の中にある画像も除く
function visible(html: string, quotes: boolean) {
  const images = new Set<string>();
  let hidden = "",
    depth = 0;
  // 閉じていないタグやコメントが何万個あっても、読むのは1回で済むようにする
  const markup = html.replace(
    /<!--(?:[\s\S]*?-->|[\s\S]*$)|<([/]?)([\w:-]+)(?:"[^"]*"|'[^']*'|[^'"<>])*>|[^<]+|</g,
    (tag: string, end: string, name: string) => {
      if (!name) return hidden || tag.startsWith("<!--") ? "" : tag;
      const key = name.toLowerCase();
      if (hidden) {
        if (key === hidden) depth += end ? -1 : 1;
        if (!depth) hidden = "";
        return "";
      }
      if (end) return tag;
      const style = attribute(tag, "style");
      if (
        /^(script|style|head|template)$/.test(key) ||
        /\shidden(?:\s|=|>)/i.test(tag) ||
        attribute(tag, "aria-hidden") === "true" ||
        /(?:display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all|opacity\s*:\s*0(?:\s|;|$))/i.test(
          style
        ) ||
        (quotes && (key === "blockquote" || /\b(?:gmail_quote|yahoo_quoted)\b/.test(attribute(tag, "class"))))
      ) {
        if (
          !/^(img|input|br|hr|meta|link|source|wbr|area|base|col|embed|param|track)$/.test(key) &&
          !tag.endsWith("/>")
        ) {
          hidden = key;
          depth = 1;
        }
        return "";
      }
      if (key === "img") {
        const src = attribute(tag, "src");
        const tiny = ["width", "height"].every(
          (k) =>
            /^[01](?:px)?$/i.test(attribute(tag, k)) || new RegExp(k + "\\s*:\\s*[01]px", "i").test(style)
        );
        if (!tiny && /^cid:/i.test(src)) images.add(src.slice(4));
        return "";
      }
      return tag;
    }
  );
  return { markup, images };
}
async function htmlText(html: string) {
  const { text } = await simpleParser("Content-Type: text/html; charset=utf-8\r\n\r\n" + html, {
    skipTextToHtml: true
  });
  return text?.trim() ?? "";
}
function pixel(data: Buffer) {
  if (data.length >= 24 && data.toString("ascii", 1, 4) === "PNG")
    return data.readUInt32BE(16) === 1 && data.readUInt32BE(20) === 1;
  return (
    data.length >= 10 &&
    data.toString("ascii", 0, 3) === "GIF" &&
    data.readUInt16LE(6) === 1 &&
    data.readUInt16LE(8) === 1
  );
}

export async function content(mail: ParsedMail) {
  const html = mail.html || "";
  let view = visible(html, true);
  let body = mail.text?.trim() || (await htmlText(view.markup));
  if (!body && html) {
    view = visible(html, false);
    body = await htmlText(view.markup);
  }
  let remaining = 25 * 1024 * 1024;
  const files: IncomingFile[] = [];
  for (const part of mail.attachments) {
    const { content: data, contentType: mime, filename, cid } = part;
    if (
      data.length > 10 * 1024 * 1024 ||
      data.length > remaining ||
      /^(?:winmail\.dat|smime\.p7s)$|\.ics$/i.test(filename ?? "") ||
      /^(?:text\/calendar|application\/(?:ms-tnef|(?:x-)?pkcs7-signature|ics))$/i.test(mime)
    )
      continue;
    if (mime.startsWith("image/") && ((cid && !view.images.has(cid)) || pixel(data))) continue;
    files.push({ name: filename || cid || "attachment", mime, data });
    remaining -= data.length;
  }
  return { body: unquote(body), files };
}
