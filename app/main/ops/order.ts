import { Priority } from "@shared/codes";
import type { ItemSummary } from "@shared/model/item";
import type { Settings } from "@shared/model/settings";

// コード定義書3-3。先頭の案件が早いグループから並べ、同じ順位なら元の順序を保つ。
export function inboxOrder(
  items: ItemSummary[],
  settings: Settings,
  state: ItemSummary["state"],
  projectId: string | null = null
) {
  const isFyi = (x: ItemSummary) => x.reason === "fyi" || x.reason === "maybe";
  const waiting = state === "needs_decision";
  const order = waiting ? settings.sort_to_decide : settings.sort_others;
  const rows = items.filter(
    (x) =>
      x.state === state &&
      (!projectId || x.project_id === projectId) &&
      (!waiting || settings.show_fyi || !isFyi(x))
  );
  rows.sort((a, b) => {
    if (order === "priority") {
      const diff =
        Priority.options.indexOf(a.priority) - Priority.options.indexOf(b.priority) ||
        Number(isFyi(a)) - Number(isFyi(b));
      if (diff) return diff;
    }
    return order === "oldest" ? a.arrived_at - b.arrived_at : b.arrived_at - a.arrived_at;
  });
  const group = settings.group_by;
  if (group === "none" || (group === "project" && projectId)) return rows;
  return [...Map.groupBy(rows, (x) => (group === "project" ? x.project_id : x.source)).values()].flat();
}
