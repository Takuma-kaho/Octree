import { randomUUID } from "node:crypto";
import type { VoicePlace, VoiceStart, VoiceText } from "@shared/voice";

// 1回の聞き取り。音を受け取り、分かったところから文を知らせる
export interface Listening {
  audio: (samples: Int16Array) => void;
  stop: () => Promise<string>;
  cancel: () => void;
}
export type Heard = (text: Omit<VoiceText, "id">) => void;
// 文字にする方法。Apple の音声認識と、見本
export interface Recognizer {
  start(
    at: VoicePlace,
    heard: Heard
  ): Promise<{ capture: boolean; listening: Listening } | Exclude<VoiceStart, { state: "listening" }>>;
}

// 同時に聞くのは1つ。新しく始めたら、前のものはやめる
export function createVoice(recognizer: Recognizer, send: (text: VoiceText) => void) {
  let current: { id: string; listening: Listening; capture: boolean } | null = null;
  let turn = 0,
    starting = false;
  function cancel(id?: string) {
    if (id !== undefined && current?.id !== id) return;
    current?.listening.cancel();
    current = null;
  }
  return {
    async start(at: VoicePlace): Promise<VoiceStart> {
      cancel();
      const mine = ++turn,
        id = randomUUID();
      starting = true;
      const result = await recognizer
        .start(at, (text) => {
          if (current?.id !== id) return;
          if (text.ended) current.capture = false;
          send({ id, ...text });
        })
        .catch(() => ({ state: "failed" }) as const);
      if (mine === turn) starting = false;
      if ("state" in result) return result;
      // 許可を待っているあいだに、やめたか、別のところで始めた
      if (mine !== turn) {
        result.listening.cancel();
        return { state: "failed" };
      }
      current = { id, listening: result.listening, capture: result.capture };
      return { state: "listening", id, capture: result.capture };
    },
    // 画面は、準備を待たずに録りはじめることがある
    capturing: () => starting || current?.capture === true,
    audio(id: string, samples: Int16Array) {
      if (current?.id === id) current.listening.audio(samples);
    },
    async stop(id: string) {
      if (current?.id !== id) return "";
      const { listening } = current;
      current = null;
      return listening.stop().catch(() => "");
    },
    cancel(id: string) {
      cancel(id);
    },
    close() {
      turn++;
      starting = false;
      cancel();
    }
  };
}
export type Voice = ReturnType<typeof createVoice>;
