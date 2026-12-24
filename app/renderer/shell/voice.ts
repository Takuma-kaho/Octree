import { VOICE_RATE, type VoicePlace, type VoiceText } from "@shared/voice";
import worklet from "./voice-worklet.ts?worker&url";
import { whenCovered } from "./front";
import { near } from "./dom";

type Problem = "denied" | "unsupported" | "failed" | "empty";
const messages = {
  denied: "Microphone is off",
  unsupported: "Voice needs macOS 26",
  failed: "That didn’t work. Try again.",
  empty: "Didn’t catch that"
};

export function voiceNotice(target: Element, problem: Problem): void {
  const note = document.createElement("div");
  note.className = "voice-notice";
  note.setAttribute("role", "status");
  note.textContent = messages[problem];
  const events = new AbortController();
  const dismiss = () => {
    events.abort();
    note.remove();
  };
  if (problem === "denied") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "st-btn is-sm";
    button.textContent = "Open Settings";
    button.onclick = (event) => {
      event.stopPropagation();
      window.octree.voice.openSettings();
      dismiss();
    };
    note.append(button);
  }
  target.prepend(note);
  for (const event of ["pointerdown", "keydown", "click"])
    document.addEventListener(
      event,
      (e) => {
        if (!near(e, ".voice-notice")) dismiss();
      },
      { capture: true, signal: events.signal }
    );
  if (problem === "empty") setTimeout(dismiss, 2000);
}

export interface Recording {
  stop: () => void;
  cancel: () => void;
}
let active: Recording | null = null;
interface View {
  button: () => HTMLElement | null;
  text: (v: VoiceText) => void;
  done: (body: string, interrupted: boolean) => void;
  error: (problem: Problem) => void;
  cancel: () => void;
}

// 画面を離れたあとに許可や最後の文が届いても、次の録音には渡さない
export function listen(at: VoicePlace, view: View): Recording {
  active?.cancel();
  const bridge = window.octree.voice;
  let id = "",
    stopping = false;
  let stream: MediaStream | undefined, context: AudioContext | undefined, node: AudioWorkletNode | undefined;
  const buffer = new Int16Array(VOICE_RATE / 10);
  let used = 0;
  let heard = "";
  function release() {
    stream?.getTracks().forEach((track) => track.stop());
    node?.port.close();
    node?.disconnect();
    void context?.close();
    stream = context = node = undefined;
  }
  async function capture() {
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: { noiseSuppression: true, autoGainControl: true, channelCount: 1 }
    });
    if (active !== mine || stopping) {
      mic.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = mic;
    const audio = (context = new AudioContext({ sampleRate: VOICE_RATE }));
    await audio.audioWorklet.addModule(worklet);
    if (active !== mine || stopping) return;
    const input = (node = new AudioWorkletNode(audio, "octree-voice", {
      channelCount: 1,
      channelCountMode: "explicit",
      numberOfOutputs: 0
    }));
    const interrupted = () => {
      if (active !== mine || stopping) return;
      bridge.cancel(id);
      finish(heard, true);
    };
    input.onprocessorerror = interrupted;
    mic.getAudioTracks()[0]?.addEventListener("ended", interrupted);
    input.port.onmessage = ({ data }: MessageEvent<Int16Array>) => {
      if (active !== mine || stopping) return;
      for (const sample of data) {
        buffer[used++] = sample;
        if (used === buffer.length) {
          bridge.audio(id, buffer);
          used = 0;
        }
      }
    };
    audio.createMediaStreamSource(mic).connect(input);
    await audio.resume();
  }
  function wait() {
    const button = view.button();
    button?.setAttribute("aria-busy", "true");
    if (stopping && button instanceof HTMLButtonElement) button.disabled = true;
  }
  let timer = window.setTimeout(wait, 300);
  function clearWait() {
    clearTimeout(timer);
    const button = view.button();
    button?.removeAttribute("aria-busy");
    if (button instanceof HTMLButtonElement) button.disabled = false;
  }
  function clear() {
    active = null;
    release();
    clearWait();
    off();
    unwatch();
  }
  function cancel() {
    if (active !== mine) return;
    clear();
    if (id) bridge.cancel(id);
    view.cancel();
  }
  function fail(problem: Problem) {
    if (active !== mine) return;
    cancel();
    view.error(problem);
  }
  function finish(body: string, interrupted = false) {
    if (active !== mine) return;
    clear();
    if (body.trim()) view.done(body, interrupted);
    else {
      view.cancel();
      view.error(interrupted ? "failed" : "empty");
    }
  }
  function stop() {
    if (active !== mine || stopping) return;
    stopping = true;
    release();
    clearWait();
    timer = window.setTimeout(wait, 200);
    if (id) finalize();
  }
  function finalize() {
    if (used) bridge.audio(id, buffer.slice(0, used));
    void bridge
      .stop(id)
      .then((body) => finish(body))
      .catch(() => fail("failed"));
  }
  const mine: Recording = { cancel, stop };
  active = mine;
  const off = bridge.onText((v) => {
    if (v.id !== id) return;
    if (v.ended) return finish(v.fixed + v.draft || heard, true);
    heard = v.fixed + v.draft;
    view.text(v);
  });
  const unwatch = whenCovered(cancel, view.button);
  void bridge
    .start(at)
    .then(async (result) => {
      if (active !== mine) {
        if (result.state === "listening") bridge.cancel(result.id);
        return;
      }
      if (result.state !== "listening") return fail(result.state);
      id = result.id;
      if (stopping) return finalize();
      if (result.capture) await capture();
      if (active === mine && !stopping) clearWait();
    })
    .catch((e: unknown) => {
      if (!stopping || !id)
        fail(e instanceof DOMException && e.name === "NotAllowedError" ? "denied" : "failed");
    });
  return mine;
}

export const appendSpeech = (before: string, body: string) =>
  before + (before && !/\s$/.test(before) ? " " : "") + body;

// 途中の文も通常の入力として扱う。本人が打ちはじめたら、その場で聞き取りだけをやめる
export interface Dictation extends Recording {
  keep: () => void;
}
export function dictate(
  at: VoicePlace,
  field: () => HTMLTextAreaElement | null,
  end: (reason: "typed" | "cancel" | "done") => void
): Dictation {
  const original = field()?.value ?? "";
  let typed = false;
  function write(value: string) {
    const box = field();
    if (!box || box.value === value) return;
    const { selectionStart, selectionEnd, selectionDirection } = box;
    box.value = value;
    box.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.scrollTop = box.scrollHeight;
  }
  const events = new AbortController();
  const session = listen(at, {
    button: () => field()?.closest(".ak-comp")?.querySelector("[data-ak-mic]") ?? null,
    text: (v) => write(appendSpeech(original, v.fixed + v.draft)),
    done: (body) => {
      events.abort();
      write(appendSpeech(original, body));
      end("done");
    },
    cancel: () => {
      events.abort();
      if (!typed) write(original);
      end(typed ? "typed" : "cancel");
    },
    error: (problem) => {
      const target = field()?.closest(".ak-cwrap");
      if (target) voiceNotice(target, problem);
    }
  });
  document.addEventListener(
    "input",
    (e) => {
      if (!e.isTrusted || e.target !== field()) return;
      typed = true;
      session.cancel();
    },
    { signal: events.signal }
  );
  return {
    ...session,
    keep() {
      typed = true;
      session.cancel();
    }
  };
}
