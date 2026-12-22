// 外へ送るものを、どこまで任せるか（docs の「任せる範囲」）
// - はじめはどれも「Ask me first」。変えられるのは人だけ。下書きの「送る」の横か、設定の Apps で変える
// - 相手ごと（届いたものへの返信）か、アプリごと（自分から出すもの。X の投稿、GitHub のマージ）に持つ
// - 任せた相手から次が届くと：30秒待って送る（その間は取り消せる）か、すぐ送って Done に残す
import { ITEMS } from "../data/demo.js";
import { DETAILS } from "../data/demo-detail.js";
import { DELEGATED } from "../data/demo-settings.js";
import { esc, ic, IC } from "./agent-ui.js";

export const SEND_LEVELS = [
  ["ask", "Ask me first", ic('<circle cx="8" cy="8" r="5.6"/><path d="M5.6 8.2 7.3 9.9 10.5 6.3"/>'), "Waits in To decide"],
  ["grace", "Send after 30s", ic('<circle cx="8" cy="8" r="5.6"/><path d="M8 4.8V8l2.2 1.4"/>'), "You can undo until then"],
  ["direct", "Send right away", IC.send, "Only shows up in Done"]
];
const same = (src, who) => (d) => d.src === src && d.who === who;
export const sendLevel = (src, who) => DELEGATED.find(same(src, who))?.level || "ask";
export function setSendLevel(src, who, level, kind = "Replies") {
  const i = DELEGATED.findIndex(same(src, who));
  if (level === "ask") { if (i >= 0) DELEGATED.splice(i, 1); }
  else if (i >= 0) DELEGATED[i].level = level;
  else DELEGATED.push({ src, who, level, kind });
}
// 直さずに送った回数。これだけ続いたら、任せるのをすすめる（橙の点）
const SENT_AS_IS = { "gmail|佐藤 美咲": 5 };
// 直して送ったら、数えなおす
export const countSent = (src, who, same) => { const k = `${src}|${who}`; SENT_AS_IS[k] = same ? (SENT_AS_IS[k] || 0) + 1 : 0; };
export const suggestLevel = (src, who) => ((SENT_AS_IS[`${src}|${who}`] || 0) >= 5 && sendLevel(src, who) === "ask" ? "grace" : null);

export function sendMenu(src, who, cls = "") {
  const cur = sendLevel(src, who), rec = suggestLevel(src, who);
  return `<div class="ak-menu is-right is-up snd-menu ${cls}" role="menu"><h5>Next replies to ${esc(who)}</h5>${SEND_LEVELS.map(([k, n, i, d]) => `<button type="button" class="ak-mi" role="menuitemradio" aria-checked="${cur === k}" data-sendset="${k}">${i}<span class="tx">${n}<small>${k === rec ? `Last ${SENT_AS_IS[`${src}|${who}`]} went out unchanged` : d}</small></span>${k === rec ? '<span class="snd-rec" aria-label="Recommended"></span>' : ""}${cur === k ? '<span class="chk">✓</span>' : ""}</button>`).join("")}</div>`;
}
export function sendChip(src, who, open) {
  const L = SEND_LEVELS.find((l) => l[0] === sendLevel(src, who));
  return `<button type="button" class="snd-chip${open ? " is-on" : ""}" data-sendlv aria-haspopup="menu" aria-expanded="${!!open}">${L[2]}<span>${L[1]}</span>${IC.chev}${suggestLevel(src, who) ? '<i class="snd-rec"></i>' : ""}</button>`;
}

