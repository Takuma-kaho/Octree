import { expect, it } from "vitest";
import { toolsFor } from "../../app/main/mcp";
it("上限を超える道具は一覧に出さず、案件を省略できる", () => {
  const view = toolsFor("view");
  expect(view.find((t) => t.name === "get_item")?.inputSchema.required ?? []).not.toContain("item_id");
  expect(view.map((t) => t.name)).not.toContain("ask_decision");
  const suggest = toolsFor("suggest").map((t) => t.name);
  expect(suggest).toContain("ask_decision");
  expect(suggest).not.toContain("start_thread");
});
