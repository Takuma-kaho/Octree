import { expect, it } from "vitest";
import { inboxOrder } from "../../app/main/ops/order";
import { fixture } from "../integration/fixture";

it("優先度、FYI、新しい順、古い順、最初に現れたまとまり順", () => {
  const { call } = fixture();
  const { items, settings } = call("get_overview", {});
  const order = () => inboxOrder(items, settings, "needs_decision").map((i) => i.id);
  expect(order().slice(0, 4)).toEqual(["itm_D03", "itm_D09", "itm_D01", "itm_D04"]);
  expect(order().slice(-4)).toEqual(["itm_D08", "itm_W01", "itm_W02", "itm_W03"]);
  settings.show_fyi = false;
  expect(order()).toHaveLength(12);
  settings.sort_to_decide = "oldest";
  expect(order()[0]).toBe("itm_D08");
  settings.sort_to_decide = "newest";
  settings.group_by = "project";
  expect(order().slice(0, 3)).toEqual(["itm_D03", "itm_D01", "itm_D09"]);
  settings.group_by = "source";
  expect(order().slice(0, 4)).toEqual(["itm_D03", "itm_D01", "itm_D09", "itm_D11"]);
  expect(inboxOrder(items, settings, "in_progress")[0]?.id).toBe("itm_P03");
});
