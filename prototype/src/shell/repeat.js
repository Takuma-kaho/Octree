// 続けてやる頻度（New thread の Automate と、設定の Automations で同じものを使う）
// r = { freq: "day" | "weekdays" | "week" | "like", day: "mon"…"sun", time: "8:00" }
// [値, 名前, 説明, 短い名前（切り替えボタン）]
export const REPEAT = [
  ["day", "Every day", "At the same time each day", "Daily"],
  ["weekdays", "Weekdays", "Monday to Friday", "Weekdays"],
  ["week", "Every week", "Once a week", "Weekly"],
  ["like", "When something like it comes in", "From your connections", "When it comes in"]
];
export const DAYS = [["mon", "Mon", "Mondays"], ["tue", "Tue", "Tuesdays"], ["wed", "Wed", "Wednesdays"], ["thu", "Thu", "Thursdays"], ["fri", "Fri", "Fridays"], ["sat", "Sat", "Saturdays"], ["sun", "Sun", "Sundays"]];
export const TIMES = ["7:00", "8:00", "9:00", "12:00", "18:00"];
export const freshRepeat = () => ({ freq: "day", day: "mon", time: "9:00" });

const day = (r, i) => (DAYS.find((d) => d[0] === r.day) || DAYS[0])[i];

// 長い言い方（設定の一覧）：Every day at 8:00 / Saturdays at 8:00
export function repeatLabel(r) {
  if (r.freq === "like") return "When something like it comes in";
  if (r.freq === "week") return `${day(r, 2)} at ${r.time}`;
  return `${r.freq === "day" ? "Every day" : "Weekdays"} at ${r.time}`;
}
// 短い言い方（箱の下の印・スレッドのタグ）：Every day · 8:00
export function repeatShort(r) {
  if (r.freq === "like") return "When it comes in";
  if (r.freq === "week") return `${day(r, 1)} · ${r.time}`;
  return `${r.freq === "day" ? "Every day" : "Weekdays"} · ${r.time}`;
}
// 次に動くとき（デモ）
export function nextRun(r) {
  if (r.freq === "like") return "";
  if (r.freq === "week") return `Next ${day(r, 1)} ${r.time}`;
  return `Next ${r.freq === "day" ? "tomorrow" : "weekday"} ${r.time}`;
}
