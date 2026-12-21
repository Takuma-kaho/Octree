// 続けてやる頻度（New thread の Automate と、設定の Automations で同じものを使う）
// r = { freq, days, date, every, time }
// - freq：day（毎日）| weekdays（平日）| week（選んだ曜日）| month（毎月）| hours（数時間おき）| like（似たものが来たとき）
// - days：week のときの曜日（いくつでも）。date：month のときの日にち（1〜28 か last）。every：hours のときの間隔（時間）
// - time：0:00〜23:30 の30分刻み（hours と like では使わない）
// [値, 名前, 説明]
export const REPEAT = [
  ["day", "Every day", "At the same time each day"],
  ["weekdays", "Weekdays", "Monday to Friday"],
  ["week", "Every week", "On the days you pick"],
  ["month", "Every month", "On the same date each month"],
  ["hours", "Every few hours", "Through the day"],
  ["like", "When something like it comes in", "From your connections"]
];
export const DAYS = [["mon", "Mon", "Mondays"], ["tue", "Tue", "Tuesdays"], ["wed", "Wed", "Wednesdays"], ["thu", "Thu", "Thursdays"], ["fri", "Fri", "Fridays"], ["sat", "Sat", "Saturdays"], ["sun", "Sun", "Sundays"]];
// 0:00〜23:30 を30分刻みで
export const TIMES = Array.from({ length: 48 }, (_, i) => `${Math.floor(i / 2)}:${i % 2 ? "30" : "00"}`);
export const DATES = [...Array.from({ length: 28 }, (_, i) => String(i + 1)), "last"];
export const EVERY = ["1", "2", "3", "6", "12"];
export const freshRepeat = () => ({ freq: "day", days: ["mon"], date: "1", every: "2", time: "9:00" });

const daysOf = (r) => (r.days?.length ? r.days : [r.day || "mon"]);
export const dateName = (d) => (d === "last" ? "Last day of the month" : `Every month on day ${d}`);
export const dateShort = (d) => (d === "last" ? "Last day" : `Day ${d}`);
export const everyName = (n) => (n === "1" ? "Every hour" : `Every ${n} hours`);
// 曜日の並び（月 · 水 · 金）。7日すべてなら毎日、月〜金なら平日
function dayList(r, long) {
  const d = daysOf(r);
  if (d.length === 7) return "Every day";
  if (d.length === 5 && !d.includes("sat") && !d.includes("sun")) return "Weekdays";
  if (d.length === 1) return DAYS.find((x) => x[0] === d[0])[long ? 2 : 1];
  return DAYS.filter((x) => d.includes(x[0])).map((x) => x[1]).join(" · ");
}

// 長い言い方（設定の一覧）：Every day at 8:00 / Mondays at 8:00 / Mon · Wed · Fri at 8:00
export function repeatLabel(r) {
  if (r.freq === "like") return "When something like it comes in";
  if (r.freq === "hours") return everyName(r.every || "2");
  if (r.freq === "month") return `${dateName(r.date || "1")} at ${r.time}`;
  if (r.freq === "week") return `${dayList(r, true)} at ${r.time}`;
  return `${r.freq === "day" ? "Every day" : "Weekdays"} at ${r.time}`;
}
// 短い言い方（箱の下の印・スレッドのタグ・小窓の下）：Every day · 8:00
export function repeatShort(r) {
  if (r.freq === "like") return "When it comes in";
  if (r.freq === "hours") return everyName(r.every || "2");
  if (r.freq === "month") return `${dateShort(r.date || "1")} · ${r.time}`;
  if (r.freq === "week") return `${dayList(r, false)} · ${r.time}`;
  return `${r.freq === "day" ? "Every day" : "Weekdays"} · ${r.time}`;
}
// 次に動くとき（デモ）
export function nextRun(r) {
  if (r.freq === "like") return "";
  if (r.freq === "hours") return `Next at ${new Date(Date.now() + (Number(r.every) || 2) * 36e5).getHours()}:00`;
  if (r.freq === "month") return `Next ${dateShort(r.date || "1")} ${r.time}`;
  if (r.freq === "week") return `Next ${DAYS.find((x) => x[0] === daysOf(r)[0])[1]} ${r.time}`;
  return `Next ${r.freq === "day" ? "tomorrow" : "weekday"} ${r.time}`;
}
// 曜日を押したとき。最後の1つは外さない
export function toggleDay(r, k) {
  const d = daysOf(r);
  if (d.includes(k)) { if (d.length > 1) r.days = d.filter((x) => x !== k); }
  else r.days = DAYS.map((x) => x[0]).filter((x) => d.includes(x) || x === k);
}

// 時刻の一覧で、数字を打つとそこへ飛ぶ（9 → 9:00、930 → 9:30、1730 → 17:30）
let buf = "", bufAt = 0;
export function timeFromKeys(key) {
  if (!/^\d$/.test(key)) return null;
  const now = Date.now();
  buf = now - bufAt > 900 ? key : (buf + key).slice(-4);
  bufAt = now;
  let h, m = 0;
  if (buf.length <= 2) { h = Number(buf); if (h > 23) { h = Number(buf[0]); m = Number(buf[1]) >= 3 ? 30 : 0; } }
  else { h = Number(buf.slice(0, buf.length - 2)); m = Number(buf.slice(-2)); }
  if (h > 23) return null;
  return `${h}:${m >= 30 ? "30" : "00"}`;
}
// 開いた時刻の一覧を、選んでいる時刻が真ん中に来るまで送る
export function centerCurrent(menu) {
  const cur = menu?.querySelector(".is-cur");
  if (cur) menu.scrollTop = cur.offsetTop - menu.clientHeight / 2 + cur.offsetHeight / 2;
}
