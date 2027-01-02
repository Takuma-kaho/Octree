// 成果物の中身の絵（案件の本文と、右のパネルで共通）
// - 案の画面：小さな本物の画面。幅に合わせて文字ごと縮む（cqw）
// - 写真：デモ用の絵（SVG）。本番では届いた写真をそのまま出す
// - X の画像：AI が作った画像の案。押して選ぶ、もう1枚作る
// - コードの変更：本物の差分。行の番号と、色分け
// - グラフ：1本の棒グラフ。目盛り、いつもの線、乗せると数字。表に切り替えられる
// - 計画：日数の線表
import type { ArtifactContent } from "@shared/model/artifact";
import type { DiffComment } from "@shared/model/item";
import { ic as icon, IC as ICON } from "../shell/agent-ui";
import { esc } from "../shell/dom";
import { fileAttr, type FileAt } from "../shell/file-links";
import { lineKey, numbered } from "./diff-lines";

// ---------- 案の画面（設定画面の3つの案） ----------
const tg = (on: boolean): string => `<span class="mk-tg${on ? " on" : ""}"></span>`;
const ic = (c: string): string => `<span class="mk-ic" style="--c:${c}"></span>`;
export const MOCKS = ["list", "cards", "tabs"] as const;
export function mockShot(kind: (typeof MOCKS)[number]): string {
  const bar = `<div class="mk-bar"><span class="dots"><i></i><i></i><i></i></span><b>設定</b></div>`;
  if (kind === "cards") {
    const cards = [
      ["#4F7BE0", "通知", "オン・音あり"],
      ["#3E9E6B", "同期", "iCloud"],
      ["#8A7FD1", "見た目", "ダーク"],
      ["#E8833A", "バックアップ", "毎日 3:00"]
    ] as const;
    return `<div class="mk">${bar}<div class="mk-cards">${cards.map(([c, t, d]) => `<div class="mk-card">${ic(c)}<b>${t}</b><small>${d}</small></div>`).join("")}</div></div>`;
  }
  if (kind === "tabs") {
    return `<div class="mk">${bar}<div class="mk-tabs"><span class="on">一般</span><span>同期</span><span>見た目</span></div><div class="mk-list is-flat">${[
      ["通知", tg(true)],
      ["音", tg(true)],
      ["フォント", "<small>標準 ›</small>"],
      ["起動時に開く", "<small>最後のメモ ›</small>"]
    ]
      .map(([t, c]) => `<div class="mk-row"><span>${t}</span>${c}</div>`)
      .join("")}</div></div>`;
  }
  const rows = [
    ["#4F7BE0", "通知", tg(true)],
    ["#3E9E6B", "同期", "<small>iCloud ›</small>"],
    ["#8A7FD1", "ダークモード", tg(false)],
    ["#E8833A", "バックアップ", "<small>毎日 ›</small>"],
    ["#7A8691", "フォント", "<small>標準 ›</small>"]
  ] as const;
  return `<div class="mk">${bar}<div class="mk-list">${rows.map(([c, t, ctl]) => `<div class="mk-row">${ic(c)}<span>${t}</span>${ctl}</div>`).join("")}</div></div>`;
}

// ---------- 写真（デモ用の絵） ----------
const beans = (pts: [x: number, y: number, turn: number][]): string =>
  pts
    .map(
      ([x, y, r]) =>
        `<g transform="translate(${x} ${y}) rotate(${r})"><ellipse rx="9" ry="6" fill="#3b2416"/><path d="M-7 0q7 -3 14 0" stroke="#24150c" stroke-width="1.4" fill="none"/></g>`
    )
    .join("");
const petals = (pts: [x: number, y: number, turn: number, scale?: number][]): string =>
  pts
    .map(
      ([x, y, r, s = 1]) =>
        `<g transform="translate(${x} ${y}) rotate(${r}) scale(${s})"><path d="M0 -9c6 0 8 6 4 11l-4-3-4 3c-4-5-2-11 4-11z" fill="#f6b9c6"/></g>`
    )
    .join("");
