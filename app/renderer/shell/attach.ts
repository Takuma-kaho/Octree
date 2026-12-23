// 選んだ・貼りつけた・落としたファイルを読んで、入力欄につける
// 読み終わる前に送ると、ファイルだけが抜ける。どの欄で読んでいるかを shell/send に伝え、送る前に待ってもらう
import type { FileRef } from "./composer";
import { failed } from "./failure";
import { readFor, readsOf } from "./send";
import { toast } from "./toast";

const LIMIT = 10 * 1024 * 1024;

// owner：つける欄（書きかけの名前か、作っている自動の作業）。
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
  const all = Promise.all(
    small.map((f) =>
      read(f).catch((error: unknown) => {
        failed(f.name)(error);
        return null;
      })
    )
  );
  // 読み終わった順ではなく、つけた順に並べる（順番が違うと、送り直しが別のものになる）
  const work = Promise.allSettled(readsOf(owner)).then(async () => {
    const refs = await all;
    const got = refs.filter((r) => r !== null);
    if (got.length) add(got);
    return got.length === refs.length ? got : null;
  });
  await readFor(owner, work);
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
    // やめさせられたときも終わりにする。終わらないと、この欄からは何も送れなくなる
    reader.onerror = reader.onabort = () => fail(new Error("file could not be read"));
    reader.readAsDataURL(f);
  });
