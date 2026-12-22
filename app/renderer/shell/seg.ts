// 切り替えのタブ（Standard / Fast など）：選んだところへ、下じきが滑って動く
// - 切り替えの入れ物に data-seg="名前" をつけ、選んでいるボタンに .is-on をつける
// - 縦に並ぶものは data-axis="y"。data-inset="8" で、端から少し内側に寄せる
// - 描き直す前に captureSegs で位置を覚え、描き直した後に playSegs を呼ぶと、前の位置から滑る
// 下じきの前の位置（切り替えの名前 → 「位置,大きさ」）
export type SegPositions = Map<string | undefined, string>;
export function captureSegs(root: ParentNode): SegPositions {
  const prev: SegPositions = new Map();
  root.querySelectorAll<HTMLElement>("[data-seg]").forEach((s) => {
    const t = s.querySelector<HTMLElement>(":scope > .seg-thumb");
    if (t?.dataset.pos) prev.set(s.dataset.seg, t.dataset.pos);
  });
  return prev;
}

export function playSegs(root: ParentNode, prev: SegPositions = new Map()): void {
  root.querySelectorAll<HTMLElement>("[data-seg]").forEach((s) => {
    let t = s.querySelector<HTMLElement>(":scope > .seg-thumb");
    if (!t) {
      t = document.createElement("span");
      t.className = "seg-thumb";
      t.setAttribute("aria-hidden", "true");
      s.prepend(t);
    }
    const on = s.querySelector<HTMLElement>(":scope > .is-on");
    if (!on || !on.offsetWidth) {
      t.style.opacity = "0";
      return;
    }
    const y = s.dataset.axis === "y";
    const inset = Number(s.dataset.inset || 0);
    const measure = (): [number, number] =>
      y
        ? [on.offsetTop + inset, on.offsetHeight - inset * 2]
        : [on.offsetLeft + inset, on.offsetWidth - inset * 2];
    const pos = measure();
    const to = pos.join(",");
    const from = prev.get(s.dataset.seg);
    const put = ([a, b]: [number, number]): void => {
      t.style[y ? "top" : "left"] = `${a}px`;
      t.style[y ? "height" : "width"] = `${b}px`;
    };
    t.style.opacity = "1";
    if (from && from !== to) {
      t.style.transition = "none";
      const [a = 0, b = 0] = from.split(",").map(Number);
      put([a, b]);
      void t.offsetWidth;
      t.style.transition = "";
    }
    put(pos);
    t.dataset.pos = to;
    // 英語で描いてから訳すので、文字の幅が変わる。訳したあとにもう一度合わせる
    requestAnimationFrame(() => {
      if (!on.isConnected || !on.classList.contains("is-on") || !on.offsetWidth) return;
      const p2 = measure();
      if (p2.join(",") === t.dataset.pos) return;
      put(p2);
      t.dataset.pos = p2.join(",");
    });
  });
}

// オン・オフのスイッチ：描き直しで部品が入れ替わるので、前の位置から滑らせる
export type SwitchStates = Map<string | undefined, boolean>;
export function captureSwitches(root: ParentNode): SwitchStates {
  const prev: SwitchStates = new Map();
  root
    .querySelectorAll<HTMLElement>('[role="switch"]')
    .forEach((b) => prev.set(b.dataset.stSw, b.classList.contains("is-on")));
  return prev;
}
export function playSwitches(root: ParentNode, prev: SwitchStates): void {
  root.querySelectorAll<HTMLElement>('[role="switch"]').forEach((b) => {
    const was = prev.get(b.dataset.stSw),
      on = b.classList.contains("is-on");
    if (was === undefined || was === on) return;
    // 前の位置に置くあいだは、動きを切る（切らないと、置く動きと打ち消し合って滑らない）
    b.classList.add("is-still");
    b.classList.toggle("is-on", was);
    void b.offsetWidth;
    b.classList.remove("is-still");
    b.classList.toggle("is-on", on);
  });
}
