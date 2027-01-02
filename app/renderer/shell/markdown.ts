import { esc } from "./dom";

const tags = new Map<string, [string, string]>([
  ["*", ["<i>", "</i>"]],
  ["_", ["<i>", "</i>"]],
  ["**", ["<b>", "</b>"]],
  ["***", ["<b><i>", "</i></b>"]]
]);

// 元の文だけを読み、作ったタグをもう一度解釈しない。
// cell：表のます。中で改行する書き方が <br> しかないので、そこだけ改行として読む。ほかの所では文字のまま
function parseInline(line: string, cell = false) {
  const out: string[] = [];
  const open: { mark: string; index: number }[] = [];
  let at = 0,
    emphasis = false;
  for (const m of line.matchAll(
    /`([^`]+)`|(\*+|_+)|\[([^[\]]{1,500})\]\((?:(https?:\/\/[^\s()<>"]+)|<?(?!\s*[a-z][a-z\d+.-]*:(?!\d{1,6}(?:[:-]\d+)?\s*>?\)))([^()<>]+)>?)\)|<br\s*\/?>/gi
  )) {
    out.push(esc(line.slice(at, m.index)));
    at = m.index + m[0].length;
    if (m[1]) out.push("<code>" + esc(m[1]) + "</code>");
    else if (cell && m[0].startsWith("<")) out.push("<br>");
    else if (m[2]) {
      const mark = m[2],
        pair = tags.get(mark);
      if (!pair) {
        out.push(esc(mark));
        continue;
      }
      const before = line[m.index - 1] ?? "",
        after = line[at] ?? "";
      // 英数字の途中やファイルのパターンを除き、日本語の前後は空白なしでも許す。
      // _ だけは、日本語の途中でも許さない（「企画書_v2_最終.pdf」のような名前を壊さない）
      const outside = mark === "_" ? /[\p{L}\p{N}_/\\]/u : mark === "*" ? /[\w/\\]/ : /[/\\]/;
      const prev = open.findIndex((entry) => entry.mark === mark);
      if (
        prev >= 0 &&
        !/\s/.test(before) &&
        !outside.test(after) &&
        !(after === "." && /\w/.test(line[at + 1] ?? ""))
      ) {
        out[open[prev]!.index] = pair[0];
        out.push(pair[1]);
        open.length = prev;
        emphasis = true;
      } else {
        // 同じ記号は直近の開始位置だけを覚え、閉じなければ文字のまま残す。
        if (after && !/[\s./\\]/.test(after) && !outside.test(before)) {
          if (prev >= 0) open.length = prev;
          open.push({ mark, index: out.length });
        } else if (prev >= 0 && !/\s/.test(before)) {
          // ファイルのパターンの途中（*test*.ts）。後ろの別の記号と、組にしない
          open.length = prev;
        }
        out.push(esc(mark));
      }
    } else if (m[4] && URL.canParse(m[4])) {
      out.push(
        '<a target="_blank" rel="noopener noreferrer" href="' +
          esc(new URL(m[4]).href) +
          '">' +
          esc(m[3]!) +
          "</a>"
      );
    } else if (m[3] && !m[4])
      // ファイルへのリンクは、名前だけ見せる。場所は、押して開けるように持っておく（shell/file-links）
      out.push(`<code data-file="${esc(m[5]?.trim() ?? "")}">${esc(m[3])}</code>`);
    else out.push(esc(m[0]));
  }
  out.push(esc(line.slice(at)));
  return { html: out.join(""), emphasis };
}
const inline = (line: string) => parseInline(line).html;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
function row(line: string, tag: "td" | "th") {
  return (
    "<tr>" +
    cells(line)
      .map((v) => `<${tag}>${parseInline(v, true).html}</${tag}>`)
      .join("") +
    "</tr>"
  );
}
const rule = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const quote = /^[ \t]*>[ \t]?/;
const maxQuoteDepth = 4;
// 記号も改行もない、ふつうの文だけの本文は、整えずにそのまま見せる
export const rich = (text: string): boolean =>
  /^[ \t]*(?:[-+*]|\d+[.)]|#{1,6})\s|`|\]\(|\||[^\n]\n[^\n]/m.test(text) ||
  text
    .split(/\r?\n/)
    .some((line) => rule.test(line) || quote.test(line) || (/[*_]/.test(line) && parseInline(line).emphasis));
export function markdown(source: string) {
  return render(source.replaceAll("\r\n", "\n").split("\n"), 0);
}
// 文書（.md）を1つ読むとき。会話の中と違って、いちばん上の見出しは大きく出す
export const documentHtml = (source: string): string =>
  render(
    source
      .replaceAll("\r\n", "\n")
      .replace(/^---\n[\s\S]*?\n---\n/, "")
      .split("\n"),
    0,
    "h3"
  );
function render(lines: string[], depth: number, top = "h4"): string {
  const blocks: string[] = [];
  let paragraph: string[] = [];
  function flush() {
    if (paragraph.length) blocks.push("<p>" + paragraph.join("<br>") + "</p>");
    paragraph = [];
  }
  for (let i = 0; i < lines.length;) {
    const line = lines[i++]!,
      next = lines[i] ?? "";
    const head = /^#{1,6}\s+(.+)/.exec(line);
    const list = /^\s*[-+*]\s+/.test(line) ? /^\s*[-+*]\s+/ : /^\s*\d+[.)]\s+/;
    if (!line.trim()) flush();
    else if (rule.test(line)) {
      flush();
      blocks.push("<hr>");
    } else if (depth < maxQuoteDepth && quote.test(line)) {
      flush();
      // 深い引用は最後の段にまとめ、記号の数だけ再帰しない。
      const prefix = depth + 1 === maxQuoteDepth ? /^[ \t]*(?:>[ \t]*)+/ : quote;
      const quoted = [line.replace(prefix, "")];
      while (i < lines.length && quote.test(lines[i]!)) quoted.push(lines[i++]!.replace(prefix, ""));
      blocks.push("<blockquote>" + render(quoted, depth + 1) + "</blockquote>");
    } else if (line.startsWith("```")) {
      flush();
      const code: string[] = [];
      while (i < lines.length && !lines[i]!.startsWith("```")) code.push(lines[i++]!);
      i++;
      blocks.push("<pre>" + esc(code.join("\n")) + "</pre>");
    } else if (head) {
      flush();
      const tag = line.startsWith("# ") ? top : "h4";
      blocks.push(`<${tag}>${inline(head[1]!)}</${tag}>`);
    } else if (list.test(line)) {
      flush();
      const tag = /^\s*\d/.test(line) ? "ol" : "ul";
      let items = "";
      i--;
      while (i < lines.length && list.test(lines[i]!) && !rule.test(lines[i]!))
        items += "<li>" + inline(lines[i++]!.replace(list, "")) + "</li>";
      blocks.push(`<${tag}>${items}</${tag}>`);
    } else if (line.includes("|") && next.includes("|") && cells(next).every((v) => /^:?-{3,}:?$/.test(v))) {
      flush();
      i++;
      let rows = "";
      while (lines[i]?.includes("|") && !quote.test(lines[i]!)) rows += row(lines[i++]!, "td");
      blocks.push("<table><thead>" + row(line, "th") + "</thead><tbody>" + rows + "</tbody></table>");
    } else paragraph.push(inline(line));
  }
  flush();
  return blocks.join("");
}
