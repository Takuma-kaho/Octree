// 送ったのに、まだ答えの届いていないもの（画面詳細設計 2-6）
// 裏は受けたのに答えだけが届かないことがある。同じ文をもう一度送るときに同じ番号（op_id）を渡せば、
// 裏は2回目を実行せず、はじめの答えを返す。窓を開き直しても続けられるように、窓に残す
const KEY = "octree.tries.v1";
export interface Try {
  id: string;
  // 送る中身の目印。違う中身に同じ番号を使うと、裏が断る（黙って1つになることはない）
  mark: string;
}
const all = new Map<string, Try>();
// 書き直したので、やめた番号。⌘Z で元の文に戻したら、また使う
const aside = new Map<string, Try>();
// 鍵の入った中身。目印だけでも総当たりで当てられるので、窓にも残さない
const secret = new Set<string>();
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
    const keep = [...all].filter(([key]) => !secret.has(key));
    if (keep.length) localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keep)));
    else localStorage.removeItem(KEY);
  } catch {
    // 残せなくても、この窓を開いているあいだは覚えている
  }
}
// 添付は大きいので、中身そのものは残さない
export function markOf(op: string, input: object): string {
  const text = `${op}:${JSON.stringify(input)}`;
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
  // key：どの欄から送ったか
  last: (key: string): Try | undefined => all.get(key),
  keep(key: string, sent: Try, hasSecret = false): void {
    if (hasSecret) secret.add(key);
    aside.delete(key);
    all.set(key, sent);
    write();
  },
  // 答えが届いた、または、書いた文を消した。次に送るものは、同じ文でも別のもの
  // id を渡したら、その番号のときだけ（あとから送ったものの番号は消さない）
  forget(key: string, id?: string): void {
    const ours = (t?: Try): boolean => !!t && (id === undefined || t.id === id);
    if (ours(aside.get(key))) aside.delete(key);
    if (ours(all.get(key)) && all.delete(key)) write();
  },
  setAside(key: string, sent = all.get(key), hasSecret = secret.has(key)): void {
    if (!sent) return;
    tries.forget(key, sent.id);
    aside.set(key, sent);
    if (hasSecret) secret.add(key);
  },
  // 目印も比べるので、違う中身に同じ番号を使うことはない
  takeBack(key: string): void {
    const sent = aside.get(key);
    if (sent && !all.has(key)) tries.keep(key, sent);
  },
  // もう送り直すことのないものを捨てる
  prune(stays: (key: string) => boolean): void {
    for (const key of [...all.keys()]) if (!stays(key)) tries.forget(key);
  }
};
