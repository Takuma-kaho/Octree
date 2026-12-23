// 画面を移る順番と、押したときにいた場所（画面詳細設計 2-1・2-6）
import { FIELD, front } from "./front";

// 中身を取りに行っているあいだに、ほかの画面を頼まれることがある。あとから頼んだほうだけを出す
let turn = 0;
// 移りはじめるときに呼ぶ。返ったものは、まだ自分がいちばん新しいかを答える
export function newTurn(): () => boolean {
  const mine = ++turn;
  return () => mine === turn;
}

// 書いている欄の印。描き直すと部品は入れ替わるので、部品ではなく印でくらべる
function writingIn(): string | null {
  const at = document.activeElement;
  if (!at?.matches(FIELD)) return null;
  return [...at.attributes].find((x) => x.name.startsWith("data-"))?.name ?? at.id;
}
// いまいる場所を覚える。返ったものは、まだ同じ場所にいるかを答える。
// ほかの画面を頼んだ、何かを重ねた、メニューを開いた、別の欄に書きはじめた、のどれでも「いない」。
// look：その画面だけのもの（開いているパネル、選んでいるものなど）
export function here(look: () => unknown[] = () => []): () => boolean {
  const now = (): unknown[] => [turn, front(), writingIn(), ...look()];
  const from = now();
  return () => now().every((x, i) => x === from[i]);
}
