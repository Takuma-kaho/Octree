// 送ったのに、まだ答えの届いていないもの（画面詳細設計 1-2）
// 裏は受けたのに答えだけが届かないことがある。同じ文をもう一度送るときに同じ番号（op_id）を渡せば、
// 裏は2回目を実行せず、はじめの答えを返す。窓を開き直しても続けられるように、窓に残す
const KEY = "octree.tries.v1";
interface Try {
  id: string;
  // 送る中身の目印。違う中身に同じ番号を使うと、裏が断る（黙って1つになることはない）
  mark: string;
}
const all = new Map<string, Try>();
try {
  const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  if (typeof saved === "object" && saved !== null)
    for (const [key, v] of Object.entries(saved) as [string, unknown][])
      if (typeof v === "object" && v !== null && "id" in v && "mark" in v)
        if (typeof v.id === "string" && typeof v.mark === "string") all.set(key, { id: v.id, mark: v.mark });
} catch {
  // 読めなければ、なかったことにする
}
function write(): void {
  try {
    if (all.size) localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all)));
    else localStorage.removeItem(KEY);
  } catch {
    // 残せなくても、この窓を開いているあいだは覚えている
  }
}
// 添付は大きいので、中身そのものは残さない
function markOf(text: string): string {
  let a = 0x811c9dc5,
    b = 0x1000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b + c, 0x85ebca6b) ^ (b >>> 13);
  }
  return `${text.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

export const tries = {
  // key：どの欄から送るか。again：前にも送った（答えが届いていない）ものか
  take(key: string, op: string, input: object): { id: string; again: boolean } {
    const mark = markOf(`${op}:${JSON.stringify(input)}`),
      before = all.get(key);
    if (before?.mark === mark) return { id: before.id, again: true };
    const id = `ui_${crypto.randomUUID()}`;
    all.set(key, { id, mark });
    write();
    return { id, again: false };
  },
  // 答えが届いた、または、書いた文を消した。次に送るものは、同じ文でも別のもの
  forget(key: string): void {
    if (all.delete(key)) write();
  }
};
