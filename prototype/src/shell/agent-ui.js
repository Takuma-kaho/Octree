// 相談（右パネル）と新しいスレッドで共通の部品と動き。見た目は styles/agent-ui.css
// - エンジンとモデル、許可の決まり
// - モデルのポップアップ（すりガラス）：左にプロバイダー、まん中にモデル、右に考える深さ、下に速さと許可
// - 考え中：ドットのくるくると、入れ替わる一言（シマー）
// - 文が少しずつ流れて出る（日本語は2文字ずつ、英数字は単語ごと）
// - 入力欄のマイク・送るボタン
// 画面ごとに別の動きは作らず、ここの部品を使う

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const ic = (d) => `<svg class="ak-ic" viewBox="0 0 16 16">${d}</svg>`;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const IC = {
  plus: ic('<path d="M8 3v10M3 8h10"/>'),
  mic: ic('<rect x="6" y="2.5" width="4" height="7" rx="2"/><path d="M3.8 8a4.2 4.2 0 0 0 8.4 0M8 12.2V14"/>'),
  send: ic('<path d="M8 13V3M4 7l4-4 4 4"/>'),
  x: ic('<path d="M5 5l6 6M11 5l-6 6"/>'),
  chev: ic('<path d="M4 6l4 4 4-4"/>'),
  up: ic('<path d="M4 10l4-4 4 4"/>'),
  doc: ic('<rect x="3" y="2.5" width="10" height="11" rx="1.5"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/>'),
  image: ic('<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><circle cx="6" cy="6.5" r="1.2"/><path d="M13.5 10.5 10 7.5l-6 5.5"/>'),
  search: ic('<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>'),
  star: '<svg class="ak-star" viewBox="0 0 16 16"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6Z"/></svg>',
  bolt: '<svg class="ak-bolt" viewBox="0 0 16 16"><path d="M9 1.8 3.5 9h4l-.8 5.2L12.5 7h-4Z"/></svg>'
};

// ---------- エンジンとモデル ----------
export const PROVIDERS = {
  claude: {
    name: "Claude Code",
    color: "#D97745",
    glyph: '<path d="M8 2.5v11M2.5 8h11M4.1 4.1l7.8 7.8M11.9 4.1l-7.8 7.8" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>',
    models: ["Opus 5.5", "Sonnet 5.5", "Haiku 5.5"],
    label: (n) => `Claude ${n}`,
    efforts: ["Low", "Medium", "High", "Max"]
  },
  codex: {
    name: "Codex",
    color: "#202020",
    glyph: '<path d="M4.5 5.5 7 8l-2.5 2.5M8.5 11H12" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    models: ["GPT-5.5", "GPT-5-Codex", "GPT-5-Codex mini"],
    label: (n) => n,
    efforts: ["Low", "Medium", "High", "XHigh"]
  }
};
export const FAVORITES = [["claude", "Opus 5.5"], ["codex", "GPT-5.5"]];
export const DEFAULT_EFFORT = "Medium";
export const av = (p) => `<span class="ak-pav" style="--pc:${PROVIDERS[p].color}"><svg viewBox="0 0 16 16">${PROVIDERS[p].glyph}</svg></span>`;

// 許可（Permissions）。左から、確かめる度合いが下がる
export const PERMS = [
  { id: "ask", name: "Ask first", desc: "Ask before commands and file changes.", icon: ic('<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>') },
  { id: "edits", name: "Accept edits", desc: "Auto-approve edits, ask before other actions.", icon: ic('<path d="m3 11.5-.6 2.6 2.6-.6 7.6-7.6a1.4 1.4 0 0 0-2-2Z"/><path d="m9.3 4.7 2 2"/>') },
  { id: "auto", name: "Auto", desc: "Approve routine actions; still ask for the rest.", icon: ic('<path d="M8 2 13 4v3.5c0 3-2.3 5-5 6.5-2.7-1.5-5-3.5-5-6.5V4Z"/><path d="m5.8 8 1.6 1.6 2.9-3.2"/>') },
  { id: "full", name: "Full access", desc: "Allow commands and edits without prompts.", icon: ic('<path d="M8 2 13 4v3.5c0 3-2.3 5-5 6.5-2.7-1.5-5-3.5-5-6.5V4Z"/><path d="M2.5 2.5l11 11"/>') }
];
export const permOf = (id) => PERMS.find((p) => p.id === id) || PERMS[0];

