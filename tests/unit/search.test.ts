import { expect, it } from "vitest";
import { ranges, fold, search } from "../../app/main/db/search";
import { openDatabase } from "../../app/main/db";
import { seed } from "../../app/main/demo/seed";
import { overview } from "../../app/main/db/world";
import { detail, itemRow } from "../../app/main/db/items";

it("全角と半角の濁点・結合文字・英字を同じにし、元の範囲を返す", () => {
  expect(fold("ｱﾌﾟﾘ　ＡＢc")).toBe("あぷり abc");
  expect(ranges("📱ｱﾌﾟﾘ・フ\u309A", ["ぷ"])).toEqual([
    [3, 5],
    [7, 9]
  ]);
  expect(ranges("㍿", ["会社"])).toEqual([[0, 1]]);
});
it("全案件の詳細と一覧が読め、短い語も長い語もANDで絞り込める", () => {
  const db = openDatabase();
  seed(db, 1800000000000, "ja");
  const world = overview(db, 1800000000000);
  expect(world.items).toHaveLength(24);
  for (const item of world.items)
    expect(detail(db, itemRow(db, item.id)!).messages.length).toBeGreaterThan(0);
  expect(search(db, "メモアプリ 同期").items[0]?.item.id).toBe("itm_D01");
  expect(search(db, "喫茶ミナト").items.length).toBeLessThan(3);
  expect(search(db, "喫茶ミナト").projects[0]?.project_id).toBe("prj_02");
  expect(search(db, "佐 写真").items.map((x) => x.item.id)).toEqual(["itm_D04"]);
  expect(search(db, "ＩＰＨＯＮＥ mac").items[0]?.excerpt?.text).toContain("iPhone");
  expect(search(db, "%_").items).toEqual([]);
  db.close();
});
