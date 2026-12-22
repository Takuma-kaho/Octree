// 画面の部品とできごとを扱う、みんなで使う小さな道具

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
// 画面に出す文字は、innerHTML に入れる前に必ずこれを通す（コーディング規約 4-1）
export const esc = (s: string | number): string => String(s).replace(/[&<>"]/g, (c) => ENTITIES[c] ?? c);

// できごとが起きた部品。document や窓が相手なら null
export const targetOf = (e: Event): Element | null => (e.target instanceof Element ? e.target : null);
// 起きた部品から外へたどって、はじめに当たるもの
export const near = (e: Event, selector: string): HTMLElement | null =>
  targetOf(e)?.closest<HTMLElement>(selector) ?? null;
// 起きた部品そのものが当たるか
export const hits = (e: Event, selector: string): boolean => targetOf(e)?.matches(selector) ?? false;
// 起きた部品が入力欄で、当たるときだけ返す
export const inputAt = (e: Event, selector: string): HTMLInputElement | null => {
  const t = targetOf(e);
  return t instanceof HTMLInputElement && t.matches(selector) ? t : null;
};
export const fieldAt = (e: Event, selector: string): HTMLInputElement | HTMLTextAreaElement | null => {
  const t = targetOf(e);
  return (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) && t.matches(selector)
    ? t
    : null;
};
// 画面の上に何かを重ねているか（検索、設定、プロジェクトの小窓、キーの一覧、はじめての画面）。
// 重ねているあいだは、後ろの画面にキーを渡さない（画面詳細設計 2-3）
const OVER = ["#search", "#settings", "#keys", "#welcome", "#tour"];
export const covered = (): boolean =>
  !!document.querySelector([...OVER.map((id) => `${id}:not([hidden])`), ".pe-layer > *"].join());
// 入力をやめる
export const blurActive = (): void => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
};
// 写せなくても、画面の操作は続ける
export const copyText = (text: string): void => {
  navigator.clipboard?.writeText(text).catch(() => {});
};

// 必ずあるはずのもの。なければ組み立てのまちがいなので、そこで止める
export function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`${what} is missing`);
  return v;
}
// root の中に必ずある部品
export const need = <E extends HTMLElement = HTMLElement>(root: ParentNode, selector: string): E =>
  must(root.querySelector<E>(selector), selector);

// 部品に書いておいた文字（data-*）を、決まった値に戻す。ちがう文字なら undefined
export const oneOf = <T extends string>(list: readonly T[], v: string | undefined): T | undefined =>
  list.find((x) => x === v);
// 表のキーの並び（Object.keys は、ただの文字の並びになるため）
export const keysOf = <K extends string>(table: Partial<Record<K, unknown>>): K[] =>
  Object.keys(table) as K[];

// 文を少しずつ出すときの1つ分。日本語は2文字ずつ、英数字は単語ごと
export const STREAM_UNIT = /[A-Za-z0-9_.,%¥$+\-−/]+|[぀-ヿ㐀-鿿＀-￯]{1,2}|\s+|[\s\S]/gu;
