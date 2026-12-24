import { esc } from "./dom";

// 元の文だけを読み、作ったタグをもう一度解釈しない。
function inline(line: string) {
  let out = "",
    at = 0;
  for (const m of line.matchAll(
    /`([^`]+)`|\*\*([^*]+)\*\*|\[([^[\]]{1,500})\]\((?:(https?:\/\/[^\s()<>"]+)|<?(?!\s*[a-z][a-z\d+.-]*:)[^()<>]+>?)\)/gi
  )) {
    out += esc(line.slice(at, m.index));
    if (m[1]) out += "<code>" + esc(m[1]) + "</code>";
    else if (m[2]) out += "<b>" + esc(m[2]) + "</b>";
    else if (m[4] && URL.canParse(m[4])) {
      out +=
        '<a target="_blank" rel="noopener noreferrer" href="' +
        esc(new URL(m[4]).href) +
        '">' +
        esc(m[3]!) +
        "</a>";
    } else if (m[3] && !m[4])
      out += "<code>" + esc(m[3]) + "</code>"; // ファイルへのリンクは、名前だけ見せる
    else out += esc(m[0]);
    at = m.index + m[0].length;
  }
  return out + esc(line.slice(at));
}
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
      .map((v) => `<${tag}>${inline(v)}</${tag}>`)
      .join("") +
    "</tr>"
  );
}
// 記号も改行もない、ふつうの文だけの本文は、整えずにそのまま見せる
export const rich = (text: string): boolean =>
  /^\s*(?:[-+*]|\d+[.)]|#{1,6})\s|^```|\*\*|`|\]\(|\||[^\n]\n[^\n]/m.test(text);
export function markdown(source: string) {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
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
    else if (line.startsWith("```")) {
      flush();
      const code: string[] = [];
      while (i < lines.length && !lines[i]!.startsWith("```")) code.push(lines[i++]!);
      i++;
      blocks.push("<pre>" + esc(code.join("\n")) + "</pre>");
    } else if (head) {
      flush();
      blocks.push("<h4>" + inline(head[1]!) + "</h4>");
    } else if (list.test(line)) {
      flush();
      const tag = /^\s*\d/.test(line) ? "ol" : "ul";
      let items = "";
      i--;
      while (i < lines.length && list.test(lines[i]!))
        items += "<li>" + inline(lines[i++]!.replace(list, "")) + "</li>";
      blocks.push(`<${tag}>${items}</${tag}>`);
    } else if (line.includes("|") && next.includes("|") && cells(next).every((v) => /^:?-{3,}:?$/.test(v))) {
      flush();
      i++;
      let rows = "";
      while (lines[i]?.includes("|")) rows += row(lines[i++]!, "td");
      blocks.push("<table><thead>" + row(line, "th") + "</thead><tbody>" + rows + "</tbody></table>");
    } else paragraph.push(inline(line));
  }
  flush();
  return blocks.join("");
}