let seq = 0;
export function photo(which: "a" | "b"): string {
  const id = ++seq;
  const g = (n: string): string => `ph${which}${n}${id}`;
  if (which === "a") {
    return `<svg class="ph" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Current top photo">
      <defs><linearGradient id="${g("w")}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a2f1d"/><stop offset="1" stop-color="#7a5134"/></linearGradient>
      <radialGradient id="${g("c")}" cx=".45" cy=".4" r=".7"><stop offset="0" stop-color="#9a6840"/><stop offset="1" stop-color="#5a3519"/></radialGradient>
      <filter id="${g("s")}" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="4" dy="8" stdDeviation="8" flood-opacity=".35"/></filter></defs>
      <rect width="400" height="260" fill="url(#${g("w")})"/>
      ${[30, 74, 122, 168, 214, 250].map((y, i) => `<path d="M0 ${y}q100 ${i % 2 ? 6 : -6} 200 0t200 0" stroke="#2e1c10" stroke-opacity=".28" stroke-width="2" fill="none"/>`).join("")}
      <g filter="url(#${g("s")})"><circle cx="165" cy="135" r="92" fill="#ece5db"/><circle cx="165" cy="135" r="78" fill="none" stroke="#ddd3c5" stroke-width="2"/>
      <rect x="222" y="122" width="44" height="22" rx="11" fill="#f4efe8"/><circle cx="165" cy="135" r="60" fill="#f7f3ee"/></g>
      <circle cx="165" cy="135" r="49" fill="url(#${g("c")})"/>
      <path d="M165 158c-20-13-30-22-30-33 0-8 6-14 14-14 7 0 12 4 16 10 4-6 9-10 16-10 8 0 14 6 14 14 0 11-10 20-30 33z" fill="#f0d8b8" opacity=".92"/>
      <path d="M165 146v-20" stroke="#c89a6a" stroke-width="2" opacity=".6"/>
      <g filter="url(#${g("s")})"><circle cx="322" cy="62" r="46" fill="#f2ede6"/></g>
      <circle cx="306" cy="56" r="17" fill="#c48a52"/><circle cx="336" cy="74" r="15" fill="#b97d47"/>
      ${[
        [300, 52],
        [311, 61],
        [303, 63],
        [333, 69],
        [340, 78],
        [330, 79]
      ]
        .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.2" fill="#5a3519"/>`)
        .join("")}
      ${beans([
        [60, 210, 20],
        [84, 226, -30],
        [52, 236, 60],
        [330, 196, 10],
        [352, 214, -40],
        [44, 40, 30]
      ])}
    </svg>`;
  }
  return `<svg class="ph" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice" role="img" aria-label="New photo">
    <defs><linearGradient id="${g("m")}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6f2ec"/><stop offset="1" stop-color="#e7dfd3"/></linearGradient>
    <radialGradient id="${g("t")}" cx=".45" cy=".4" r=".7"><stop offset="0" stop-color="#a9c76f"/><stop offset="1" stop-color="#6f9640"/></radialGradient>
    <filter id="${g("s")}" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="3" dy="6" stdDeviation="7" flood-opacity=".18"/></filter></defs>
    <rect width="400" height="260" fill="url(#${g("m")})"/>
    <path d="M-10 70c80 20 120-30 210 10s150 40 210 0M-10 200c90-30 160 20 240-10s120-20 180 10" stroke="#d8cfc2" stroke-width="1.5" fill="none"/>
    <g filter="url(#${g("s")})"><circle cx="160" cy="140" r="96" fill="#fff"/></g><circle cx="160" cy="140" r="84" fill="none" stroke="#f0ece6" stroke-width="2"/>
    <path d="M160 140 92 98a80 80 0 0 1 120-26z" fill="#f3d9a4"/><path d="M160 140 97 101a74 74 0 0 1 110-24z" fill="#fff8ef"/>
    <path d="M160 140 103 105a66 66 0 0 1 98-22" fill="none" stroke="#f7e2b8" stroke-width="5"/>
    ${(
      [
        [132, 96, 11],
        [158, 88, 12],
        [182, 95, 10],
        [146, 112, 9]
      ] as const
    )
      .map(
        ([x, y, r]) =>
          `<g><circle cx="${x}" cy="${y}" r="${r}" fill="#e0435a"/><circle cx="${x - 3}" cy="${y - 3}" r="1.2" fill="#ffd9a0"/><circle cx="${x + 3}" cy="${y + 1}" r="1.2" fill="#ffd9a0"/><circle cx="${x}" cy="${y + 4}" r="1.2" fill="#ffd9a0"/></g>`
      )
      .join("")}
    <path d="M190 82c8-10 20-10 24-4-8 2-14 6-24 4z" fill="#5f9b4a"/>
    <circle cx="214" cy="170" r="16" fill="#e0435a"/><path d="M214 154c-4-6 4-8 6-4" stroke="#5f9b4a" stroke-width="3" fill="none"/>
    <g filter="url(#${g("s")})"><circle cx="322" cy="78" r="48" fill="#fff"/><rect x="356" y="68" width="34" height="18" rx="9" fill="#fff"/></g>
    <circle cx="322" cy="78" r="38" fill="url(#${g("t")})"/>
    <path d="M322 96c-15-10-22-16-22-24 0-6 5-10 10-10 5 0 9 3 12 7 3-4 7-7 12-7 5 0 10 4 10 10 0 8-7 14-22 24z" fill="#e8f2d2" opacity=".9"/>
    ${petals([
      [60, 60, 20],
      [86, 214, -40, 1.2],
      [276, 200, 60],
      [352, 168, 10, 0.9],
      [40, 150, -20, 0.8],
      [250, 30, 40]
    ])}
  </svg>`;
}

// ---------- X に載せる画像（AI が作った案） ----------
export const POST_LOOKS = ["Gradient", "Light", "Dark", "Simple"];
export function postImage(v: number, small = false): string {
  const t1 = "今週の更新";
  const lines = ["iPhone と Mac の同期のずれを修正", "ダークモードを見やすく"];
  const badge = (fg: string, bg: string): string =>
    `<g transform="translate(28 214)"><rect width="30" height="30" rx="8" fill="${bg}"/><text x="15" y="20" text-anchor="middle" font-size="13" font-weight="700" fill="${fg}">メ</text><text x="40" y="20" font-size="13" font-weight="600" fill="${bg === "#fff" ? "#fff" : fg}" opacity=".9">メモアプリ</text></g>`;
  const check = (x: number, y: number, c: string): string =>
    `<g transform="translate(${x} ${y})"><circle r="9" fill="${c}"/><path d="M-4 0l3 3 5-6" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  const head = `<svg class="gen${small ? " is-small" : ""}" viewBox="0 0 480 270" role="img" aria-label="${POST_LOOKS[v] ?? ""}">`;
  if (v === 1) {
    return `${head}<rect width="480" height="270" fill="#f6f4ef"/>
      <text x="28" y="62" font-size="30" font-weight="700" fill="#1d1d1f">${t1}</text>
      ${lines.map((l, i) => `${check(38, 104 + i * 34, "#3E9E6B")}<text x="56" y="${109 + i * 34}" font-size="15" fill="#3a3a3c">${l}</text>`).join("")}
      <g transform="translate(318 40)"><rect width="128" height="190" rx="18" fill="#1d1d1f"/><rect x="8" y="10" width="112" height="170" rx="12" fill="#2a2b30"/>
      ${[0, 1, 2, 3].map((i) => `<rect x="18" y="${26 + i * 36}" width="${80 - i * 10}" height="8" rx="4" fill="#5c5f68"/><rect x="18" y="${40 + i * 36}" width="${60 - i * 6}" height="6" rx="3" fill="#43454c"/>`).join("")}</g>
      <g transform="translate(268 118)"><circle r="20" fill="#fff" stroke="#e5e1d8"/><path d="M-8 -3a9 9 0 0 1 15-4M8 3a9 9 0 0 1-15 4" stroke="#4F7BE0" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M7 -11v5h-5M-7 11v-5h5" stroke="#4F7BE0" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>
      ${badge("#1d1d1f", "#e9e5dc")}</svg>`;
  }
  if (v === 2) {
    return `${head}<rect width="480" height="270" fill="#15171c"/>
      <text x="28" y="84" font-size="34" font-weight="800" fill="#fff">同期のずれ、</text><text x="28" y="128" font-size="34" font-weight="800" fill="#fff">直しました。</text>
      <rect x="28" y="140" width="190" height="5" rx="2.5" fill="#E8833A"/>
      <text x="28" y="180" font-size="15" fill="#a9abb3">＋ ダークモードも見やすくなりました</text>
      ${badge("#15171c", "#fff")}</svg>`;
  }
  if (v === 3) {
    return `${head}<rect width="480" height="270" fill="#e9f0ff"/>
      <g transform="translate(240 104)"><circle r="44" fill="#fff"/><path d="M-18 -6a20 20 0 0 1 33-9M18 6a20 20 0 0 1-33 9" stroke="#4F7BE0" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M16 -24v11h-11M-16 24v-11h11" stroke="#4F7BE0" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>
      <text x="240" y="186" text-anchor="middle" font-size="24" font-weight="700" fill="#1d2b4f">${t1}</text>
      <text x="240" y="212" text-anchor="middle" font-size="14" fill="#4a5a80">${lines.join("・")}</text></svg>`;
  }
  const gid = `pg${++seq}`;
  return `${head}<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b4a8a"/><stop offset=".6" stop-color="#7a5ac8"/><stop offset="1" stop-color="#e0873a"/></linearGradient></defs>
    <rect width="480" height="270" fill="url(#${gid})"/>
    <circle cx="420" cy="40" r="90" fill="#fff" opacity=".07"/><circle cx="470" cy="210" r="60" fill="#fff" opacity=".06"/>
    <text x="28" y="70" font-size="32" font-weight="800" fill="#fff">${t1}</text>
    ${lines.map((l, i) => `${check(38, 112 + i * 36, "rgba(255,255,255,.28)")}<text x="56" y="${117 + i * 36}" font-size="16" fill="#fff">${l}</text>`).join("")}
    ${badge("#3b4a8a", "#fff")}</svg>`;
}

// ---------- コードの変更 ----------
const KW =
  /\b(private|public|new|return|if|else|const|let|await|async|export|function|class|this|void|import|from|it|expect)\b/g;
export function hl(code: string): string {
  // 文字列・注釈を先に切り出してから、残りに言葉の色をつける
  const out: string[] = [];
  const re = /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`)/g;
  let last = 0,
    m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    out.push(
      esc(code.slice(last, m.index))
        .replace(KW, '<span class="tk-k">$1</span>')
        .replace(/\b(\d+)\b/g, '<span class="tk-n">$1</span>')
    );
    out.push(`<span class="${m[1] ? "tk-c" : "tk-s"}">${esc(m[0])}</span>`);
    last = re.lastIndex;
  }
  out.push(
    esc(code.slice(last))
      .replace(KW, '<span class="tk-k">$1</span>')
      .replace(/\b(\d+)\b/g, '<span class="tk-n">$1</span>')
  );
  return out.join("");
}
type Content<K extends ArtifactContent["kind"]> = Extract<ArtifactContent, { kind: K }>;

