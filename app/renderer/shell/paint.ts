// 描く・描き直す
// - paint：ユーザーが何かしたとき。中身を入れ替えるので、出るときの動きも付く
// - repaint：裏からできごとが届いたとき。前に描いたものとくらべて、変わったところだけを直す
//   （開いているメニュー、入力中の文、選んだ文字、スクロールの位置、動きの途中を壊さない）
// 部品は描いたあとに自分で印を付けたり、訳したりするので、いまの画面とではなく「前に描いた HTML」とくらべる
const drawn = new WeakMap<Element, string>();

// 出たときの1回だけの動きの印。途中で外すと、動きが切れて見える
const ENTER = new Set(["is-new", "is-in", "is-entering"]);

const parse = (html: string): DocumentFragment => {
  const t = document.createElement("template");
  t.innerHTML = html;
  return t.content;
};

export function paint(el: Element, html: string): void {
  drawn.set(el, html);
  el.innerHTML = html;
}

export function repaint(el: Element, html: string): void {
  const before = drawn.get(el);
  if (before === html) return;
  if (before === undefined) return paint(el, html);
  drawn.set(el, html);
  children(el, parse(before), parse(html));
}

function children(live: Node, a: Node, b: Node): void {
  const was = [...a.childNodes],
    next = [...b.childNodes],
    now = [...live.childNodes];
  // 部品があとから中身を足している（切り替えの下じきなど）。場所を合わせられないので、丸ごと入れ替える
  if (now.length !== was.length) {
    if (live instanceof Element) live.replaceChildren(...next.map((n) => document.importNode(n, true)));
    return;
  }
  // 前と後ろの、変わっていないところを飛ばす
  let head = 0;
  while (head < was.length && head < next.length && was[head]?.isEqualNode(next[head] ?? null)) head++;
  let tail = 0;
  while (
    tail < was.length - head &&
    tail < next.length - head &&
    was[was.length - 1 - tail]?.isEqualNode(next[next.length - 1 - tail] ?? null)
  )
    tail++;
  const after = now[was.length - tail] ?? null;
  for (let i = head; i < Math.max(was.length, next.length) - tail; i++) {
    const l = i < was.length - tail ? now[i] : undefined,
      w = i < was.length - tail ? was[i] : undefined,
      n = i < next.length - tail ? next[i] : undefined;
    if (l && w && n) node(l, w, n);
    else if (n) live.insertBefore(document.importNode(n, true), after);
    else if (l) live.removeChild(l);
  }
}

// 別のもの（ちがう案件の行など）は、使い回さずに入れ替える
const same = (a: Element, b: Element): boolean =>
  a.nodeName === b.nodeName && a.getAttribute("data-key") === b.getAttribute("data-key");

function node(live: Node, a: Node, b: Node): void {
  if (a.isEqualNode(b)) return;
  if (live instanceof Element && a instanceof Element && b instanceof Element && same(a, b)) {
    // 書いている途中の文は、書いている人のもの
    if (live === document.activeElement && live instanceof HTMLElement && live.isContentEditable) return;
    attributes(live, a, b);
    children(live, a, b);
    // 書きはじめた欄の文は、中の文字を直しても変わらない。覚えている文と、見えている文をそろえる
    if (live instanceof HTMLTextAreaElement) fillField(live, b.textContent);
  } else if (live instanceof Text && a instanceof Text && b instanceof Text) live.data = b.data;
  else live.parentNode?.replaceChild(document.importNode(b, true), live);
}

function attributes(live: Element, a: Element, b: Element): void {
  for (const name of new Set([...a.getAttributeNames(), ...b.getAttributeNames()])) {
    const from = a.getAttribute(name),
      to = b.getAttribute(name);
    if (from === to) continue;
    if (name === "class") {
      // 部品があとから付けた印は残す
      const keep = new Set((to ?? "").split(/\s+/));
      a.classList.forEach((c) => !keep.has(c) && !ENTER.has(c) && live.classList.remove(c));
      b.classList.forEach((c) => live.classList.add(c));
    } else if (to === null) live.removeAttribute(name);
    else live.setAttribute(name, to);
    if (name === "value" && live instanceof HTMLInputElement && live !== document.activeElement)
      live.value = to ?? "";
  }
}

// 描き直しても、入力していた欄とカーソルの位置を戻す
export function keepFocus(root: HTMLElement, draw: () => void): void {
  const at = document.activeElement;
  const mark =
    at instanceof HTMLElement && root.contains(at)
      ? [...at.attributes].find((x) => x.name.startsWith("data-"))
      : undefined;
  const field = at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement ? at : null;
  const range = field && /^(text|password|search|textarea)$/.test(field.type) ? field.selectionStart : null;
  const end = range === null ? null : (field?.selectionEnd ?? null);
  draw();
  if (!mark || !at || at.isConnected) return;
  const next = root.querySelector<HTMLElement>(`[${mark.name}="${CSS.escape(mark.value)}"]`);
  next?.focus({ preventScroll: true });
  if (range !== null && (next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement))
    next.setSelectionRange(range, end);
}

// 欄に出ている文を、覚えている文に合わせる。書きかえても、カーソルは後ろの文字の前に残す
export function fillField(t: HTMLInputElement | HTMLTextAreaElement | null | undefined, text: string): void {
  if (!t || t.value === text) return;
  const after = t.value.length - (t.selectionEnd ?? t.value.length);
  t.value = text;
  const at = Math.max(0, text.length - after);
  if (t === document.activeElement) t.setSelectionRange(at, at);
}

// 日本語の変換中は、入力欄を触らない。確定してから描き直す
let composing: Element | null = null;
const later = new Set<() => void>();
export function whenTyped(draw: () => void): void {
  if (composing?.isConnected) later.add(draw);
  else draw();
}
// 変換が終わるまで待つ。終わっていれば、すぐに続ける
export const typed = (): Promise<void> => new Promise((done) => whenTyped(done));
if (typeof document !== "undefined") {
  const ended = (): void => {
    composing = null;
    gone.disconnect();
    // 確定した文を、画面が受け取ってから
    setTimeout(() => {
      if (composing) return;
      const list = [...later];
      later.clear();
      list.forEach((draw) => draw());
    });
  };
  // 変換中の欄がなくなると、終わりの知らせは届かない。待っている描き直しが、ずっと残らないように見張る
  const gone = new MutationObserver(() => composing?.isConnected || ended());
  document.addEventListener(
    "compositionstart",
    (e) => {
      composing = e.target instanceof Element ? e.target : null;
      gone.observe(document, { childList: true, subtree: true });
    },
    true
  );
  document.addEventListener("compositionend", ended, true);
}
