// 選んだ・貼りつけた・落としたファイルを読んで、入力欄につける
// 読み終わる前に送ると、ファイルだけが抜ける。送る前に、その欄で読んでいるものを全部待つ（画面詳細設計 1-2）
import type { FileRef } from "./composer";
import { failed } from "./failure";
import { toast } from "./toast";

const LIMIT = 10 * 1024 * 1024;
// 欄（書きかけの名前か、作っている自動の作業）ごとの、読んでいるところ。全部読めたかを返す
const reading = new Map<unknown, Set<Promise<boolean>>>();

export const isReading = (owner: unknown): boolean => reading.has(owner);
export const allRead = async (owner: unknown): Promise<boolean> =>
  (await Promise.all([...(reading.get(owner) ?? [])])).every(Boolean);

// add：読めたものを、欄に足す。読めなかったものは知らせて、ほかはそのまま足す
export async function attachTo(
  owner: unknown,
  files: Iterable<File> | null | undefined,
  add: (refs: FileRef[]) => void,
  { imagesOnly = false }: { imagesOnly?: boolean } = {}
): Promise<void> {
  const list = [...(files ?? [])].filter((f) => !imagesOnly || f.type.startsWith("image/"));
  const small = list.filter((f) => f.size <= LIMIT);
  if (small.length < list.length)
    toast(list.find((f) => f.size > LIMIT)?.name ?? "", "Files can be up to 10 MB");
  if (!small.length) return;
  const work = Promise.all(
    small.map((f) =>
      read(f).catch((error: unknown) => {
        failed(f.name)(error);
        return null;
      })
    )
  ).then((refs) => {
    const got = refs.filter((r) => r !== null);
    if (got.length) add(got);
    return got.length === refs.length;
  });
  const mine = reading.get(owner) ?? new Set();
  reading.set(owner, mine.add(work));
  await work.catch(() => {});
  mine.delete(work);
  if (!mine.size) reading.delete(owner);
}
// 画像として出せない形式（GIF など）は、ファイルとして付ける（ファイル仕様書）
async function read(f: File): Promise<FileRef> {
  const url = await dataUrl(f);
  return {
    kind: /^image\/(png|jpeg|webp)$/.test(f.type) ? "image" : "file",
    name: f.name || "image.png",
    mime: f.type || "application/octet-stream",
    data: url.slice(url.indexOf(",") + 1)
  };
}
const dataUrl = (f: File): Promise<string> =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => fail(new Error("file could not be read"));
    reader.readAsDataURL(f);
  });
