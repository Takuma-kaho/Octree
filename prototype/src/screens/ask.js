// S02 案件の右パネル「Ask」（相談のサイドチャット）
// - 相談しても、エージェントには何も送らない（バトンは渡さない）
// - 見出しは「Ask」と操作だけ。何を読んで答えるかは、はじめの画面の「Uses …」の1行で見せる
// - 考え中：ドットのくるくると、入れ替わる一言（シマー）だけ
// - 答えは少しずつ流れて出る。表・数式・コード・出典・絵（直したあとの見た目）も出せる
//   答えの下はアイコンだけ（コピー・やり直し・返答の欄に入れる）。返答の案のカードは出さない
// - ＋（または @）：入力欄と同じ幅のトレイが、入力欄の後ろから重なって出る。ピン・成果物・画像をつけられる
// - モデル：すりガラスのポップアップ。左にプロバイダー、まん中にモデル、右に考える深さ、下に速さと許可
// - マイク：押すと赤くなって白い棒が振れる。もう一度押すと、聞き取った文が入力欄に入る（欄の形は変わらない）
import { captureSegs, playSegs } from "../shell/seg.js";
import { esc, ic, IC as BASE_IC, av, createModelPicker, pickByNumber, micHtml, sendHtml, bindMotionCleanup, matrix, thinkHtml as thinkBox, swapThinkText, streamIn } from "../shell/agent-ui.js";
import { isSendKey } from "../shell/prefs.js";

// 共通の部品（入力欄・モデル・考え中・流れて出る動き）は shell/agent-ui.js。ここは相談だけのもの
const IC = {
  ...BASE_IC,
  close: ic('<path d="M4 4l8 8M12 4l-8 8"/>'),
  edit: ic('<path d="M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-2.7.7.7-2.7Z"/>'),
  copy: ic('<rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M3 10.5V3.5A1 1 0 0 1 4 2.5h7"/>'),
  ok: ic('<path d="M3.5 8.5l3 3 6-7"/>'),
  retry: ic('<path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3"/>'),
  reply: ic('<path d="M3 4v5a2 2 0 0 0 2 2h8M10 8l3 3-3 3"/>')
};

// 答えを流すとき、まとめて出すもの（表・数式・コード・出典・絵）
const ATOMIC = "table,.math,pre,.cite,.ak-sources,.ak-gen";
const SLOW = "table,.math,pre,.ak-gen";

// 地の文で始まる答えは、最初の段落を <p> でくるむ
function toMd(pre, body) {
  if (body.startsWith("<")) return pre ? `<p>${pre}</p>${body}` : body;
  const k = body.search(/<(table|div|pre|ul|ol|p|blockquote)\b/);
  return k === -1 ? `<p>${pre}${body}</p>` : `<p>${pre}${body.slice(0, k)}</p>${body.slice(k)}`;
}

