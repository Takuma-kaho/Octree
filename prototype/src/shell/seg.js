// 切り替えのタブ（Standard / Fast など）：選んだところへ、下じきが滑って動く
// - 切り替えの入れ物に data-seg="名前" をつけ、選んでいるボタンに .is-on をつける
// - 縦に並ぶものは data-axis="y"。data-inset="8" で、端から少し内側に寄せる
// - 描き直す前に captureSegs で位置を覚え、描き直した後に playSegs を呼ぶと、前の位置から滑る
export function captureSegs(root) {
  const prev = new Map();
  root.querySelectorAll("[data-seg]").forEach((s) => {
    const t = s.querySelector(":scope > .seg-thumb");
    if (t?.dataset.pos) prev.set(s.dataset.seg, t.dataset.pos);
  });
  return prev;
}

export function playSegs(root, prev = new Map()) {
  root.querySelectorAll("[data-seg]").forEach((s) => {
    let t = s.querySelector(":scope > .seg-thumb");
    if (!t) {
      t = document.createElement("span");
      t.className = "seg-thumb";
      t.setAttribute("aria-hidden", "true");
      s.prepend(t);
    }
    const on = s.querySelector(":scope > .is-on");
    if (!on || !on.offsetWidth) {
      t.style.opacity = "0";
      return;
    }
    const y = s.dataset.axis === "y";
    const inset = Number(s.dataset.inset || 0);
    const pos = y ? [on.offsetTop + inset, on.offsetHeight - inset * 2] : [on.offsetLeft + inset, on.offsetWidth - inset * 2];
    const to = pos.join(",");
    const from = prev.get(s.dataset.seg);
    const put = ([a, b]) => {
      t.style[y ? "top" : "left"] = `${a}px`;
      t.style[y ? "height" : "width"] = `${b}px`;
    };
    t.style.opacity = "1";
    if (from && from !== to) {
      t.style.transition = "none";
      put(from.split(",").map(Number));
      void t.offsetWidth;
      t.style.transition = "";
    }
    put(pos);
    t.dataset.pos = to;
  });
}
