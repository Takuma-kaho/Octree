// 優先度と、移す先のプロジェクトを選ぶメニュー（Inbox の旗・案件の画面の優先度・その他メニューで同じものを使う）
import type { Priority } from "@shared/codes";
import type { ItemSummary } from "@shared/model/item";
import type { Settings } from "@shared/model/settings";
import { SOURCES } from "../data/labels";
import { once, store } from "../store";
import { esc } from "./dom";
import { projMark } from "./project-mark";
import { prefs } from "./prefs";
import { undoFailed } from "./failure";
import { toast } from "./toast";

// agent_decides：まだ決まっていない（AIが決める）。棒はぜんぶ薄い
export type PriChoice = Settings["default_priority"];
export const PRI: Record<PriChoice, number> = { urgent: 4, high: 3, medium: 2, low: 1, agent_decides: 0 };
export const PRI_NAME: Record<Priority, string> = {
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low"
};
export const PRI_ORDER: Priority[] = ["urgent", "high", "medium", "low"];

export const priBars = (p: PriChoice): string =>
  `<span class="pri-bars p${PRI[p]}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>`;

// 選ぶ箱（設定）で使う形：[値, 名前, 棒]
type PriItem = [value: PriChoice, name: string, bars: string];
export const priItems: PriItem[] = [
  ["agent_decides", "Agent decides", priBars("agent_decides")],
  ...PRI_ORDER.map((k): PriItem => [k, PRI_NAME[k], priBars(k)])
];

// 同じ相手を2回変えて、ルールができたときの一文
export const learnedLine = (x: ItemSummary, to: Priority): string =>
  x.sender
    ? `From now on, ${x.sender} arrives as ${PRI_NAME[to]}`
    : `From now on, items from ${SOURCES[x.source].name} arrive as ${PRI_NAME[to]}`;

// それを知らせる。取り消すと、ルールも消える。back：戻したあとにすること
export function tellLearned(
  x: ItemSummary,
  to: Priority,
  undo_id: string | undefined,
  back: () => void = () => {}
): void {
  const undo = (): void =>
    void once(`undo:${undo_id}`, () => store.call("undo", { undo_id: undo_id ?? "" })).then((out) => {
      if (!out) return;
      shown.close();
      back();
    }, undoFailed(x.title));
  const shown = toast(learnedLine(x, to), `Priority: ${PRI_NAME[to]}`, {
    wrap: true,
    ...(undo_id !== undefined && {
      button: '<button type="button" data-undo><kbd>Z</kbd>Undo</button>',
      line: true,
      undo
    })
  });
}

// cls：is-right / is-up / is-new など、置き方と出方
export const priMenu = (
  cur: Priority,
  cls = ""
): string => `<div class="ak-menu pri-menu ${cls}" role="menu" aria-label="Priority">
    <h5>Priority</h5>
    ${PRI_ORDER.map((k) => `<button type="button" class="ak-mi" role="menuitemradio" aria-checked="${cur === k}" data-setpri="${k}">${priBars(k)}<span class="tx">${PRI_NAME[k]}</span>${cur === k ? '<span class="chk">✓</span>' : ""}</button>`).join("")}
    ${prefs().learn ? '<div class="hr"></div><div class="pri-note">Change the same sender twice, and that becomes automatic</div>' : ""}
  </div>`;

// hold：いま移せない理由（shell/move.ts）。メニューのいちばん下に出す
export const holdNote = (hold: string): string =>
  hold ? `<div class="hr"></div><div class="pri-note">${hold}</div>` : "";
export const newProjectRow = (hold: string): string =>
  `<div class="hr"></div><button type="button" class="ak-mi" role="menuitem" data-new-project${hold ? " disabled" : ""}><svg class="ak-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg><span class="tx">New project</span></button>${holdNote(hold)}`;
export const projMenu = (
  cur: string | null,
  cls = "",
  hold = ""
): string => `<div class="ak-menu pri-menu ${cls}" role="menu" aria-label="Move to project">
    <h5>Move to project</h5>
    ${store.data.projects
      .filter((p) => !p.archived)
      .map(
        ({ id, ...p }) =>
          `<button type="button" class="ak-mi" role="menuitemradio" aria-checked="${cur === id}" data-setproj="${esc(id)}"${hold && cur !== id ? " disabled" : ""}>${projMark(p)}<span class="tx" translate="no">${esc(p.name)}</span>${cur === id ? '<span class="chk">✓</span>' : ""}</button>`
      )
      .join(
        ""
      )}<button type="button" class="ak-mi" role="menuitemradio" aria-checked="${cur === null}" data-setproj="none"${hold && cur !== null ? " disabled" : ""}>${projMark(undefined)}<span class="tx">No project</span>${cur === null ? '<span class="chk">✓</span>' : ""}</button>${newProjectRow(hold)}
  </div>`;
