import { createArt, type Ask } from "./art";

const art = createArt();
addEventListener("message", (e: MessageEvent<Ask>) => {
  const { W, H } = e.data,
    shot = art(e.data);
  (postMessage as (message: unknown, transfer: Transferable[]) => void)({ W, H, shot }, [shot.buffer]);
});
