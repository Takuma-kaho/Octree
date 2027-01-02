import { expand } from "../git";
import { findNames } from "../files/names";
import type { Dialogs } from "../files/storage";
import { fail } from "../ops/context";

const files = new Map([
  [
    "src/sync/queue.ts",
    `import type { Note } from "./note";
import { store } from "./store";

export class SyncQueue {
  private pending = new Map<string, Note>();
  private tail: Promise<void> = Promise.resolve();

  // 前の書き込みが終わってから、次を始める
  enqueue(task: () => Promise<void>) {
    this.tail = this.tail.then(task, task);
    return this.tail;
  }

  push(note: Note) {
    this.pending.set(note.id, note);
    return this.enqueue(() => this.flush(note.id));
  }

  private async flush(id: string) {
    const note = this.pending.get(id);
    if (!note) return;
    await store.write(note);
    if (this.pending.get(id) === note) this.pending.delete(id);
  }
}
`
  ],
  [
    "src/sync/merge.ts",
    `import type { Note } from "./note";

export function merge(local: Note, remote: Note) {
  // 時計のずれに負けないよう、版の番号でくらべる
  return remote.version > local.version ? remote : local;
}
`
  ],
  ["docs/sync.md", "# メモの同期\n\n書き込みは順番に行う。同じメモを続けて直したら、最後の版を送る。\n"]
]);

export const demoFiles: Pick<Dialogs, "findFiles" | "readFile" | "openFolder"> = {
  findFiles: (folder, names) =>
    findNames(
      names,
      [expand(folder.path) || "/memo-app"],
      (path) => Promise.resolve(files.has(path)),
      () => Promise.resolve([...files.keys()])
    ),
  openFolder(_, _folder, file) {
    if (file && !files.has(file.path)) fail("not_found", "Check that the file still exists.");
    return Promise.resolve();
  },
  readFile(_, path) {
    const text = files.get(path) ?? fail("not_found", "Check that the file still exists.");
    return Promise.resolve({ path, text, src: null, more: false });
  }
};
