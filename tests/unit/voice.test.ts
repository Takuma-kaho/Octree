import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VoiceText } from "@shared/voice";
import { createBackend } from "../../app/main/ops/entry";
import { createVoice, type Heard, type Listening, type Recognizer } from "../../app/main/voice";
import { sampleVoice } from "../../app/main/voice/sample";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("見本は話しながら文が伸び、止めたら最後まで返す", async () => {
  const backend = createBackend({ language: "ja" }),
    sent: VoiceText[] = [];
  const voice = createVoice(sampleVoice(backend.db), (text) => sent.push(text));
  const start = await voice.start({ place: "ask", item_id: "itm_D01" });
  if (start.state !== "listening") throw Error(start.state);
  expect(start.capture).toBe(false);
  vi.advanceTimersByTime(220);
  expect(sent.at(-1)).toMatchObject({ id: start.id, fixed: "", draft: "何が変わ" });
  vi.advanceTimersByTime(220);
  expect(sent.at(-1)).toMatchObject({ fixed: "何が変わった？", draft: "" });
  expect(await voice.stop(start.id)).toBe("何が変わった？");
  expect(await voice.stop(start.id)).toBe("");
  backend.close();
});

it("新しく始めたら前をやめ、許可を待つあいだにやめたら聞かない", async () => {
  const made: { heard: Heard; listening: Listening }[] = [];
  let allow = () => {};
  const recognizer: Recognizer = {
    async start(_, heard) {
      await new Promise<void>((done) => (allow = done));
      const listening = { audio: vi.fn(), stop: vi.fn(() => Promise.resolve("文")), cancel: vi.fn() };
      made.push({ heard, listening });
      return { capture: true, listening };
    }
  };
  const sent: VoiceText[] = [],
    voice = createVoice(recognizer, (text) => sent.push(text)),
    at = { place: "reply", item_id: "itm_D01" } as const;
  const waiting = voice.start(at),
    go = allow;
  const next = voice.start(at);
  go();
  expect(await waiting).toEqual({ state: "failed" });
  expect(made[0]!.listening.cancel).toHaveBeenCalledOnce();
  allow();
  const start = await next;
  if (start.state !== "listening") throw Error(start.state);
  made[0]!.heard({ fixed: "古い", draft: "" });
  made[1]!.heard({ fixed: "新しい", draft: "" });
  expect(sent.map((t) => t.fixed)).toEqual(["新しい"]);
  const samples = new Int16Array(4);
  voice.audio("ちがう", samples);
  voice.audio(start.id, samples);
  expect(made[1]!.listening.audio).toHaveBeenCalledOnce();
  expect(await voice.stop(start.id)).toBe("文");
});