// 差分の行の下に出すもの
export interface LineNotes {
  // ＋ を出すか（返信できるときだけ）
  add: boolean;
  sent: DiffComment[];
  // まだ送っていない自分のコメント（1行に1つ）と、書いている途中の欄の文（鍵は lineKey）
  mine: DiffComment[];
  writing: ReadonlyMap<string, string>;
}
const trash = icon('<path d="M3.5 4.5h9M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>');
function notesHtml(key: string, { sent, mine, writing }: LineNotes): string {
  const at = `data-line="${esc(key)}"`,
    here = (c: DiffComment): boolean => lineKey(c) === key,
    text = writing.get(key),
    own = mine.find(here);
  const said = sent
    .filter(here)
    .map((c) => `<div class="dif-cmt"><span class="nt-me"></span><p translate="no">${esc(c.body)}</p></div>`)
    .join("");
  if (text !== undefined)
    return `${said}<div class="dif-cm" data-key="write:${esc(key)}" ${at}><textarea rows="1" data-difin="${esc(key)}" placeholder="How should this line change?" aria-label="Comment">${esc(text)}</textarea><div class="acts"><button type="button" data-difno>Cancel</button><button type="button" class="is-main" data-difok${text.trim() ? "" : " disabled"}>Add comment <kbd>↵</kbd></button></div></div>`;
  return own
    ? `${said}<div class="dif-cmt is-mine" data-key="mine:${esc(key)}" ${at}>${ICON.chat}<button type="button" class="tx" data-difcm translate="no">${esc(own.body)}</button><button type="button" class="x" data-difrm aria-label="Delete comment">${trash}</button></div>`
    : said;
}
export const UNFOLD = '<svg viewBox="0 0 16 16"><path d="M5 6.5 8 3.5l3 3M5 9.5l3 3 3-3"/></svg>';
export function diffHtml(
  artifact_id: string,
  files: Content<"code_change">["files"],
  folded: ReadonlySet<number>,
  notes: LineNotes,
  // ファイル全体を開けるもの（手元のフォルダにあるもの）だけ、場所を返す
  whole: (path: string) => FileAt | null = () => null
): string {
  return `<div class="dif">${files
    .map((f, fi) => {
      const { path, added, removed, hunks, more } = f;
      const shut = folded.has(fi);
      const at = whole(path),
        name = esc(path);
      const head = `<div class="dif-fh" data-fold="${fi}"><button type="button" class="chev" aria-expanded="${!shut}" aria-label="${name}"><svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg></button><span class="nm">${at ? `<button type="button" ${fileAttr(at)}>${name}</button>` : name}</span><span class="add">+${added}</span><span class="del">${removed ? `−${removed}` : ""}</span></div>`;
      if (shut) return head;
      const row = ({ sign: k, text: s, was, now }: ReturnType<typeof numbered>[number]): string => {
        const cls = k === "+" ? "a" : k === "-" ? "r" : "";
        const key = lineKey({
          artifact_id,
          path,
          side: now === null ? "old" : "new",
          line: now ?? was ?? 0
        });
        return `<div class="dif-ln ${cls}" data-line="${esc(key)}">${notes.add ? '<button type="button" class="dif-add" data-difcm tabindex="-1" aria-label="Comment">+</button>' : ""}<span class="no">${was ?? ""}</span><span class="no">${now ?? ""}</span><span class="sg">${k === " " ? "" : k === "-" ? "−" : "+"}</span><code>${hl(s)}</code></div>${notesHtml(key, notes)}`;
      };
      // 次の変わった所までの、変わっていない行数
      const gap = (i: number): number => {
        const h = hunks[i]!,
          next = hunks[i + 1];
        // ファイルの種類が変わったときは、消したほうと足したほうが並ぶだけ
        return next?.old_start && h.new_start
          ? next.new_start - h.new_start - h.lines.filter((l) => l.sign !== "-").length
          : 0;
      };
      return `${head}${hunks
        .map((h, i) => {
          const n = gap(i);
          return `${numbered(h).map(row).join("")}${n > 0 ? `<div class="dif-more" role="img" aria-label="${n} more lines">${UNFOLD}</div>` : ""}`;
        })
        .join(
          ""
        )}${more ? `<button type="button" class="dif-more" data-difmore aria-label="${more} more lines">${UNFOLD}</button>` : ""}`;
    })
    .join("")}</div>`;
}

