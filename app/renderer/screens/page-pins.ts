import { z } from "zod";
import type { Pin } from "@shared/model/item";

const ratio = z.number().min(0).max(1);
const anchor = z.strictObject({
  route: z.array(z.number().int().min(0).max(100000)).max(32),
  tag: z.string().regex(/^[a-zA-Z][\w-]{0,31}$/),
  text: z.string().max(80),
  fx: ratio,
  fy: ratio
});
const position = z.strictObject({ x: z.number().min(-100).max(100), y: z.number().min(-100).max(100) });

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
  const result = anchor.safeParse(await query(frame, { x, y }));
  if (!result.success) return { path: "", fx: 0, fy: 0 };
  const { route, tag, text, fx, fy } = result.data;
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
      const result = position.safeParse(await query(frame, { path, fx: p.fx, fy: p.fy }));
      if (result.success) {
        const { x, y } = result.data;
        pin.hidden = x < 0 || x > 1 || y < 0 || y > 1;
        pin.style.left = x * 100 + "%";
        pin.style.top = y * 100 + "%";
      }
    }
    setTimeout(() => void move(), 150);
  }
  void move();
}
