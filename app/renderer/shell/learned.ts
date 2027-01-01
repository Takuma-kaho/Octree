import type { OctreeEvent } from "@shared/events";
import { once, store } from "../store";
import { undoFailed } from "./failure";
import { covered } from "./front";
import { PRI_NAME } from "./pri-menu";
import { toast, toastShown } from "./toast";
import { whyFor } from "./why";

// 変えたものの中身から、裏がルールを1つ覚えた。数秒あとに届くので、ほかの知らせを消さず、空くまで待って出す。
// 長く空かなければ、もう何のことか分からないので出さない（設定のルールには、New の印で残る）
export function tellRule(
  event: Extract<OctreeEvent, { type: "rule.learned" }>,
  until = Date.now() + 60_000
): void {
  const { rule_id, topic, priority } = event;
  // 待つあいだに、設定で消した・止めた・書き直したなら、もう知らせない
  const rule = store.data.rules.find((r) => r.id === rule_id && r.enabled);
  if (!rule?.text.toLowerCase().includes(topic.toLowerCase()) || Date.now() > until) return;
  if (toastShown() || covered() || whyFor() !== null)
    return void window.setTimeout(() => tellRule(event, until), 400);
  const title = `From now on, ${topic} are ${PRI_NAME[priority]}`;
  const undo = (): void =>
    void once(`rule:${rule_id}`, () => store.call("delete_rule", { rule_id })).then(
      (out) => out && shown.close(),
      undoFailed(title)
    );
  const shown = toast(title, "Rule learned", {
    wrap: true,
    button: '<button type="button" data-undo><kbd>Z</kbd>Undo</button>',
    line: true,
    undo
  });
}