// ---------- グラフ（1本の棒）と表 ----------
// values：数。labels：棒の下の名前。base：いつもの値（点線）
export type ChartView = "chart" | "table";
type Bars = Extract<Content<"chart">["shape"], { form: "bars" }>;
export function barsHtml(title: string, note: string, a: Bars, view: ChartView = "chart"): string {
  const max = Math.max(...a.values, a.base || 0);
  const top = Math.ceil(max / 20) * 20;
  const ticks = [0, top / 2, top];
  const avgPct = a.base ? (a.base / top) * 100 : null;
  const seg = `<span class="ch-seg ch-icseg"><button type="button" class="${view === "chart" ? "is-on" : ""}" data-chartview="chart" aria-label="Chart"><svg viewBox="0 0 16 16"><path d="M3 13V8M8 13V3.5M13 13V6.5"/></svg></button><button type="button" class="${view === "table" ? "is-on" : ""}" data-chartview="table" aria-label="Table"><svg viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 6.5h12M2 9.8h12M6.5 6.5V13"/></svg></button></span>`;
  const head = `<div class="itm-art-h"><b>${esc(title)}</b><span class="r">${esc(note)}</span>${seg}</div>`;
  if (view === "table") {
    return `<div class="itm-art itm-chart">${head}<table class="ch-tbl"><thead><tr><th>Week</th><th>${esc(title)}</th><th>vs usual</th></tr></thead><tbody>${a.values
      .map((v, i) => {
        const d = a.base ? Math.round(((v - a.base) / a.base) * 100) : 0;
        return `<tr class="${i === a.values.length - 1 ? "is-hl" : ""}"><td>${esc(a.labels[i] ?? "")}</td><td>${v}</td><td class="${d > 0 ? "up" : d < 0 ? "dn" : ""}">${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d)}%</td></tr>`;
      })
      .join("")}</tbody></table></div>`;
  }
  return `<div class="itm-art itm-chart">${head}<div class="ch">
      <div class="ch-y">${ticks
        .slice()
        .reverse()
        .map((t) => `<span>${t}</span>`)
        .join("")}</div>
      <div class="ch-plot">
        ${ticks.map((t) => `<i class="ch-grid" style="bottom:${(t / top) * 100}%"></i>`).join("")}
        ${avgPct !== null ? `<i class="ch-avg" style="bottom:${avgPct}%"><span>Usual ${a.base}</span></i>` : ""}
        <div class="ch-bars">${a.values
          .map((v, i) => {
            const last = i === a.values.length - 1;
            return `<div class="ch-col${last ? " is-hl" : ""}" tabindex="0" aria-label="${esc(a.labels[i] ?? "")}: ${v}"><div class="ch-bar" style="height:${(v / top) * 100}%">${last ? `<b>${v}</b>` : ""}</div><span class="ch-tip"><small>${esc(a.labels[i] ?? "")}</small>${v}</span></div>`;
          })
          .join("")}</div>
      </div>
      <div class="ch-x">${a.labels.map((l) => `<span>${esc(l)}</span>`).join("")}</div>
    </div></div>`;
}

// ---------- 計画（日数の線表） ----------
export function planHtml(a: Content<"report">): string {
  const days = a.steps.map((step) => step.weight || 1);
  const total = days.reduce((s, d) => s + d, 0);
  let at = 0;
  return `<div class="itm-art itm-plan"><div class="itm-art-h"><b>Plan</b><span class="r">${esc(a.total)}</span></div><div class="pl">${a.steps
    .map(({ name: s, estimate: t }, i) => {
      const left = (at / total) * 100;
      const w = ((days[i] ?? 0) / total) * 100;
      at += days[i] ?? 0;
      return `<div class="pl-row"><span class="n">${i + 1}</span><span class="nm">${esc(s)}</span><span class="pl-track"><i style="left:${left}%;width:${w}%"></i></span><span class="t">${esc(t)}</span></div>`;
    })
    .join("")}</div></div>`;
}
