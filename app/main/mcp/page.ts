// ブラウザに出す、許可とサインインのページ。読み込むものは何もない1枚の HTML
import type { Language } from "@shared/model/settings";

// {x} はアプリかサーバーの名前
const TEXT = {
  waiting: {
    en: ["{x} wants to connect to Octree", "Allow it in Octree."],
    ja: ["{x} が Octree への接続を求めています", "Octree の画面で許可してください。"],
    "zh-Hans": ["{x} 想要连接 Octree", "请在 Octree 中允许。"],
    "zh-Hant": ["{x} 想要連接 Octree", "請在 Octree 中允許。"],
    ko: ["{x}이(가) Octree에 연결하려고 합니다", "Octree에서 허용하세요."],
    es: ["{x} quiere conectarse a Octree", "Permítelo en Octree."],
    pt: ["{x} quer se conectar ao Octree", "Permita no Octree."],
    fr: ["{x} veut se connecter à Octree", "Autorisez-le dans Octree."],
    de: ["{x} möchte sich mit Octree verbinden", "Erlaube es in Octree."]
  },
  done: {
    en: ["{x} connected", "You can close this tab."],
    ja: ["{x} に接続しました", "このタブは閉じて大丈夫です。"],
    "zh-Hans": ["已连接 {x}", "可以关闭此标签页。"],
    "zh-Hant": ["已連接 {x}", "可以關閉此分頁。"],
    ko: ["{x} 연결됨", "이 탭을 닫아도 됩니다."],
    es: ["{x} conectado", "Puedes cerrar esta pestaña."],
    pt: ["{x} conectado", "Você pode fechar esta aba."],
    fr: ["{x} connecté", "Vous pouvez fermer cet onglet."],
    de: ["{x} verbunden", "Du kannst diesen Tab schließen."]
  },
  // 許さなかった、時間が切れた、Octree から始めていない
  refused: {
    en: ["Couldn’t connect", "Start again from Settings in Octree."],
    ja: ["接続できませんでした", "Octree の設定から、もう一度始めてください。"],
    "zh-Hans": ["无法连接", "请从 Octree 的设置重新开始。"],
    "zh-Hant": ["無法連接", "請從 Octree 的設定重新開始。"],
    ko: ["연결할 수 없습니다", "Octree 설정에서 다시 시작하세요."],
    es: ["No se pudo conectar", "Empieza de nuevo desde Ajustes en Octree."],
    pt: ["Não foi possível conectar", "Comece de novo nas Configurações do Octree."],
    fr: ["Connexion impossible", "Recommencez depuis les Réglages d’Octree."],
    de: ["Verbindung nicht möglich", "Starte erneut in den Einstellungen von Octree."]
  }
} satisfies Record<string, Record<Language, [string, string]>>;
export type PageState = keyof typeof TEXT;

const esc = (text: string) => text.replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
// アプリのマーク（prototype/public/octree.svg と同じ形）
const MARK =
  '<svg viewBox="0 0 552 552" width="52" height="52" aria-hidden="true"><path fill="#81858B" d="M0 124 124 0H144V144H0ZM156 0H312V144H156ZM0 156H144V392H0ZM404 216H552V392H404ZM0 404H144V552H120L0 432ZM156 404H392V552H156ZM404 404H552V432L432 552H404Z"/><path fill="#F56A0A" d="M324 0H416V96H324ZM324 108H416V204H324ZM428 126H552V204H428ZM428 0H484V51H428ZM496 0H552V51H496ZM428 63H484V114H428ZM496 63H552V114H496Z"/></svg>';

// script は、待っているあいだに次へ進むための短いもの。nonce を付け、ほかは動かさない
export function page(
  state: PageState,
  language: Language,
  name: string,
  script?: { nonce: string; code: string }
) {
  const [title, text] = TEXT[state][language].map((t) => esc(t.replace("{x}", name))) as [string, string];
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><title>${title}</title><meta name="viewport" content="width=device-width"><style>:root{color-scheme:light dark}body{display:grid;place-items:center;min-height:92vh;margin:0;background:light-dark(#fff,#161616);color:light-dark(#1c1c1a,#ededeb);font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;text-align:center}h1{margin:24px 0 6px;font-size:22px;font-weight:600}p{margin:0;color:light-dark(#6d6d69,#9b9b96)}</style></head><body><main>${MARK}<h1>${title}</h1><p>${text}</p></main>${script ? `<script nonce="${script.nonce}">${script.code}</script>` : ""}</body></html>`;
}
export const pageHeaders = (nonce?: string) => ({
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" +
    (nonce ? "; script-src 'nonce-" + nonce + "'" : "")
});
