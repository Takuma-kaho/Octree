import { expect, it } from "vitest";
import type { Repeat } from "@shared/model/world";
import { nextRun } from "../../app/main/ops/schedule";
const r: Repeat = { kind: "daily", days: [], time: "9:00", date: null, every: null };
it("月末・閏日・曜日・時刻ちょうど・時間おき", () => {
  const now = new Date(2024, 0, 31, 9).getTime();
  expect(nextRun({ ...r, kind: "monthly", date: "last" }, now)).toBe(new Date(2024, 1, 29, 9).getTime());
  expect(nextRun({ ...r, kind: "weekly", days: ["mon", "fri"] }, now)).toBe(
    new Date(2024, 1, 2, 9).getTime()
  );
  expect(nextRun({ ...r, kind: "weekdays" }, new Date(2024, 1, 2, 10).getTime())).toBe(
    new Date(2024, 1, 5, 9).getTime()
  );
  expect(nextRun({ ...r, kind: "hourly", time: null, every: 3 }, now + 30000)).toBe(now + 3 * 3600000);
  expect(nextRun({ ...r, kind: "similar", time: null }, now)).toBeNull();
  expect(() => nextRun({ ...r, kind: "hourly" }, now)).toThrow();
});
it("夏時間の前後も現地時刻を維持し、同じ朝に二度動かさない", () => {
  const old = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    const spring = new Date(2026, 2, 7, 9).getTime();
    expect(nextRun(r, spring)).toBe(new Date(2026, 2, 8, 9).getTime());
    const fall = new Date(2026, 10, 1, 1, 30).getTime();
    expect(nextRun({ ...r, time: "1:30" }, fall)).toBe(new Date(2026, 10, 2, 1, 30).getTime());
  } finally {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  }
});