// ---------- モデルのボタンとポップアップ ----------
// 画面ごとに1つ作る。クリックは picker.click(t) に渡し、true が返ったら描き直す
export function createModelPicker() {
  const m = {
    model: { p: "claude", name: "Opus 5.5", effort: DEFAULT_EFFORT },
    fast: false,
    perm: "ask",
    permOpen: false,
    permShown: false,
    tab: "claude", // 一覧で見ているプロバイダー（fav はお気に入り）
    mQuery: "",
    zap: false // Fast にした直後だけ、稲妻を跳ねさせる
  };

  m.rows = () => {
    const q = m.mQuery.trim().toLowerCase();
    const list = (m.tab === "fav" ? FAVORITES : PROVIDERS[m.tab].models.map((n) => [m.tab, n])).filter(([p, n]) => PROVIDERS[p].label(n).toLowerCase().includes(q));
    if (!list.length) return '<div class="ak-mnone">No models found</div>';
    return list
      .map(([p, n], i) => {
        const on = m.model.p === p && m.model.name === n;
        const glyph = p === "claude" ? `<span class="glyph" style="color:${PROVIDERS.claude.color}">${ic('<path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2"/>')}</span>` : `<span class="glyph">${av(p)}</span>`;
        return `<button type="button" class="ak-mrow" role="option" aria-selected="${on}" data-ak-pick="${p}|${esc(n)}">${glyph}<span class="mn">${esc(PROVIDERS[p].label(n))}</span>${on ? '<span class="chk">✓</span>' : ""}<kbd>⌘${i + 1}</kbd></button>`;
      })
      .join("");
  };

  // anim：開いたときだけ動かす（中を押して描き直すたびには動かさない）
  m.html = (anim) => {
    const pm = permOf(m.perm);
    const permAnim = m.permOpen && !m.permShown;
    m.permShown = m.permOpen;
    return `<div class="ak-pop${anim ? " is-new" : ""}" role="dialog" aria-label="Model">
      <nav class="rail" data-seg="ak-rail" data-axis="y" data-inset="8" aria-label="Providers">
        <button type="button" class="${m.tab === "fav" ? "is-on" : ""}" data-ak-tab="fav" aria-label="Favorites" title="Favorites">${IC.star}</button>
        <span class="hr"></span>
        ${Object.keys(PROVIDERS).map((k) => `<button type="button" class="${m.tab === k ? "is-on" : ""}" data-ak-tab="${k}" aria-label="${PROVIDERS[k].name}" title="${PROVIDERS[k].name}">${av(k)}</button>`).join("")}
      </nav>
      <section class="ml"><label class="ms">${IC.search}<input type="search" placeholder="Search models…" value="${esc(m.mQuery)}" data-ak-mq></label><div class="mr" role="listbox">${m.rows()}</div></section>
      <section class="rs"><div class="rh">Reasoning<span>${esc(m.model.name)}</span></div><div class="rr">${PROVIDERS[m.model.p].efforts.map((e) => `<button type="button" class="ak-rrow" data-ak-effort="${e}">${e}${e === DEFAULT_EFFORT ? '<span class="d">Default</span>' : ""}${m.model.effort === e ? '<span class="chk">✓</span>' : ""}</button>`).join("")}</div></section>
      <div class="bar">
        <div class="ak-seg" data-seg="ak-speed"><button type="button" class="${m.fast ? "" : "is-on"}" data-ak-speed="standard">Standard</button><button type="button" class="${m.fast ? "is-on" : ""}" data-ak-speed="fast">${IC.bolt}Fast</button></div>
        <div class="perm">
          <button type="button" class="permbtn${m.permOpen ? " is-on" : ""}" data-ak-permbtn aria-expanded="${m.permOpen}">${pm.icon}<span>${pm.name}</span>${IC.up}</button>
          ${m.permOpen ? `<div class="ak-perm${permAnim ? " is-new" : ""}${m.perm === "full" ? " is-full" : ""}" role="dialog" aria-label="Permissions"><h5>Permissions</h5><div class="ak-seg is-icons" data-seg="ak-perm">${PERMS.map((p) => `<button type="button" class="${p.id === m.perm ? "is-on" : ""}" data-ak-perm="${p.id}" aria-label="${p.name}" title="${p.name}">${p.icon}</button>`).join("")}</div><div class="pname">${pm.name}</div><div class="pdesc">${pm.desc}</div></div>` : ""}
        </div>
      </div>
    </div>`;
  };

  // 入力欄の中のモデルのボタン
  m.trigHtml = (open) =>
    `<button type="button" class="ak-trig${open ? " is-on" : ""}" data-ak-model aria-expanded="${open}" title="${esc(`${PROVIDERS[m.model.p].name} · ${m.model.name} · ${m.model.effort}${m.fast ? " · Fast" : ""}`)}">${av(m.model.p)}${m.fast ? IC.bolt : ""}<span class="nm">${esc(m.model.name)}</span><span class="ef">${esc(m.model.effort)}</span>${IC.chev}</button>`;

  m.open = () => { m.tab = m.model.p; m.mQuery = ""; };
  m.close = () => { m.permOpen = m.permShown = false; };
  m.pick = (p, name) => {
    const effort = PROVIDERS[p].efforts.includes(m.model.effort) ? m.model.effort : DEFAULT_EFFORT;
    m.model = { p, name, effort };
    m.tab = p;
  };

  // ポップアップの中のクリック。描き直すときは true
  m.click = (t, isOpen) => {
    const tb = t.closest("[data-ak-tab]");
    if (tb) { m.tab = tb.dataset.akTab; return true; }
    const pk = t.closest("[data-ak-pick]");
    if (pk) { const [p, n] = pk.dataset.akPick.split("|"); m.pick(p, n); return true; }
    const ef = t.closest("[data-ak-effort]");
    if (ef) { m.model = { ...m.model, effort: ef.dataset.akEffort }; return true; }
    const sp = t.closest("[data-ak-speed]");
    if (sp) { const next = sp.dataset.akSpeed === "fast"; m.zap = next && !m.fast; m.fast = next; return true; }
    if (t.closest("[data-ak-permbtn]")) { m.permOpen = !m.permOpen; return true; }
    const pm = t.closest("[data-ak-perm]");
    if (pm) { m.perm = pm.dataset.akPerm; return true; }
    if (m.permOpen && isOpen && !t.closest(".ak-perm")) { m.permOpen = false; return true; }
    return false;
  };

  // モデルの検索
  m.input = (t, root) => {
    if (!t.matches("[data-ak-mq]")) return false;
    m.mQuery = t.value;
    const box = root.querySelector(".ak-pop .mr");
    if (box) box.innerHTML = m.rows();
    return true;
  };

  // 描き直したあと：Fast にした直後だけ稲妻を跳ねさせる
  m.afterRender = (root) => {
    if (!m.zap) return;
    m.zap = false;
    root.querySelectorAll(".ak-bolt").forEach((b) => b.classList.add("is-zap"));
  };

  return m;
}

