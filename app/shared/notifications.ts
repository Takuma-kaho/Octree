import type { Language } from "./model/settings";

export const COLS = [
  "en",
  "ja",
  "zh-Hans",
  "zh-Hant",
  "ko",
  "es",
  "pt",
  "fr",
  "de"
] as const satisfies readonly Language[];

// 画面と OS で同じ文を使う
export const WAITING = [
  "{n} items are waiting",
  "{n} 件が判断を待っています",
  "{n} 个事项等待决定",
  "{n} 個事項等待決定",
  "{n}건이 결정을 기다리고 있습니다",
  "Hay {n} elementos en espera",
  "Há {n} itens aguardando",
  "{n} éléments en attente",
  "{n} Einträge warten"
] as const;
export const STOPPED = [
  "{x} stopped and needs you",
  "{x} が止まって、判断を待っています",
  "{x} 已暂停，等待你的决定",
  "{x} 已暫停，等待你的決定",
  "{x} 작업이 멈춰 결정을 기다리고 있습니다",
  "{x} se ha detenido y te necesita",
  "{x} parou e precisa de você",
  "{x} est en pause et attend votre décision",
  "{x} wurde angehalten und wartet auf dich"
] as const;
