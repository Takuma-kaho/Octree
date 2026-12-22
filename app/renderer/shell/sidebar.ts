// 左サイドバー：幅を変える、格納する、引っぱりすぎたら自動で閉じる
export const SIDEBAR = {
  DEFAULT: 272,
  MIN: 210,
  MAX: 420,
  CLOSE_DRAG: 110, // 最小幅からさらにこれだけ左へ引くと閉じる。閉じたあと右へこれだけ引くと開く
  STEP: 10, // 矢印キー1回で変わる幅
  ANIMATE_MS: 240
};

const KEY_WIDTH = "octree.sidebar-width.v1";
const KEY_OPEN = "octree.sidebar-open.v1";

const clamp = (v: number): number =>
  Number.isFinite(v) ? Math.round(Math.min(SIDEBAR.MAX, Math.max(SIDEBAR.MIN, v))) : SIDEBAR.DEFAULT;

function read(key: string, fallback: string): string {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

function write(key: string, value: string | number | boolean): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // 保存できなくても、いまの画面の操作は続ける
  }
}

// root：幅と開け閉めの印を付ける要素（上の帯とサイドバーの両方を含む .app）
export interface SidebarOptions {
  root: HTMLElement;
  sidebar: HTMLElement;
  handle: HTMLElement;
  edge: HTMLElement;
  toggle: HTMLElement;
}
// closed：閉じた状態から引いている
type DragMode = "split" | "closed";
export function initSidebar({ root, sidebar, handle, edge, toggle }: SidebarOptions): void {
  const shell = root;
  let width = clamp(Number(read(KEY_WIDTH, String(SIDEBAR.DEFAULT))));
  let open = read(KEY_OPEN, "true") !== "false";
  let drag: { el: HTMLElement; id: number; startX: number; startWidth: number; mode: DragMode } | null = null;
  let frame = 0;
  let pending: number | undefined;
  let animTimer = 0;

  const animate = (): void => {
    shell.classList.add("is-animating");
    clearTimeout(animTimer);
    animTimer = window.setTimeout(() => shell.classList.remove("is-animating"), SIDEBAR.ANIMATE_MS);
  };

  function applyWidth(): void {
    shell.style.setProperty("--sidebar-w", `${width}px`);
    handle.setAttribute("aria-valuenow", String(width));
  }

  function applyOpen(): void {
    shell.classList.toggle("is-collapsed", !open);
    // 引っぱっている途中は、つまみを持ったままにする
    sidebar.inert = !open && !drag;
    sidebar.setAttribute("aria-hidden", String(!open));
    edge.hidden = open && !drag;
    const label = open ? "Close sidebar" : "Open sidebar";
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
  }

  function setOpen(next: boolean): void {
    if (open === next) return;
    open = next;
    write(KEY_OPEN, open);
    animate();
    applyOpen();
  }

  function setWidth(next: number, { smooth = false }: { smooth?: boolean } = {}): void {
    width = clamp(next);
    if (smooth) animate();
    applyWidth();
    write(KEY_WIDTH, width);
  }

  // 引っぱっている間は、1コマに1回だけ幅を変える
  function queueWidth(next: number): void {
    pending = clamp(next);
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (pending === undefined) return;
      width = pending;
      pending = undefined;
      applyWidth();
    });
  }

  function flushWidth(): void {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (pending !== undefined) {
      width = pending;
      pending = undefined;
      applyWidth();
    }
  }

  function startDrag(event: PointerEvent, el: HTMLElement, mode: DragMode): void {
    if (event.button !== 0) return;
    event.preventDefault();
    drag = {
      el,
      id: event.pointerId,
      startX: event.clientX,
      startWidth: mode === "closed" ? SIDEBAR.MIN : width,
      mode
    };
    el.setPointerCapture(event.pointerId);
    document.documentElement.classList.add("is-col-resizing");
    handle.classList.add("is-resizing");
    edge.classList.add("is-resizing");
  }

  function onMove(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.id) return;

    if (drag.mode === "closed") {
      // 閉じた状態から、右へ十分に引いたら開く
      if (event.clientX - drag.startX < SIDEBAR.CLOSE_DRAG) return;
      drag.mode = "split";
      drag.startWidth = SIDEBAR.MIN;
      drag.startX = event.clientX;
      width = SIDEBAR.MIN;
      applyWidth();
      setOpen(true);
      return;
    }

    const next = drag.startWidth + event.clientX - drag.startX;
    if (next < SIDEBAR.MIN - SIDEBAR.CLOSE_DRAG) {
      // 最小幅を越えて引っぱりすぎたら閉じる（そのまま右へ戻せば、また開く）
      drag.mode = "closed";
      drag.startX = event.clientX;
      drag.startWidth = SIDEBAR.MIN;
      setOpen(false);
      return;
    }
    queueWidth(next);
  }

  function endDrag(event?: PointerEvent): void {
    if (!drag || (event && event.pointerId !== drag.id)) return;
    if (drag.el.hasPointerCapture(drag.id)) drag.el.releasePointerCapture(drag.id);
    drag = null;
    flushWidth();
    write(KEY_WIDTH, width);
    document.documentElement.classList.remove("is-col-resizing");
    handle.classList.remove("is-resizing");
    edge.classList.remove("is-resizing");
    applyOpen();
  }

  handle.addEventListener("pointerdown", (e) => startDrag(e, handle, "split"));
  edge.addEventListener("pointerdown", (e) => startDrag(e, edge, "closed"));
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerup", endDrag);
  document.addEventListener("pointercancel", endDrag);
  window.addEventListener("blur", () => endDrag());

  handle.addEventListener("dblclick", () => setWidth(SIDEBAR.DEFAULT, { smooth: true }));

  handle.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      const next = width - SIDEBAR.STEP;
      if (next < SIDEBAR.MIN) setOpen(false);
      else setWidth(next);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setWidth(width + SIDEBAR.STEP);
    } else if (e.key === "Home") {
      e.preventDefault();
      setWidth(SIDEBAR.MIN, { smooth: true });
    } else if (e.key === "End") {
      e.preventDefault();
      setWidth(SIDEBAR.MAX, { smooth: true });
    }
  });

  edge.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "ArrowRight") {
      e.preventDefault();
      setOpen(true);
      handle.focus();
    }
  });

  toggle.addEventListener("click", () => setOpen(!open));

  handle.setAttribute("aria-valuemin", String(SIDEBAR.MIN));
  handle.setAttribute("aria-valuemax", String(SIDEBAR.MAX));
  applyWidth();
  applyOpen();
}
