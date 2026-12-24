import type { Pin } from "@shared/model/item";

// 枠から来たものは信用しない。決めた形と大きさのときだけ使う（zod は画面に入れない。内部設計書 3-2）
const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
const between = (v: unknown, low: number, high: number): v is number =>
  typeof v === "number" && v >= low && v <= high;
function anchor(value: unknown) {
  const { route, tag, text, fx, fy } = fields(value);
  if (
    !Array.isArray(route) ||
    route.length > 32 ||
    !route.every((n) => Number.isInteger(n) && between(n, 0, 100000)) ||
    typeof tag !== "string" ||
    !/^[a-zA-Z][\w-]{0,31}$/.test(tag) ||
    typeof text !== "string" ||
    text.length > 80 ||
    !between(fx, 0, 1) ||
    !between(fy, 0, 1)
  )
    return null;
  return { route: route as number[], tag, text, fx, fy };
}
function position(value: unknown) {
  const { x, y } = fields(value);
  return between(x, -100, 100) && between(y, -100, 100) ? { x, y } : null;
}

// この枠だけに一度使える返信口を渡す。枠からの一方的な通知は受けない。
function query(frame: HTMLIFrameElement, request: object): Promise<unknown> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const src = frame.src;
    const timeout = setTimeout(() => finish(null), 500);
    function finish(data: unknown) {
      clearTimeout(timeout);
      port1.close();
      resolve(frame.isConnected && frame.src === src ? data : null);
    }
    port1.onmessage = (event: MessageEvent<unknown>) => finish(event.data);
    frame.contentWindow?.postMessage(request, "*", [port2]);
  });
}
export async function locate(frame: HTMLIFrameElement, x: number, y: number) {
  const found = anchor(await query(frame, { x, y }));
  if (!found) return { path: "", fx: 0, fy: 0 };
  const { route, tag, text, fx, fy } = found;
  return { path: route.join("/") + "|" + tag + "|" + text.replace(/\s+/g, " "), fx, fy };
}

export function follow(frame: HTMLIFrameElement, pin: HTMLElement, p: Pin) {
  const route = p.path.split("|")[0];
  if (!p.path.includes("|") || (route && !/^\d{1,6}(?:\/\d{1,6}){0,31}$/.test(route))) return;
  const path = route ? route.split("/").map(Number) : [];
  // 中のスクロールやレイアウト変更も、ピンが見えている間だけ追う。
  async function move() {
    if (!frame.isConnected || !pin.isConnected) return;
    if (frame.clientWidth) {
      const place = position(await query(frame, { path, fx: p.fx, fy: p.fy }));
      if (place) {
        const { x, y } = place;
        pin.hidden = x < 0 || x > 1 || y < 0 || y > 1;
        pin.style.left = x * 100 + "%";
        pin.style.top = y * 100 + "%";
      }
    }
    setTimeout(() => void move(), 150);
  }
  void move();
}