// onUnref(ref)：送る前のチップを消した。onSent(refs)：チップをつけて送った。onReset(id)：New conversation で会話を消した
export function initAsk({ el, item, data, agentName, headExtra, refOptions, isShown, onClose, onPromote, onFlashPin, onUnref, onSent, onReset }) {
  const logs = {}; // 案件ごとの会話
  const drafts = {}; // 案件ごとの、入力中の文
  let refs = []; // 次に送る相談につけるもの（ピン・成果物・画像）。案件ごとに残す（入力中の文と同じ）
  const refsBy = {};
  let lastId = null;
  let menu = null; // tray | model
  let shownMenu = null;
  let opts = [];
  const picker = createModelPicker(); // モデル・速さ・許可（新しいスレッドと同じ部品）
  let rec = null; // 聞き取り中：{ hold }（スペースを押している間だけなら hold）
  let popin = false; // 聞き取った文が入った直後だけ、入力欄をふわっとさせる
  let thinkTimer = 0;

  const logOf = (x) => logs[x.id] || (logs[x.id] = []);
  const openFor = (x) => item() === x && isShown();

  // ---------- 描く ----------
  const refHtml = (r, i) => {
    const rm = i >= 0 ? `<button type="button" class="x" data-ak-unref="${i}" aria-label="Remove">${IC.x}</button>` : "";
    if (r.kind === "img") return `<span class="ak-thumb" style="background-image:url('${r.url}')" title="${esc(r.name)}">${rm}</span>`;
    if (r.kind === "pin") return `<span class="ak-ref" data-ak-flash="${esc(r.id)}" title="Show Pin ${r.n}"><span class="pin">${r.n}</span>${esc(r.label)}${rm}</span>`;
    return `<span class="ak-ref is-art">${IC.doc}${esc(r.label)}${rm}</span>`;
  };

  const thinkHtml = (m) => thinkBox(m.states, m.ti);

  const actsHtml = (i) =>
    `<div class="ak-acts"><button type="button" data-ak-copy="${i}" aria-label="Copy" title="Copy">${IC.copy}</button><button type="button" data-ak-retry="${i}" aria-label="Retry" title="Retry">${IC.retry}</button><button type="button" data-ak-use aria-label="Use as reply" title="Use as reply">${IC.reply}</button></div>`;

  function msgHtml(m, i, log) {
    const isNew = !m.shown;
    m.shown = true;
    const cls = isNew ? " is-new" : "";
    if (m.who === "me") {
      return `<div class="ak-me${cls}">${m.refs.length ? `<div class="ak-atts">${m.refs.map((r) => refHtml(r, -1)).join("")}</div>` : ""}${m.text ? `<div class="ak-bub">${esc(m.text)}</div>` : ""}</div>`;
    }
    const head = `<div class="ak-who">${av(m.model.p)}<b>${esc(m.model.name)}</b></div>`;
    if (m.state === "thinking") return `<div class="ak-ai${cls}" data-i="${i}">${head}${thinkHtml(m)}</div>`;
    const last = i === log.length - 1 ? " is-last" : "";
    return `<div class="ak-ai${cls}${last}" data-i="${i}">${head}<div class="ak-md">${m.html}</div>${m.streaming ? "" : actsHtml(i)}</div>`;
  }

  function emptyHtml(a) {
    const reads = a.read.split("、");
    return `<div class="ak-empty"><b>Ask about this item</b><span class="ak-uses">Uses ${reads.map(esc).join(" · ")}</span><div class="ak-chips">${a.chips.map((c) => `<button type="button" data-ak-chip>${esc(c)}</button>`).join("")}</div></div>`;
  }

  // ＋ のトレイ：入力欄と同じ幅で、入力欄の後ろに重なる
  function trayHtml(anim) {
    opts = refOptions();
    return `<div class="ak-tray${anim ? " is-new" : ""}" role="menu">
      ${opts.length ? `<div class="sec">Reference</div>${opts.map((o, k) => `<button type="button" role="menuitem" data-ak-addref="${k}">${o.kind === "pin" ? `<span class="pin">${o.n}</span><span class="nm">Pin ${o.n} · ${esc(o.label)}</span>` : `${IC.doc}<span class="nm">${esc(o.label)}</span>`}</button>`).join("")}<div class="hr"></div>` : ""}
      <button type="button" role="menuitem" data-ak-image>${IC.image}<span class="nm">Image</span><kbd>⌘V</kbd></button>
    </div>`;
  }

  function composerHtml(x) {
    const d = drafts[x.id] || "";
    const anim = menu !== shownMenu;
    shownMenu = menu;
    if (!menu) picker.close();
    return `<div class="ak-cwrap">
      ${menu === "tray" ? trayHtml(anim) : ""}
      <div class="ak-comp${rec ? " is-rec" : ""}" data-ak-comp>
        ${refs.length ? `<div class="ak-attrow">${refs.map(refHtml).join("")}</div>` : ""}
        <textarea data-askin rows="1" placeholder="${rec ? "Listening…" : "Ask about this…"}">${esc(d)}</textarea>
        <div class="ak-tool">
          <button type="button" class="ak-tb${menu === "tray" ? " is-on" : ""}" data-ak-attach aria-label="Add" title="Add">${IC.plus}</button>
          ${picker.trigHtml(menu === "model")}
          <span class="grow"></span>
          ${micHtml(rec)}
          ${sendHtml(d.trim() || refs.length)}
        </div>
      </div>
      ${menu === "model" ? picker.html(anim) : ""}
      <input type="file" accept="image/*" multiple hidden data-ak-file>
    </div>`;
  }

  // 別の案件に移ったら、つけたものをその案件の分に入れ替え、メニューは閉じる
  function syncItem() {
    const x = item();
    if (x && x.id !== lastId) {
      if (lastId) refsBy[lastId] = refs;
      lastId = x.id;
      refs = refsBy[x.id] || [];
      menu = null;
      if (rec) rec = null;
    }
  }

  function render() {
    const x = item();
    if (!x) return;
    syncItem();
    const a = data(x);
    const log = logOf(x);
    const active = document.activeElement;
    const hadFocus = active && el.contains(active) && active.matches("[data-askin]");
    const prev = captureSegs(el);
    el.innerHTML = `
      <div class="ask-h">${headExtra()}<b>Ask</b><span class="grow"></span><button type="button" class="chrome-btn" data-ak-new aria-label="New conversation" title="New conversation">${IC.edit}</button><button type="button" class="chrome-btn" data-closeask aria-label="Close" title="Close  Esc">${IC.close}</button></div>
      <div class="ak-msgs">${log.length ? log.map((m, i) => msgHtml(m, i, log)).join("") : emptyHtml(a)}</div>
      ${composerHtml(x)}`;
    playSegs(el, prev);
    hydrateGen(x);
    const box = el.querySelector(".ak-msgs");
    box.scrollTop = box.scrollHeight;
    const t = el.querySelector("[data-askin]");
    if (t) {
      fit(t);
      if (popin) {
        popin = false;
        t.classList.add("is-popin");
      }
    }
    picker.afterRender(el);
    if (hadFocus) focus();
    log.forEach((m, i) => {
      if (!m.fresh) return;
      m.fresh = false;
      const node = el.querySelector(`.ak-ai[data-i="${i}"] .ak-md`);
      if (node) playIn(node, m, x);
      else m.streaming = false;
    });
    syncThinkTimer();
  }

  function fit(t) {
    t.style.height = "auto";
    t.style.height = `${Math.min(140, t.scrollHeight)}px`;
  }

  function focus() {
    requestAnimationFrame(() => {
      const t = el.querySelector("[data-askin]");
      if (!t) return;
      t.focus();
      t.setSelectionRange(t.value.length, t.value.length);
    });
  }

  // ---------- 考え中（入れ替わる一言） ----------
  function syncThinkTimer() {
    const any = Object.values(logs).some((l) => l.some((m) => m.state === "thinking"));
    if (any && !thinkTimer) thinkTimer = setInterval(swapThink, 1300);
    if (!any && thinkTimer) { clearInterval(thinkTimer); thinkTimer = 0; }
  }
  function swapThink() {
    const x = item();
    if (!x) return;
    logOf(x).forEach((m, i) => {
      if (m.state !== "thinking") return;
      m.ti = (m.ti + 1) % m.states.length;
      const box = el.querySelector(`.ak-ai[data-i="${i}"] .t-think`);
      if (box) swapThinkText(box, m.states[m.ti]);
    });
  }

  // ---------- 答え ----------
  async function playIn(node, m, x) {
    await streamIn(node, { atomic: ATOMIC, slow: SLOW, scroller: el.querySelector(".ak-msgs") });
    m.streaming = false;
    if (openFor(x)) render();
  }

  // 「直したらどう見える？」の絵：ドットがきらめいてから、まるく広がって見える
  function hydrateGen(x) {
    const log = logOf(x);
    el.querySelectorAll(".ak-gen").forEach((g) => {
      const i = Number(g.closest(".ak-ai")?.dataset.i);
      const m = log[i];
      const fields = (g.dataset.fields || "").split("|").filter(Boolean);
      const done = `${IC.ok}<span>Mock · not sent to ${esc(agentName(x))}</span>`;
      g.innerHTML = `<div class="dots">${Array.from({ length: 36 * 27 }, () => `<i style="--d:${Math.round(Math.random() * 1800)}"></i>`).join("")}</div>
        <div class="img"><h5>${esc(g.dataset.title || "")}</h5>${fields.map((f) => `<div class="f${f.startsWith("+") ? " is-new" : ""}">${esc(f.replace(/^\+/, ""))}<span></span></div>`).join("")}${g.dataset.button ? `<div class="b">${esc(g.dataset.button)}</div>` : ""}</div>
        <div class="lab">${m?.revealed ? done : `${matrix("twinkle")}<span>Drawing…</span>`}</div>`;
      if (m?.revealed) g.classList.add("is-revealed");
      else if (m && !m.streaming && !m.revealing) {
        m.revealing = true;
        setTimeout(() => {
          m.revealed = true;
          const g2 = el.querySelector(`.ak-ai[data-i="${i}"] .ak-gen`);
          if (!g2 || item() !== x) return;
          g2.classList.add("is-revealed");
          g2.querySelector(".lab").innerHTML = done;
        }, 2400);
      }
    });
  }

  function thinkStates(x, r) {
    const s = [];
    const pin = r.find((k) => k.kind === "pin");
    if (pin) s.push(`Looking at Pin ${pin.n}`);
    if (r.some((k) => k.kind === "img")) s.push("Looking at the image");
    s.push(`Reading ${data(x).read.split("、").length} sources`, "Checking the details", "Writing an answer");
    return s;
  }

  function answerFor(x, q, r) {
    const a = data(x);
    const hit = a.answers.find(([re]) => new RegExp(re).test(q));
    const body = hit ? hit[1] : "その点も含めて、判断に要る材料を確認しました。ほかに気になることはありますか？";
    const pin = r.find((k) => k.kind === "pin");
    const pre = `${pin ? `Pin ${pin.n} の場所についてですね。` : ""}${r.some((k) => k.kind === "img") ? "画像も見ました。" : ""}`;
    return toMd(pre, body);
  }

  function think(x, m) {
    m.state = "thinking";
    m.states = thinkStates(x, m.refs);
    m.ti = 0;
    const deep = ["High", "Max", "XHigh"].includes(m.model.effort) ? 700 : 0;
    const ms = (1700 + Math.random() * 800 + deep) * (m.fast ? 0.6 : 1);
    setTimeout(() => {
      if (!logs[x.id]?.includes(m)) return; // 会話を消した・案件を片づけた
      m.html = answerFor(x, m.q, m.refs);
      m.state = "done";
      m.streaming = true;
      m.fresh = true;
      if (openFor(x)) render();
      else { m.fresh = false; m.streaming = false; syncThinkTimer(); }
    }, ms);
  }

  function ask(text) {
    const x = item();
    if (!x) return;
    const q = (text || "").trim();
    if (!q && !refs.length) return;
    const r = refs;
    refs = [];
    drafts[x.id] = "";
    onSent?.(r);
    menu = null;
    rec = null;
    const log = logOf(x);
    log.push({ who: "me", text: q, refs: r });
    const m = { who: "ai", q, refs: r, model: { ...picker.model }, fast: picker.fast };
    log.push(m);
    think(x, m);
    render();
  }

  function retry(i) {
    const x = item();
    const m = logOf(x)[i];
    if (!m || m.who !== "ai") return;
    m.model = { ...picker.model };
    m.fast = picker.fast;
    m.html = "";
    m.revealed = m.revealing = false;
    m.shown = false;
    think(x, m);
    render();
  }

  function addRef(r) {
    if (!r) return;
    if (r.kind !== "img" && refs.some((k) => k.kind === r.kind && (r.id ? k.id === r.id : k.label === r.label && k.n === r.n))) return;
    refs.push(r);
  }
  function addImages(files) {
    [...files].filter((f) => f.type.startsWith("image/")).forEach((f) => addRef({ kind: "img", url: URL.createObjectURL(f), name: f.name || "image.png" }));
  }
  function stripAt() {
    const x = item();
    if (x && drafts[x.id]?.endsWith("@")) drafts[x.id] = drafts[x.id].slice(0, -1);
  }

  // 相談の結論を、返答の欄に入れる（下書きのある案件は、下書きを書きかえる）
  function useAsReply() {
    const x = item();
    if (!x) return;
    const a = data(x);
    onPromote(a.promote, !!a.toDraft);
  }

  // ---------- 聞き取り（入力欄の形は変えない） ----------
  function startRec({ hold = false } = {}) {
    if (rec || !item()) return;
    rec = { hold };
    menu = null;
    render();
  }
  function stopRec(insert = true) {
    if (!rec) return;
    rec = null;
    const x = item();
    if (insert && x) {
      const heard = data(x).chips[0] || "";
      drafts[x.id] = drafts[x.id] ? `${drafts[x.id].trimEnd()} ${heard}` : heard;
      popin = true;
    }
    render();
    focus();
  }

  // ---------- 操作 ----------
  el.addEventListener("click", (e) => {
    const t = e.target;
    const x = item();
    if (!x) return;
    if (t.closest("[data-ak-new]")) {
      delete logs[x.id];
      refs = [];
      drafts[x.id] = "";
      onReset?.(x.id);
      render();
      return focus();
    }
    const ch = t.closest("[data-ak-chip]");
    if (ch) return ask(ch.textContent);
    if (t.closest("[data-ak-send]")) return ask(drafts[x.id]);
    if (t.closest("[data-ak-mic]")) return rec ? stopRec(true) : startRec();
    if (t.closest("[data-ak-attach]")) { menu = menu === "tray" ? null : "tray"; return render(); }
    if (t.closest("[data-ak-model]")) {
      menu = menu === "model" ? null : "model";
      picker.open();
      return render();
    }
    if (picker.click(t, menu === "model")) return render();
    const ar = t.closest("[data-ak-addref]");
    if (ar) { addRef(opts[Number(ar.dataset.akAddref)]); stripAt(); menu = null; render(); return focus(); }
    if (t.closest("[data-ak-image]")) { menu = null; render(); return el.querySelector("[data-ak-file]")?.click(); }
    const ur = t.closest("[data-ak-unref]");
    if (ur) { const [r] = refs.splice(Number(ur.dataset.akUnref), 1); if (r) onUnref?.(r); return render(); }
    const fl = t.closest("[data-ak-flash]");
    if (fl) return onFlashPin?.(fl.dataset.akFlash);
    const cp = t.closest("[data-ak-copy]");
    if (cp) {
      const md = el.querySelector(`.ak-ai[data-i="${cp.dataset.akCopy}"] .ak-md`);
      navigator.clipboard?.writeText(md?.innerText || "").catch(() => {});
      cp.innerHTML = IC.ok;
      setTimeout(() => { cp.innerHTML = IC.copy; }, 1200);
      return;
    }
    const rt = t.closest("[data-ak-retry]");
    if (rt) return retry(Number(rt.dataset.akRetry));
    if (t.closest("[data-ak-use]")) return useAsReply();
    if (menu && !t.closest(".ak-tray, .ak-pop")) { menu = null; render(); }
  });

  // 外を押したら、メニューを閉じる（押したボタンが描き直しで消えていても、通り道で判断する）
  document.addEventListener("click", (e) => {
    if (menu && !e.composedPath().includes(el)) { menu = null; render(); }
  });

  // モデルのポップアップを開いているとき：⌘1〜3 で一覧の上から選ぶ
  document.addEventListener("keydown", (e) => {
    if (menu === "model") pickByNumber(e, el);
  });

  el.addEventListener("input", (e) => {
    const t = e.target;
    const x = item();
    if (!x) return;
    if (t.matches("[data-askin]")) {
      drafts[x.id] = t.value;
      fit(t);
      const s = el.querySelector("[data-ak-send]");
      if (s) s.disabled = !t.value.trim() && !refs.length;
      if (e.inputType === "insertText" && e.data === "@") { menu = "tray"; render(); }
      return;
    }
    picker.input(t, el);
  });

  bindMotionCleanup(el);

  el.addEventListener("change", (e) => {
    if (!e.target.matches("[data-ak-file]")) return;
    addImages(e.target.files);
    render();
    focus();
  });

  el.addEventListener("paste", (e) => {
    if (!e.target.matches?.("[data-askin]")) return;
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    addImages(files);
    render();
    focus();
  });

  el.addEventListener("dragover", (e) => {
    const c = e.target.closest?.("[data-ak-comp]");
    if (!c) return;
    e.preventDefault();
    c.classList.add("is-drag");
  });
  el.addEventListener("dragleave", (e) => e.target.closest?.("[data-ak-comp]")?.classList.remove("is-drag"));
  el.addEventListener("drop", (e) => {
    const c = e.target.closest?.("[data-ak-comp]");
    if (!c) return;
    e.preventDefault();
    addImages(e.dataTransfer.files);
    render();
    focus();
  });

  el.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const t = e.target;
    if (t.matches("[data-ak-mq]") && e.key === "Escape") { e.preventDefault(); menu = null; render(); focus(); return; }
    if (!t.matches("[data-askin]")) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (rec) stopRec(false);
      else if (menu) { menu = null; render(); }
      else onClose();
    } else if (isSendKey(e)) {
      e.preventDefault();
      ask(t.value);
    }
  });

  return {
    render,
    ask,
    focus,
    startRec,
    stopRec,
    isRecording: () => !!rec,
    isHolding: () => !!rec?.hold,
    addRef(r) { syncItem(); addRef(r); },
    clearRefs() { refs = []; menu = null; },
    // ピンを消して番号を詰めたとき、まだ送っていないチップの番号を合わせる
    setPinNumbers(map) {
      [refs, ...Object.values(refsBy)].forEach((L) => L.forEach((r) => { if (r.kind === "pin" && map.has(r.id)) r.n = map.get(r.id); }));
      render();
    },
    forget(id) { delete logs[id]; delete drafts[id]; delete refsBy[id]; if (lastId === id) refs = []; },
    closeMenu() {
      if (!menu) return false;
      menu = null;
      render();
      return true;
    }
  };
}
