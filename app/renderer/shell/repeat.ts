// 続けてやる頻度（New thread の Automate と、設定の Automations で同じものを使う）
// r = { freq, days, date, every, time }
// - freq：day（毎日）| weekdays（平日）| week（選んだ曜日）| month（毎月）| hours（数時間おき）| like（似たものが来たとき）
// - days：week のときの曜日（いくつでも）。date：month のときの日にち（1〜28 か last）。every：hours のときの間隔（時間）
// - time：0:00〜23:30 の30分刻み（hours と like では使わない）
import type { Weekday } from "@shared/codes";
import { must } from "./dom";

export type Freq = "day" | "weekdays" | "week" | "month" | "hours" | "like";
export interface Repeat {
  freq: Freq;
  days?: Weekday[];
  date?: string;
  every?: string;
  time?: string;
}
// 選んでいる途中のもの。どの頻度に切り替えてもよいように、全部そろえておく
export type RepeatDraft = Required<Repeat>;

// [値, 名前, 説明]
export const REPEAT: [value: Freq, name: string, desc: string][] = [
  ["day", "Every day", "At the same time each day"],
  ["weekdays", "Weekdays", "Monday to Friday"],
  ["week", "Every week", "On the days you pick"],
  ["month", "Every month", "On the same date each month"],
  ["hours", "Every few hours", "Through the day"],
  ["like", "When something like it comes in", "From your connections"]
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
export const DATES = [...Array.from({ length: 28 }, (_, i) => String(i + 1)), "last"];
export const EVERY = ["1", "2", "3", "6", "12"];
export const freshRepeat = (): RepeatDraft => ({
  freq: "day",
  days: ["mon"],
  date: "1",
  every: "2",
  time: "9:00"
});

export const daysOf = (r: Repeat): Weekday[] => (r.days?.length ? r.days : ["mon"]);
const dayOf = (k: Weekday | undefined) =>
  must(
    DAYS.find((x) => x[0] === k),
    "weekday"
  );
export const dateName = (d: string): string =>
  d === "last" ? "Last day of the month" : `Every month on day ${d}`;
export const dateShort = (d: string): string => (d === "last" ? "Last day" : `Day ${d}`);
export const everyName = (n: string): string => (n === "1" ? "Every hour" : `Every ${n} hours`);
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
  if (r.freq === "like") return "When something like it comes in";
  if (r.freq === "hours") return everyName(r.every || "2");
  if (r.freq === "month") return `${dateName(r.date || "1")} at ${r.time}`;
  if (r.freq === "week") return `${dayList(r, true)} at ${r.time}`;
  return `${r.freq === "day" ? "Every day" : "Weekdays"} at ${r.time}`;
}
// 短い言い方（箱の下の印・スレッドのタグ・小窓の下）：Every day · 8:00
export function repeatShort(r: Repeat): string {
  if (r.freq === "like") return "When it comes in";
  if (r.freq === "hours") return everyName(r.every || "2");
  if (r.freq === "month") return `${dateShort(r.date || "1")} · ${r.time}`;
  if (r.freq === "week") return `${dayList(r, false)} · ${r.time}`;
  return `${r.freq === "day" ? "Every day" : "Weekdays"} · ${r.time}`;
}
// 次に動くとき（デモ）
export function nextRun(r: Repeat): string {
  if (r.freq === "like") return "";
  if (r.freq === "hours")
    return `Next at ${new Date(Date.now() + (Number(r.every) || 2) * 36e5).getHours()}:00`;
  if (r.freq === "month") return `Next ${dateShort(r.date || "1")} ${r.time}`;
  if (r.freq === "week") return `Next ${dayOf(daysOf(r)[0])[1]} ${r.time}`;
  return `Next ${r.freq === "day" ? "tomorrow" : "weekday"} ${r.time}`;
}
// 曜日を押したとき。最後の1つは外さない
export function toggleDay(r: Repeat, k: Weekday): void {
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
