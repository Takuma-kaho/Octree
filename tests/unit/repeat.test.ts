import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nextRun } from "../../app/main/ops/schedule";
import { freshRepeat, nextLabel, trimRepeat, type RepeatDraft } from "../../app/renderer/shell/repeat";

// 2026-12-22 は火曜
beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 11, 22, 8, 0) }));
afterEach(() => void vi.useRealTimers());

const label = (r: Partial<RepeatDraft>): string => {
  const repeat = trimRepeat({ ...freshRepeat(), ...r });
  return nextLabel(repeat, nextRun(repeat, Date.now()));
};

it("次に動くときは、裏が決めた日時を短く言う", () => {
  expect(label({ kind: "daily", time: "9:00" })).toBe("Next today 9:00");
  expect(label({ kind: "daily", time: "7:30" })).toBe("Next tomorrow 7:30");
  expect(label({ kind: "weekly", days: ["mon", "fri"], time: "17:00" })).toBe("Next Fri 17:00");
  expect(label({ kind: "hourly", every: 2 })).toBe("Next at 10:00");
  expect(label({ kind: "monthly", date: "last", time: "9:00" })).toBe("Next Last day 9:00");
  expect(label({ kind: "similar" })).toBe("");
});

it("使わない欄は、裏に渡さない", () => {
  expect(trimRepeat({ ...freshRepeat(), kind: "hourly", every: 6 })).toEqual({
    kind: "hourly",
    days: [],
    date: null,
    every: 6,
    time: null
  });
});
