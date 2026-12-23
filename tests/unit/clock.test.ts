import { afterEach, expect, it, vi } from "vitest";
import { startClock } from "../../app/main/clock";

afterEach(() => void vi.useRealTimers());

it("はじめの時刻を決めると、そこから同じ速さで進む", () => {
  vi.useFakeTimers({ now: 5000 });
  const clock = startClock("1000", false);
  vi.advanceTimersByTime(700);
  expect(clock()).toBe(1000);
  vi.advanceTimersByTime(30);
  expect(clock()).toBe(1030);
});

it("配ったアプリと、読めない値では、本物の時刻のまま", () => {
  expect(startClock("1000", true)).toBe(Date.now);
  expect(startClock(undefined, false)).toBe(Date.now);
  expect(startClock("きのう", false)).toBe(Date.now);
});
