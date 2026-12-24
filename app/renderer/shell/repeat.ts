// 続けてやる頻度（New thread の Automate と、設定の Automations で同じものを使う）
// 値は操作の定義のとおり（@shared/model/world の Repeat）。毎週は days、毎月は date、数時間おきは every を使う
import type { RepeatKind, Weekday } from "@shared/codes";
import type { Repeat } from "@shared/model/world";
import { must } from "./dom";

export type { Repeat };
// 選んでいる途中のもの。どの頻度に切り替えてもよいように、全部そろえておく
export interface RepeatDraft extends Repeat {
  date: NonNullable<Repeat["date"]>;
  every: NonNullable<Repeat["every"]>;
  time: string;
}

// [値, 名前, 説明]
export const REPEAT: [value: RepeatKind, name: string, desc: string][] = [
  ["daily", "Every day", "At the same time each day"],
  ["weekdays", "Weekdays", "Monday to Friday"],
  ["weekly", "Every week", "On the days you pick"],
  ["monthly", "Every month", "On the same date each month"],
  ["hourly", "Every few hours", "Through the day"],
  ["similar", "When mail or a notification arrives", "From your connections"]
];
export const DAYS: [value: Weekday, short: string, long: string][] = [
  ["mon", "Mon", "Mondays"],
  ["tue", "Tue", "Tuesdays"],
  ["wed", "Wed", "Wednesdays"],
  ["thu", "Thu", "Thursdays"],
  ["fri", "Fri", "Fridays"],
  ["sat", "Sat", "Saturdays"],
  ["sun", "Sun", "Sundays"]
];
// 0:00〜23:30 を30分刻みで
export const TIMES = Array.from({ length: 48 }, (_, i) => `${Math.floor(i / 2)}:${i % 2 ? "30" : "00"}`);
export const DATES: RepeatDraft["date"][] = [...Array.from({ length: 28 }, (_, i) => i + 1), "last"];
export const EVERY: RepeatDraft["every"][] = [1, 2, 3, 6, 12];
export const freshRepeat = (from?: Repeat | null): RepeatDraft => ({
  kind: from?.kind ?? "daily",
  days: from?.days.length ? from.days : ["mon"],
  date: from?.date ?? 1,
  every: from?.every ?? 2,
  time: from?.time ?? "9:00"
});
// 送るときは、その頻度で使うものだけにする
export const trimRepeat = ({ kind, days, date, every, time }: RepeatDraft): Repeat => ({
  kind,
  days: kind === "weekly" ? days : [],
  date: kind === "monthly" ? date : null,
  every: kind === "hourly" ? every : null,
  time: kind === "hourly" || kind === "similar" ? null : time
});

export const daysOf = (r: Repeat): Weekday[] => (r.days.length ? r.days : ["mon"]);
const dayOf = (k: Weekday | undefined) =>
  must(
    DAYS.find((x) => x[0] === k),
    "weekday"
  );
export const dateName = (d: RepeatDraft["date"]): string =>
  d === "last" ? "Last day of the month" : `Every month on day ${d}`;
export const dateShort = (d: RepeatDraft["date"]): string => (d === "last" ? "Last day" : `Day ${d}`);
export const everyName = (n: number): string => (n === 1 ? "Every hour" : `Every ${n} hours`);
// 曜日の並び（月 · 水 · 金）。7日すべてなら毎日、月〜金なら平日
function dayList(r: Repeat, long: boolean): string {
  const d = daysOf(r);
  if (d.length === 7) return "Every day";
  if (d.length === 5 && !d.includes("sat") && !d.includes("sun")) return "Weekdays";
  if (d.length === 1) return dayOf(d[0])[long ? 2 : 1];
  return DAYS.filter((x) => d.includes(x[0]))
    .map((x) => x[1])
    .join(" · ");
}

// 長い言い方（設定の一覧）：Every day at 8:00 / Mondays at 8:00 / Mon · Wed · Fri at 8:00
export function repeatLabel(r: Repeat): string {
  if (r.kind === "similar") return "When mail or a notification arrives";
  if (r.kind === "hourly") return everyName(r.every ?? 2);
  if (r.kind === "monthly") return `${dateName(r.date ?? 1)} at ${r.time}`;
  if (r.kind === "weekly") return `${dayList(r, true)} at ${r.time}`;
  return `${r.kind === "daily" ? "Every day" : "Weekdays"} at ${r.time}`;
}
// 短い言い方（箱の下の印・スレッドのタグ・小窓の下）：Every day · 8:00
export function repeatShort(r: Repeat): string {
  if (r.kind === "similar") return repeatLabel(r);
  if (r.kind === "hourly") return everyName(r.every ?? 2);
  if (r.kind === "monthly") return `${dateShort(r.date ?? 1)} · ${r.time}`;
  if (r.kind === "weekly") return `${dayList(r, false)} · ${r.time}`;
  return `${r.kind === "daily" ? "Every day" : "Weekdays"} · ${r.time}`;
}
// 次に動くとき。日時は裏が決めたもの（next_run_at）を、短い言い方に直す
export function nextLabel(r: Repeat, next: number | null): string {
  if (next === null || r.kind === "similar") return "";
  const d = new Date(next),
    now = new Date();
  if (r.kind === "hourly") return `Next at ${d.getHours()}:00`;
  if (r.kind === "monthly") return `Next ${dateShort(r.date ?? 1)} ${r.time}`;
  if (d.toDateString() === now.toDateString()) return `Next today ${r.time}`;
  if (r.kind === "weekly") return `Next ${must(DAYS[(d.getDay() + 6) % 7], "weekday")[1]} ${r.time}`;
  return `Next ${r.kind === "daily" ? "tomorrow" : "weekday"} ${r.time}`;
}
// 曜日を押したとき。最後の1つは外さない
export function toggleDay(r: RepeatDraft, k: Weekday): void {
  const d = daysOf(r);
  if (d.includes(k)) {
    if (d.length > 1) r.days = d.filter((x) => x !== k);
  } else r.days = DAYS.map((x) => x[0]).filter((x) => d.includes(x) || x === k);
}

// 時刻の一覧で、数字を打つとそこへ飛ぶ（9 → 9:00、930 → 9:30、1730 → 17:30）
let buf = "",
  bufAt = 0;
export function timeFromKeys(key: string): string | null {
  if (!/^\d$/.test(key)) return null;
  const now = Date.now();
  buf = now - bufAt > 900 ? key : (buf + key).slice(-4);
  bufAt = now;
  let h: number,
    m = 0;
  if (buf.length <= 2) {
    h = Number(buf);
    if (h > 23) {
      h = Number(buf[0]);
      m = Number(buf[1]) >= 3 ? 30 : 0;
    }
  } else {
    h = Number(buf.slice(0, buf.length - 2));
    m = Number(buf.slice(-2));
  }
  if (h > 23) return null;
  return `${h}:${m >= 30 ? "30" : "00"}`;
}
// 開いた時刻の一覧を、選んでいる時刻が真ん中に来るまで送る
export function centerCurrent(menu: HTMLElement | null): void {
  if (!menu) return;
  const cur = menu.querySelector<HTMLElement>(".is-cur");
  if (cur) menu.scrollTop = cur.offsetTop - menu.clientHeight / 2 + cur.offsetHeight / 2;
}
