import { expect, it, vi } from "vitest";
import type { EventInfo } from "../../app/shared/model/item";
import { calendarHtml } from "../../app/renderer/screens/calendar";

const at = (hour: number, minute = 0) => new Date(2026, 6, 9, hour, minute).getTime();
const event: EventInfo = {
  start: at(23, 45),
  end: at(24, 15),
  place: null,
  guests: 1,
  all_day: false,
  repeats: false,
  cancelled: false,
  before: null,
  day: []
};

it("日をまたぐ招待の表示は、窓を開いたまま翌日になっても変わらない", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(at(23, 50));
    const before = calendarHtml(event, "Review", "");
    expect(before).toContain("Jul 9");
    expect(before).toContain("Jul 10");
    vi.setSystemTime(at(24, 5));
    expect(calendarHtml(event, "Review", "")).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});

it("同時刻の3件は横に分け、重なりが終われば全幅に戻す", () => {
  const html = calendarHtml(
    {
      ...event,
      start: at(14),
      end: at(15),
      day: [
        { start: at(14), end: at(14, 15), title: "A", overlaps: true },
        { start: at(14), end: at(15), title: "B", overlaps: true },
        { start: at(16), end: at(16, 15), title: "C", overlaps: false }
      ]
    },
    "Review",
    ""
  );
  expect(html.match(/width:calc\(33\./g)).toHaveLength(3);
  expect(html).toMatch(/width:calc\(100% - 8px\)" data-full>C</);
});
