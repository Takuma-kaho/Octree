const OPEN = "「『（(［[“",
  CLOSE = "」』）)］]”";

// はじめの一文（1行目から）。終わりの記号も含める。かぎかっこの中の「。」「!」では切らない
export function firstSentence(text: string) {
  const line = text.trim().split("\n")[0]!.trim(),
    chars = Array.from(line);
  let depth = 0;
  for (const [i, c] of chars.entries()) {
    if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c)) depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      const next = chars[i + 1];
      if (
        /[。！？]/.test(c) ||
        (/[!?]/.test(c) && (!next || !/[\w!?]/.test(next))) ||
        (c === "." && (!next || /\s/.test(next)))
      )
        return chars.slice(0, i + 1).join("");
    }
  }
  return line;
}