// ⌘1〜3 で一覧の上から選ぶ（モデルのポップアップを開いているとき）
export function pickByNumber(e, root) {
  if (!(e.metaKey || e.ctrlKey) || !/^[1-9]$/.test(e.key)) return false;
  const row = root.querySelectorAll(".ak-mrow")[Number(e.key) - 1];
  if (!row) return false;
  e.preventDefault();
  row.click();
  return true;
}

// ---------- 入力欄のボタン ----------
export const micHtml = (rec) =>
  `<button type="button" class="ak-tb ak-mic${rec ? " is-rec" : ""}" data-ak-mic aria-label="${rec ? "Stop and insert" : "Talk"}" title="${rec ? "Stop and insert" : "Talk"}">${IC.mic}<span class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i></span></button>`;
export const sendHtml = (enabled) => `<button type="button" class="ak-send" data-ak-send aria-label="Send"${enabled ? "" : " disabled"}>${IC.send}</button>`;

// 動きが終わったら印を外す（稲妻・聞き取った文が入った直後）
export function bindMotionCleanup(root) {
  root.addEventListener("animationend", (e) => {
    if (e.target.matches?.(".ak-bolt.is-zap")) e.target.classList.remove("is-zap");
    if (e.target.matches?.("textarea.is-popin")) e.target.classList.remove("is-popin");
  });
}

