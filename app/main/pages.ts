import { protocol, session } from "electron";
import { json, one, type Db } from "./db";
import type { PageFile } from "./files/artifacts";
import { readAttachment } from "./files/storage";
import { isOwnOrigin } from "./ipc-sender";
import { dataPath } from "./paths";

// 最初に読み、親から届いた位置の問い合わせだけに、その都度渡された専用の口で答える。
const bridge = String.raw`<!doctype html><meta charset="utf-8"><script>
(()=>{
  for(const key of ["RTCPeerConnection","webkitRTCPeerConnection","RTCIceTransport","WebTransport"])
    Object.defineProperty(window,key,{value:undefined,configurable:false});
  const stop=Function.prototype.call.bind(Event.prototype.stopImmediatePropagation);
  const send=Function.prototype.call.bind(MessagePort.prototype.postMessage);
  const rect=Function.prototype.call.bind(Element.prototype.getBoundingClientRect);
  const hit=document.elementFromPoint.bind(document);
  // 外部リンクを押しても枠をエラー画面にしない。通信自体は CSP と Electron で止める。
  addEventListener("click",event=>{
    const link=event.target.closest?.("a[href],area[href]");
    if(link && !link.getAttribute("href").startsWith("#")) event.preventDefault();
  },true);
  addEventListener("message",e=>{
    if(e.source!==parent || !e.isTrusted || e.ports.length!==1) return;
    stop(e);
    const port=e.ports[0], {path,x,y,fx,fy}=e.data;
    if(path===undefined) {
      const px=x*innerWidth,py=y*innerHeight;
      const el=hit(px,py);
      if(!el) return;
      const r=rect(el), route=[];
      for(let node=el;node!==document.documentElement;node=node.parentElement){
        if(!node.parentElement || route.length>=32) return;
        route.unshift(Array.prototype.indexOf.call(node.parentElement.children,node));
      }
      send(port,{route,tag:el.localName.slice(0,32),text:(el.textContent||"").trim().slice(0,80),
        fx:(px-r.x)/(r.width||1),fy:(py-r.y)/(r.height||1)});
    } else {
      let el=document.documentElement;
      for(const i of path) el=el?.children[i];
      if(!el) return;
      const r=rect(el);
      send(port,{x:(r.x+fx*r.width)/innerWidth,y:(r.y+fy*r.height)/innerHeight});
    }
  },true);
})();
</script>`;

const pageUrl = /^octree-page:\/\/([0-4])-([0-9a-f-]{36})\/$/;
export function isPage(url: string) {
  return pageUrl.test(url);
}

function response(db: Db, request: Request) {
  const url = new URL(request.url);
  const match = pageUrl.exec("octree-page://" + url.host + "/");
  if (!match || request.method !== "GET" || url.username || url.password) throw Error();
  const row = one(
    db,
    `SELECT a.item_id,a.pages FROM artifacts a JOIN items i ON a.item_id=i.id
    WHERE a.id=? AND a.kind='prototype' AND i.deleted_at IS NULL`,
    "art_" + match[2]
  );
  if (!row) throw Error();
  const file = (json(row.pages) as PageFile[]).find(
    (f) => f.page === Number(match[1]) && f.path === url.pathname
  );
  if (!file || !file.src.startsWith("file:" + String(row.item_id) + "/")) throw Error();
  const bytes = readAttachment(dataPath("files"), file.src.slice(5));
  const host = "octree-page://" + url.host;
  const csp = [
    "default-src 'none'",
    "sandbox allow-scripts allow-forms",
    "script-src " + host + " 'unsafe-inline'",
    "style-src " + host + " 'unsafe-inline'",
    "img-src " + host + " data:",
    "font-src " + host + " data:",
    "base-uri 'none'",
    "connect-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'"
  ].join("; ");
  return new Response(file.mime === "text/html" ? bridge + bytes.toString() : bytes, {
    headers: {
      "Content-Type": file.mime + (file.mime.startsWith("text/") ? "; charset=utf-8" : ""),
      "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff",
      "X-DNS-Prefetch-Control": "off",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "Permissions-Policy":
        "camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), payment=(), clipboard-read=(), clipboard-write=()"
    }
  });
}

export function servePages(db: Db, devUrl?: string) {
  protocol.handle("octree-page", (request) => {
    try {
      return response(db, request);
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  const ses = session.defaultSession;
  ses.setPermissionCheckHandler(() => false);
  ses.on("will-download", (e) => e.preventDefault());
  ses.webRequest.onBeforeRequest((d, done) => {
    const { frame, url, resourceType, initiatorOrigin } = d;
    if (resourceType === "subFrame") {
      done({ cancel: !isPage(url) || !isOwnOrigin(initiatorOrigin ?? "", devUrl) });
      return;
    }
    if (url.startsWith("octree-page:") || frame?.parent || initiatorOrigin === "null") {
      const ok =
        frame &&
        isPage(frame.url) &&
        url.startsWith(frame.url) &&
        ["script", "stylesheet", "image", "font"].includes(resourceType);
      done({ cancel: !ok });
      return;
    }
    // 枠の情報が消えた場合も、外へのリクエストを通さない。
    if (/^(https?|wss?|ftp):/.test(url)) {
      done({ cancel: !devUrl || !isOwnOrigin(url.replace(/^ws/, "http"), devUrl) });
      return;
    }
    done({});
  });
}
