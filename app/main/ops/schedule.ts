import type { Repeat } from "@shared/model/world";
import { fail } from "./context";
const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export function nextRun(r: Repeat, now: number): number | null {
  if (r.kind === "similar") return null;
  if (r.kind === "hourly") {
    if (!r.every) fail("invalid_request", "Choose an interval.");
    const t = new Date(now + r.every * 3600000);
    return t.getTime() - t.getMinutes() * 60000 - t.getSeconds() * 1000 - t.getMilliseconds();
  }
  if (!r.time || (r.kind === "weekly" && !r.days.length) || (r.kind === "monthly" && !r.date))
    fail("invalid_request", "Choose the days and time.");
  const [hour, minute] = r.time.split(":").map(Number);
  const today = new Date(now);
  // 24時間ずつ足すと夏時間の切り替わりで時刻がずれる。存在しない時刻は切り替え後、重複時刻は最初の1回にする。
  for (let i = 0; i <= 32; i++) {
    const t = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, hour, minute);
    if (t.getTime() <= now) continue;
    if (r.kind === "weekdays" && [0, 6].includes(t.getDay())) continue;
    if (r.kind === "weekly" && !r.days.includes(weekdays[t.getDay()]!)) continue;
    if (r.kind === "monthly") {
      const day = r.date === "last" ? new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate() : r.date;
      if (t.getDate() !== day) continue;
    }
    return t.getTime();
  }
  fail("invalid_request", "Check the repeat schedule.");
}
