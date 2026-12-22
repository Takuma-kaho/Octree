// 列のあいだのつまみ（引っぱって幅を変える）。左サイドバーと同じさわり心地にする
// - 引っぱっている間は、1コマに1回だけ onMove を呼ぶ
// - どこにいてもカーソルを col-resize にして、文字を選ばせない
// - ダブルクリックで onReset、矢印キーなどは onKey（扱ったら true を返す）
type Drag<S> = S & { id: number; startX: number };
// S：引っぱりはじめに onStart が返して、onMove で書きかえていくもの
export interface SashOptions<S extends object> {
  onStart: (e: PointerEvent) => S;
  onMove: (x: number, drag: Drag<S>) => void;
  onEnd?: (drag: Drag<S>) => void;
  onReset?: () => void;
  onKey?: (e: KeyboardEvent) => boolean;
}
export function bindSash<S extends object>(
  el: HTMLElement,
  { onStart, onMove, onEnd, onReset, onKey }: SashOptions<S>
): { isDragging: () => boolean } {
  let drag: Drag<S> | null = null;
  let frame = 0;
  let lastX = 0;

  const flush = (): void => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (drag) onMove(lastX, drag);
  };

  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    lastX = e.clientX;
    drag = { id: e.pointerId, startX: e.clientX, ...onStart(e) };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // つかめなくても、document で動きを追える
    }
    document.documentElement.classList.add("is-col-resizing");
    el.classList.add("is-resizing");
  });

  document.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    lastX = e.clientX;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (drag) onMove(lastX, drag);
    });
  });

  const end = (e?: PointerEvent): void => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    flush();
    if (el.hasPointerCapture(drag.id)) el.releasePointerCapture(drag.id);
    const d = drag;
    drag = null;
    document.documentElement.classList.remove("is-col-resizing");
    el.classList.remove("is-resizing");
    onEnd?.(d);
  };
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
  window.addEventListener("blur", () => end());

  if (onReset) el.addEventListener("dblclick", onReset);
  if (onKey) {
    el.addEventListener("keydown", (e) => {
      if (onKey(e)) {
        // 案件の画面のキー（↵ で決める など）に届かないようにする
        e.preventDefault();
        e.stopPropagation();
      }
    });
  }

  return { isDragging: () => !!drag };
}

// 幅を覚えておく（保存できなくても、いまの操作は続ける）
export function readWidth(
  key: string,
  { DEFAULT, MIN, MAX }: { DEFAULT: number; MIN: number; MAX: number }
): number {
  let v: number;
  try {
    v = Number(localStorage.getItem(key));
  } catch {
    v = NaN;
  }
  return Number.isFinite(v) && v > 0 ? Math.round(Math.min(MAX, Math.max(MIN, v))) : DEFAULT;
}
export function writeWidth(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // 何もしない
  }
}