// ---------- 任せた相手から、次が届いたとき（デモ） ----------
const NEXT = [
  { title: "写真をもう1枚送りました", text: "さっきの写真に加えて、テラス席の写真も1枚送ります。使えそうならお願いします。", reply: "佐藤さん、追加の写真も受け取りました。トップの2枚目に入れて、あわせて確認用のリンクをお送りします。" },
  { title: "リンク、見ました", text: "とてもきれいです！文字だけ少し大きくできますか？", reply: "佐藤さん、ありがとうございます。文字をひとまわり大きくして、もう一度リンクをお送りします。" }
];
export function initSending({ layer, onChange, onOpen }) {
  let n = 0, run = null;
  const add = (x) => { ITEMS.push(x); onChange(); };
  // 送信待ちの知らせ。ほかの知らせに置きかわったら、空いたときに残り時間から出し直す
  function draw() {
    const gone = 30 - (run.end - Date.now()) / 1000;
    layer.innerHTML = `<div class="itm-toast snd-toast"><b>${esc(run.x.who)}</b><p>${esc(run.x.draft)}</p><div class="tr"><span>Sending in <span data-sendin></span></span><span class="grow"></span><button type="button" data-sendopen><kbd>O</kbd>Open</button><button type="button" data-sendundo><kbd>Z</kbd>Undo</button></div><span class="line" style="animation-delay:-${gone.toFixed(1)}s"></span></div>`;
    tick();
  }
  function tick() {
    const s = Math.ceil((run.end - Date.now()) / 1000);
    if (s <= 0) return finish("done");
    if (!layer.firstElementChild) return draw();
    const t = layer.querySelector("[data-sendin]");
    if (t) t.textContent = `0:${String(s).padStart(2, "0")}`;
  }
  function finish(state) {
    if (!run) return;
    clearInterval(run.timer);
    const x = run.x;
    run = null;
    if (layer.querySelector(".snd-toast")) layer.innerHTML = "";
    Object.assign(x, state === "done" ? { state: "done", ai: "Replied for you", result: "Replied for you", reply: x.draft } : { state: "decide", ai: "返信の下書きあり", unread: true });
    onChange();
    if (state === "open") onOpen(x.id);
  }
  function arrive(who = "佐藤 美咲", src = "gmail") {
    finish("done");
    const m = NEXT[n % NEXT.length], id = `S${String(++n).padStart(2, "0")}`, lv = sendLevel(src, who);
    DETAILS[id] = { reason: "reply", turns: [{ person: who, initial: "佐", color: "#C98A5B", sub: "misaki@minato-cafe.jp", text: m.text }], draft: { to: who, send: "Send to 佐藤", text: m.reply }, opts: [["Send email", `Sent to ${who}`, "done"], ["Write it myself", "", "decide"]], ask: DETAILS.D04.ask };
    const x = { id, src, who, proj: "cafe", title: m.title, pri: "high", min: 0, draft: m.reply };
    if (lv === "ask") return add({ ...x, state: "decide", ai: "返信の下書きあり", unread: true });
    if (lv === "direct") return add({ ...x, state: "done", ai: "Replied for you", result: "Replied for you", reply: m.reply });
    add({ ...x, state: "wait" });
    run = { x: ITEMS.at(-1), end: Date.now() + 30000 };
    draw();
    run.timer = setInterval(tick, 250);
  }
  layer.addEventListener("click", (e) => {
    if (e.target.closest("[data-sendundo]")) { e.stopPropagation(); finish("decide"); }
    else if (e.target.closest("[data-sendopen]")) { e.stopPropagation(); finish("open"); }
  });
  document.addEventListener("keydown", (e) => {
    if (!run || !layer.querySelector(".snd-toast") || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.target.closest?.("input, textarea, [contenteditable]")) return;
    const k = e.key.toLowerCase();
    if (k === "z" || k === "o") { e.preventDefault(); e.stopImmediatePropagation(); finish(k === "z" ? "decide" : "open"); }
  }, true);
  // 任せた相手に返事を送ったら、少しして次のメールが届く（1回だけ）
  let shown = false;
  function sent(x) {
    if (shown || x.src !== "gmail" || sendLevel(x.src, x.who) === "ask") return;
    shown = true;
    setTimeout(() => arrive(x.who, x.src), 6000);
  }
  return { arrive, sent };
}
