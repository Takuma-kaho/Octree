// プロジェクトの印：色つきのアイコン（はじめはフォルダ）か、色の四角。サイドバー・一覧の見出し・案件・New thread・設定で同じものを使う
export const PROJ_COLORS = [
  "#E8833A",
  "#4F7BE0",
  "#B7793B",
  "#8A7FD1",
  "#3E9E6B",
  "#E0453A",
  "#D4A72C",
  "#7A8691"
] as const;

export const PROJ_ICONS: Record<string, string> = {
  folder:
    '<path d="M2.5 4.8a1.2 1.2 0 0 1 1.2-1.2h2.6l1.4 1.5h4.6a1.2 1.2 0 0 1 1.2 1.2v5.4a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2Z"/>',
  dot: "",
  code: '<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/>',
  cup: '<path d="M3 5.5h8v3.5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z"/><path d="M11 6.5h1a1.6 1.6 0 0 1 0 3.2h-1M5 2.5v1M7.5 2.5v1"/>',
  megaphone: '<path d="M2.5 6.5v3h2l5 3V3.5l-5 3Z"/><path d="M12 6a2.5 2.5 0 0 1 0 4M5 9.5l.8 3.5"/>',
  book: '<path d="M8 4.2C6.5 3.2 4.5 3 2.5 3.3v9c2-.3 4 0 5.5 1 1.5-1 3.5-1.3 5.5-1v-9c-2-.3-4 0-5.5.9ZM8 4.2v9"/>',
  star: '<path d="M8 2.5l1.7 3.5 3.8.5-2.8 2.6.7 3.8L8 11.1l-3.4 1.8.7-3.8-2.8-2.6 3.8-.5Z"/>',
  bolt: '<path d="M9 1.8 3.5 9h4l-.8 5.2L12.5 7h-4Z"/>',
  heart: '<path d="M8 13s-5-3-5-6.6A2.8 2.8 0 0 1 8 4.6a2.8 2.8 0 0 1 5 1.8C13 10 8 13 8 13Z"/>',
  globe:
    '<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.6 1.6 2.3 3.5 2.3 5.5S9.6 11.9 8 13.5C6.4 11.9 5.7 10 5.7 8S6.4 4.1 8 2.5Z"/>',
  phone: '<rect x="4.5" y="2" width="7" height="12" rx="1.6"/><path d="M7 11.8h2"/>',
  pen: '<path d="M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-2.7.7.7-2.7Z"/>'
};

// 新しいプロジェクトの色とアイコン。どちらも、選ぶところのいちばん左に置く
export const NEW_LOOK = { color: PROJ_COLORS[0], icon: "folder" };

type Marked = { color: string; icon: string };
// style に入れてよい色だけを通す（色は、裏から届いた文字なので）
export const safeColor = (c: string | null | undefined, fallback = "var(--faint)"): string =>
  c && /^#[0-9A-Fa-f]{6}$/.test(c) ? c : fallback;
// cls：場所ごとの四角の大きさ（dot・side-dot など）。アイコンのときは is-ic を足して、同じ場所に色つきの線画を置く
export function projMark(p: Marked | undefined, cls = "dot"): string {
  const key = p?.icon ?? "folder";
  const icon = Object.hasOwn(PROJ_ICONS, key) ? PROJ_ICONS[key] : "";
  const style = `style="--c:${p ? safeColor(p.color) : "var(--muted)"}" aria-hidden="true"`;
  return icon
    ? `<span class="${cls} is-ic" ${style}><svg viewBox="0 0 16 16">${icon}</svg></span>`
    : `<span class="${cls}" ${style}></span>`;
}
