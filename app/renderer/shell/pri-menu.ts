// 優先度と、移す先のプロジェクトを選ぶメニュー（Inbox の旗・案件の画面の優先度・その他メニューで同じものを使う）
import { PROJECTS, type PriKey } from "../data/demo";
import { projMark } from "./project-mark";
import { prefs } from "./prefs";

// agent：まだ決まっていない（AIが決める）。棒はぜんぶ薄い
export type PriChoice = PriKey | "agent";
export const PRI: Record<PriChoice, number> = { urgent: 4, high: 3, mid: 2, low: 1, agent: 0 };
export const PRI_NAME: Record<PriKey, string> = { urgent: "Urgent", high: "High", mid: "Medium", low: "Low" };
export const PRI_ORDER: PriKey[] = ["urgent", "high", "mid", "low"];

export const priBars = (p: PriChoice): string =>
  `<span class="pri-bars p${PRI[p]}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>`;

// 選ぶ箱（設定）で使う形：[値, 名前, 棒]
type PriItem = [value: PriChoice, name: string, bars: string];
export const priItems: PriItem[] = [
  ["agent", "Agent decides", priBars("agent")],
  ...PRI_ORDER.map((k): PriItem => [k, PRI_NAME[k], priBars(k)])
];

// cls：is-right / is-up / is-new など、置き方と出方
export const priMenu = (
  cur: PriKey,
  cls = ""
): string => `<div class="ak-menu pri-menu ${cls}" role="menu" aria-label="Priority">
    <h5>Priority</h5>
    ${PRI_ORDER.map((k) => `<button type="button" class="ak-mi" role="menuitemradio" aria-checked="${cur === k}" data-setpri="${k}">${priBars(k)}<span class="tx">${PRI_NAME[k]}</span>${cur === k ? '<span class="chk">✓</span>' : ""}</button>`).join("")}
    ${prefs.learn ? '<div class="hr"></div><div class="pri-note">Learns from what you change</div>' : ""}
  </div>`;

export const projMenu = (
  cur: string,
  cls = ""
): string => `<div class="ak-menu pri-menu ${cls}" role="menu" aria-label="Move to project">
    <h5>Move to project</h5>
    ${Object.entries(PROJECTS)
      .filter(([, p]) => !p.archived)
      .map(
        ([id, p]) =>
          `<button type="button" class="ak-mi" role="menuitemradio" aria-checked="${cur === id}" data-setproj="${id}">${projMark(p)}<span class="tx">${p.name}</span>${cur === id ? '<span class="chk">✓</span>' : ""}</button>`
      )
      .join("")}
  </div>`;
