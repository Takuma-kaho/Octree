// 案件への操作の丸いボタン。案件の下の帯、まとめの帯、カード、一覧の行で、同じ操作には同じ印を使う
export const ACT = {
  reply:
    '<svg viewBox="0 0 16 16"><path d="M13.5 7.8c0 2.8-2.5 5-5.5 5-.9 0-1.8-.2-2.5-.5l-3 1.2 1-2.6c-.6-.9-1-2-1-3.1 0-2.8 2.5-5 5.5-5s5.5 2.2 5.5 5Z"/></svg>',
  done: '<svg viewBox="0 0 16 16"><path d="M1.8 8.6 4.5 11.2 9.6 5"/><path d="M7.6 10.6l.6.6 5.1-6.2"/></svg>',
  hide: '<svg viewBox="0 0 16 16"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z"/><circle cx="8" cy="8" r="1.8"/><path d="M3 13 13 3"/></svg>'
};
const NAME = {
  reply: ["Reply", "Reply", "R"],
  done: ["Mark done", "Done", "E"],
  hide: ["Hide", "Hide", "X"]
} as const;
// attr：押されたときに見分ける印。keys：キーが効くところだけ、吹き出しにキーも出す
export function actBtn(act: keyof typeof ACT, attr: string, keys = false): string {
  const [name, tip, key] = NAME[act];
  return `<button type="button" class="itm-ib" ${attr} aria-label="${name}" data-tip="${tip}${keys ? `|${key}` : ""}">${ACT[act]}</button>`;
}