// ---------- ドットのローダー（4×4） ----------
const RING = [1, 2, 7, 11, 14, 13, 8, 4];
const TWINKLE = [7, 2, 11, 5, 14, 9, 0, 12, 3, 15, 6, 10, 13, 1, 8, 4];
export function matrix(variant = "orbit", cycle = 1200) {
  const dots = Array.from({ length: 16 }, (_, i) => {
    if (variant === "orbit") {
      const k = RING.indexOf(i);
      return k === -1 ? '<i style="animation:none"></i>' : `<i style="--d:${Math.round(k * (cycle / 8))}"></i>`;
    }
    return `<i style="--d:${Math.round(TWINKLE[i] * (cycle / 16))}"></i>`;
  }).join("");
  return `<span class="t-matrix" role="status" aria-label="Thinking">${dots}</span>`;
}

// ---------- 考え中：ドットと、入れ替わる一言 ----------
export function thinkHtml(states, i = 0) {
  const longest = states.reduce((a, b) => (b.length > a.length ? b : a), "");
  const s = states[i % states.length];
  return `<div class="ak-think">${matrix("orbit")}<span class="t-think"><span class="t-think-sizer" aria-hidden="true">${esc(longest)}</span><span class="t-think-text" data-text="${esc(s)}">${esc(s)}</span></span></div>`;
}
// 一言を入れ替える（上へ消えて、下から出る）。box は .t-think
export function swapThinkText(box, text) {
  const out = box.querySelector(".t-think-text:not(.is-exit)");
  if (out) { out.classList.add("is-exit"); setTimeout(() => out.remove(), 220); }
  const n = document.createElement("span");
  n.className = "t-think-text is-enter-start";
  n.dataset.text = text;
  n.textContent = text;
  box.appendChild(n);
  void n.offsetWidth;
  setTimeout(() => n.classList.remove("is-enter-start"), 50);
}

// ---------- 文を少しずつ出す（atomic に当たるもの＝表・数式・コードなどはまとめて） ----------
export function prepStream(root, atomic = "") {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (atomic && n.parentElement.closest(atomic) ? NodeFilter.FILTER_REJECT : n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((n) => {
    const parts = n.nodeValue.match(/[A-Za-z0-9_.,%¥$+\-−/]+|[぀-ヿ㐀-鿿＀-￯]{1,2}|\s+|[\s\S]/gu) || [];
    const frag = document.createDocumentFragment();
    parts.forEach((p) => {
      if (/^\s+$/.test(p)) return frag.appendChild(document.createTextNode(p));
      const s = document.createElement("span");
      s.className = "t-stream-w";
      s.textContent = p;
      frag.appendChild(s);
    });
    n.replaceWith(frag);
  });
  if (atomic) root.querySelectorAll(atomic).forEach((el) => { if (!el.parentElement.closest(atomic)) el.classList.add("t-stream-w"); });
  return [...root.querySelectorAll(".t-stream-w")];
}
// 流して出す。slow に当たるもの（表・絵など）は少し間をあける。scroller を渡すと、ときどき下まで送る
export async function streamIn(node, { atomic = "", slow = "", scroller = null } = {}) {
  const units = prepStream(node, atomic);
  for (const u of units) {
    if (!node.isConnected) break;
    u.classList.add("is-in");
    await wait(slow && u.matches(slow) ? 140 : 16);
    if (scroller && Math.random() < 0.1) scroller.scrollTop = scroller.scrollHeight;
  }
}
