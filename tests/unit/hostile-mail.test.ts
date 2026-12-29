import { simpleParser } from "mailparser";
import { expect, it } from "vitest";
import { content, unquote } from "../../app/main/connectors/gmail/body";
import { title } from "../../app/main/connectors/gmail/message";
import { markdown } from "../../app/renderer/shell/markdown";

// メールは誰でも送れる。仕掛けのある1通で、アプリごと固まらないこと
const mail = (html: string) =>
  simpleParser("Content-Type: text/html; charset=utf-8\r\n\r\n" + html, {
    skipHtmlToText: true,
    skipTextToHtml: true,
    keepCidLinks: true
  }).then(content);
const MB = 1024 * 1024;
const fill = (part: string, size = MB) => part.repeat(Math.ceil(size / part.length));

it.each([
  ["閉じないタグ", "<a "],
  ["閉じない引用符", '<a "'],
  ["引用符の中のタグ", '<a "<a" '],
  ["閉じないコメント", "<!--"],
  ["深い入れ子", "<div>"],
  ["深い引用", "<blockquote>"],
  ["閉じるだけのタグ", "</div>"],
  ["表", "<table><tr><td>"],
  ["一覧", "<ul><li>"],
  ["リンク", '<a href="x">'],
  ["文字の参照", "&#x26;"]
])("1 MB の%sを、3秒以内に読み終える", async (_, part) => {
  const start = performance.now();
  await mail(fill(part) + "x");
  expect(performance.now() - start).toBeLessThan(3000);
});

it.each([
  ["日付の行", "2026年", "<a@"],
  ["前置きの行", "On ", " wrote"],
  ["見出しの行", "", "From: x\n"],
  ["空白", "", " "],
  ["記号", "", "**a[b](`|"]
])("1 MB の%sの本文も、3秒以内に整える", (_, head, part) => {
  const text = head + fill(part) + ":";
  const start = performance.now();
  unquote(text);
  title(text, text);
  markdown(text);
  expect(performance.now() - start).toBeLessThan(3000);
});

it("ふつうの引用と、閉じていないコメントは、これまでどおり除く", async () => {
  expect(unquote("了解です。\n2026年12月29日(火) 10:00 田中 <tanaka@example.com>:\n> 前の文")).toBe(
    "了解です。"
  );
  expect((await mail("<p>本文</p><!-- 途中で切れた")).body).toBe("本文");
});
