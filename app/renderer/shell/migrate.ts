// 前の名前（New App 2）のときに残した値を、Octree の名前に移す（最初の1回だけ）
// ほかのどの部品よりも先に読み込む（設定を読む前に移しておくため）
try {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (!k?.startsWith("newapp2.")) continue;
    const nk = `octree.${k.slice(8)}`;
    if (localStorage.getItem(nk) === null) localStorage.setItem(nk, localStorage.getItem(k) ?? "");
    localStorage.removeItem(k);
  }
} catch {
  // 残せない環境では、何もしない
}
