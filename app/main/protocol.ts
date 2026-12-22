import { net, protocol } from "electron";
import { pathToFileURL } from "node:url";
import { attachmentResponse } from "./files/storage";
import { dataPath } from "./paths";
import { resolveInside } from "./safe-path";

// 画面は app://octree/ から読む。file:// と違って出どころが1つに決まるので、
// ほかのファイルを読めず、窓に覚えたもの（localStorage）も場所で変わらない
export const APP_ORIGIN = "app://octree";

// 画面が読めるのは、アプリに入っているものだけ。外への通信は全部止める（セキュリティ設計書 5-3）
const CSP = [
  "default-src 'none'",
  "script-src app://octree/assets/",
  // 部品の位置や色を style="…" で書いているので、書き込みの style だけ許す
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join("; ");

export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true } }]);
}

export function serveRenderer(root: string): void {
  protocol.handle("app", async (request) => {
    const url = new URL(request.url);
    if (url.host === "octree" && url.pathname.startsWith("/files/"))
      return attachmentResponse(dataPath("files"), url.pathname.slice(7));
    const file = url.host === "octree" ? resolveInside(root, url.pathname) : null;
    if (!file) return new Response("Not found", { status: 404 });
    const response = await net.fetch(pathToFileURL(file).toString()).catch(() => null);
    if (!response) return new Response("Not found", { status: 404 });
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", CSP);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(response.body, { status: response.status, headers });
  });
}
