// 下書き（メールの返信など）の、まだ裏に残していない直し（画面詳細設計 2-2）
// 直した文はすぐに窓に残す。残す前にアプリを閉じても、次に開いたときに裏へ残せるように
const KEY = "octree.edits.v1";
const all = new Map<string, string>();
try {
  const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  if (typeof saved === "object" && saved !== null)
    for (const [id, body] of Object.entries(saved)) if (typeof body === "string") all.set(id, body);
} catch {
  // 読めなければ、直しなしで始める
}
function write(): void {
  try {
    if (all.size) localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all)));
    else localStorage.removeItem(KEY);
  } catch {
    // 残せなくても、いまの画面の操作は続ける
  }
}
export const edits = {
  ids: (): string[] => [...all.keys()],
  has: (id: string): boolean => all.has(id),
  get: (id: string): string | undefined => all.get(id),
  set(id: string, body: string): void {
    all.set(id, body);
    write();
  },
  // body を渡したら、そのあとで直していないときだけ消す
  drop(id: string, body = all.get(id)): void {
    if (all.get(id) === body && all.delete(id)) write();
  }
};
