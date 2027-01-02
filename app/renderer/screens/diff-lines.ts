// 差分の行の指し方（案件の画面のコメントと、差分の絵で共通）
import type { ArtifactContent } from "@shared/model/artifact";
import type { DiffComment } from "@shared/model/item";

type DiffFile = Extract<ArtifactContent, { kind: "code_change" }>["files"][number];
// 差分の行。消した行は前のファイル（old）、ほかは新しいファイル（new）の番号で指す
type Line = Omit<DiffComment, "body">;
export const lineKey = ({ artifact_id, side, line, path }: Line): string =>
  `${artifact_id}:${side}:${line}:${path}`;
export function lineAt(key: string): Line {
  const [, artifact_id = "", side, line, path = ""] = /^([^:]*):(\w+):(\d+):(.*)$/s.exec(key) ?? [];
  return { artifact_id, side: side === "old" ? "old" : "new", line: Number(line), path };
}
// 出している行に、前と新しいファイルの番号を付ける（なければ null）
export function numbered(
  h: DiffFile["hunks"][number]
): { sign: string; text: string; was: number | null; now: number | null }[] {
  let o = h.old_start,
    n = h.new_start;
  return h.lines.map((l) => ({
    ...l,
    was: l.sign === "+" ? null : o++,
    now: l.sign === "-" ? null : n++
  }));
}
// 差分に出ている行か
export const hasLine = (files: DiffFile[], { path, side, line }: Line): boolean =>
  files.some(
    (f) =>
      f.path === path &&
      f.hunks.some((h) =>
        numbered(h).some((l) => (side === "old" ? l.now === null && l.was === line : l.now === line))
      )
  );
