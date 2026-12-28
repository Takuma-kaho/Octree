// 付けた名前を、そのままフォルダの名前にする。場所の区切りや、使えない文字だけを替える
export function folderName(name: string): string {
  const safe = name
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[/\\:*?"<>|\u0000-\u001f\u007f]+/g, "-")
    // 先頭の . は隠しフォルダに、- はコマンドの指定になってしまう
    .replace(/^[\s.-]+|[\s.-]+$/g, "");
  // 日本語は1文字3バイト。番号を付けても、名前の長さの上限（255バイト）に収める
  let size = 0,
    cut = "";
  for (const c of safe) {
    size += new TextEncoder().encode(c).length;
    if (size > 200) break;
    cut += c;
  }
  return cut.trimEnd() || "New project";
}
