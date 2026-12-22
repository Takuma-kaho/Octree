// 画面を移る順番。中身を取りに行っているあいだに、ほかの画面を頼まれることがある。
// あとから頼んだほうだけを出す（画面詳細設計 2-1）
let turn = 0;
// 移りはじめるときに呼ぶ。返ったものは、まだ自分がいちばん新しいかを答える
export function newTurn(): () => boolean {
  const mine = ++turn;
  return () => mine === turn;
}
