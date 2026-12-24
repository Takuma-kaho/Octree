// 声を文字にするための、画面と裏の約束（段階3の計画 3章）。
// 画面は、どの方法で文字にしているかを知らない。見本では、マイクを使わずに決まった文を少しずつ返す
import type { ItemSummary } from "./model/item";

export const VOICE_START = "octree:voice:start";
export const VOICE_AUDIO = "octree:voice:audio";
export const VOICE_STOP = "octree:voice:stop";
export const VOICE_CANCEL = "octree:voice:cancel";
export const VOICE_SETTINGS = "octree:voice:settings";
export const VOICE_TEXT = "octree:voice:text";

// 送る音の速さ（1秒あたりの数）。1つの音は 16bit、1チャンネル
export const VOICE_RATE = 16000;

// どこで話しているか。見本の文を選ぶのと、言葉の手がかりに使う
export interface VoicePlace {
  place: "reply" | "ask" | "thread" | "automation";
  item_id: ItemSummary["id"] | null;
}
export type VoiceStart =
  // capture が true のときだけ、画面がマイクの音を送る
  | { state: "listening"; id: string; capture: boolean }
  // denied：Mac の設定でマイクがオフ。unsupported：この OS・言語では文字にできない。failed：始められなかった
  | { state: "denied" | "unsupported" | "failed" };

export interface VoiceText {
  id: string;
  // もう変わらない文と、まだ変わるかもしれない続き
  fixed: string;
  draft: string;
  // 途中で続けられなくなった（マイクが抜けた、部品が落ちた）。それまでの文は残す
  ended?: true;
}

export interface VoiceBridge {
  // はじめてのときは、Mac の許可のダイアログの答えを待ってから返る
  start: (at: VoicePlace) => Promise<VoiceStart>;
  audio: (id: string, samples: Int16Array) => void;
  // 止めて、最後まで文字にした文を返す。何も聞き取れなければ空
  stop: (id: string) => Promise<string>;
  // やめる。音も文も捨てる
  cancel: (id: string) => void;
  onText: (listener: (text: VoiceText) => void) => () => void;
  // Mac のマイクの設定を開く
  openSettings: () => void;
}
