import { describe, it, expect } from "vitest";
import { simpleParser } from "mailparser";
import { content, unquote } from "../../app/main/connectors/gmail/body";
import { automatic, replyTo, title, conversation, url } from "../../app/main/connectors/gmail/message";

describe("引用", () => {
  it.each([
    "On Mon, A wrote:",
    "2026年1月1日に田中さんが書きました：",
    "2026年1月1日 A <a@example.org>:",
    "Le lundi, A a écrit :",
    "Am Montag schrieb A:",
    "El lunes, A escribió:",
    "Em seg., A escreveu:",
    "周一，A 写道：",
    "週一，A 寫道：",
    "월요일 A님이 작성:",
    "On Monday,\nA wrote:"
  ])("%s", (prefix) => {
    expect(unquote("確認します。\n\n" + prefix + "\n> 前の文")).toBe("確認します。");
  });
  it.each([
    "-----Original Message-----",
    "From: A\nSent: Monday",
    "差出人：田中\n送信日時：昨日",
    "Von: A\nGesendet: Montag"
  ])("区切り %s", (header) => {
    expect(unquote("了解\n" + header + "\n引用")).toBe("了解");
  });
  it("引用だけなら残す。途中の返信も残す", () => {
    expect(unquote("> 引用")).toBe("> 引用");
    expect(unquote("> A\nはい\n> B\nいいえ")).toBe("はい\nいいえ");
  });
});

it("Reply-Toを優先し、本人・別名・同じ人・自動配信を外す", async () => {
  const mail = await simpleParser(
    [
      "From: A <a@example.org>",
      "Reply-To: Desk <desk@example.org>",
      "To: ME@example.org, b@example.org, alias@example.org",
      "Cc: B@example.org, desk@example.org, no-reply@example.org, c@example.org",
      "Message-ID: <1@example.org>",
      "References: <0@example.org>",
      "Subject: Re: Test",
      "",
      "本文"
    ].join("\r\n")
  );
  const reply = replyTo(mail, ["me@example.org", "alias@example.org"]);
  expect(reply?.to).toEqual([{ name: "Desk", address: "desk@example.org" }]);
  expect(reply?.cc.map((p) => p.address)).toEqual(["b@example.org", "c@example.org"]);
  expect(reply?.meta).toEqual({
    subject: "Re: Test",
    message_id: "<1@example.org>",
    references: "<0@example.org>"
  });
});
it.each([
  "List-Id: abc <list.example.org>",
  "List-Unsubscribe: <mailto:stop@example.org>",
  "Auto-Submitted: auto-replied",
  "Precedence: bulk",
  "Precedence: List",
  "Precedence: junk",
  "From: noreply@example.org",
  "From: do-not-reply@example.org",
  "From: donotreply@example.org"
])("自動配信 %s", async (header) => {
  const mail = await simpleParser(header + "\r\n\r\nTest");
  expect(automatic(mail)).toBe(true);
  if (header.startsWith("From")) expect(replyTo(mail, [])).toBeNull();
});
it("本文から題を作る。数字の大きい会話も正しく開く", async () => {
  expect(automatic(await simpleParser("Auto-Submitted: no\r\n\r\nTest"))).toBe(false);
  expect(title("Re: Fwd: 会議", "")).toBe("会議");
  expect(title("", "続けますか？ 次の文。")).toBe("続けますか？");
  expect(title("", "One. Two.")).toBe("One.");
  expect(url("a+b@example.org", "18446744073709551615")).toBe(
    "https://mail.google.com/mail/u/?authuser=a%2Bb%40example.org#all/ffffffffffffffff"
  );
});
it("ISO-2022-JP の日本語と Message-ID のないメール", async () => {
  const source = Buffer.from(
    "From: a@example.org\r\nContent-Type: text/plain; charset=iso-2022-jp\r\n\r\n\x1b$BF|K\\8l\x1b(B",
    "ascii"
  );
  const result = await conversation(
    "me@example.org",
    "15",
    null,
    [{ uid: 1, seq: 1, emailId: "99", source }],
    false
  );
  expect(result.messages[0]).toMatchObject({ id: "99", body: "日本語" });
});
it("HTML のリンクと表示画像だけを残す", async () => {
  const html =
    '<style>css</style><script>bad</script><p>日本語 <a href="https://example.org/a">資料</a></p><div style="display:none"><b>秘密</b></div><span hidden>秘密</span><blockquote>引用</blockquote><img src="cid:ok"><img src="cid:tiny" width="1" height="1">';
  const source = [
    'Content-Type: multipart/related; boundary="x"',
    "",
    "--x",
    "Content-Type: text/html; charset=UTF-8",
    "",
    html,
    ...["ok", "tiny", "unused"].flatMap((id) => [
      "--x",
      "Content-Type: image/png",
      "Content-ID: <" + id + ">",
      "Content-Disposition: inline; filename=" + id + ".png",
      "",
      "abc"
    ]),
    "--x--"
  ].join("\r\n");
  const { body, files } = await content(
    await simpleParser(source, { skipHtmlToText: true, keepCidLinks: true })
  );
  expect(body).toContain("日本語");
  expect(body).toContain("https://example.org/a");
  expect(body).not.toMatch(/秘密|bad|css|引用/);
  expect(files.map((f) => f.name)).toEqual(["ok.png"]);
});
it("文字を優先し、添付の種類と容量を制限する", async () => {
  const mail = await simpleParser(
    "Content-Type: application/octet-stream; name=data.bin\r\nContent-Disposition: attachment\r\n\r\ndata"
  );
  mail.text = "文字";
  mail.html = "<p>HTML</p>";
  mail.attachments = ["winmail.dat", "smime.p7s", "test.ics", "a", "b", "c", "d", "e"].map((filename, i) => ({
    ...mail.attachments[0]!,
    filename,
    content: Buffer.alloc([1, 1, 1, 11, 10, 10, 6, 5][i]! * 1024 * 1024)
  }));
  const result = await content(mail);
  expect(result.body).toBe("文字");
  expect(result.files.map((f) => f.name)).toEqual(["b", "c", "e"]);
});
