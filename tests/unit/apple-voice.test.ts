import { expect, it, onTestFinished, vi } from "vitest";
import type { VoiceText } from "@shared/voice";
import { createBackend } from "../../app/main/ops/entry";
import { createVoice } from "../../app/main/voice";
import { appleVoice } from "../../app/main/voice/apple";

// 最初の行のあと、音が来たら途中の文、入力が閉じたら確定した文を返す
const script = `
const send = (type, text) => process.stdout.write(JSON.stringify({type,text})+"\\n");
const mode = process.argv[1];
let header = "";
process.stdin.on("data", chunk => {
  if (!header.endsWith("\\n")) {
    header += chunk.toString();
    if (!header.endsWith("\\n")) return;
    const { locale, hints } = JSON.parse(header);
    if (locale !== "ja-JP" || !hints.includes("MCP") || hints.length > 100) return send("failed");
    send("preparing");
    send(mode === "unsupported" ? mode : "ready");
  } else {
    if (chunk.readInt16LE(0) !== 123) return send("failed");
    send("fixed","クロードコードと");
    send("draft","コーデ");
    if (mode === "crash") process.stdout.end(() => process.exit(1));
  }
});
process.stdin.on("end", () => {
  if (mode === "hang") return setInterval(() => {}, 1000);
  send("fixed","コーデックスでオクトリーのリードミーをギットハブへ");
  send("done");
});
`;
const at = { place: "reply", item_id: null } as const;

function setup(mode = "normal", status: "granted" | "denied" | "not-determined" = "granted") {
  const backend = createBackend({ language: "ja" });
  const sent: VoiceText[] = [];
  const mic = {
    getMediaAccessStatus: vi.fn(() => status),
    askForMediaAccess: vi.fn(() => Promise.resolve(false))
  };
  const voice = createVoice(
    appleVoice(backend.db, mic, {
      supported: mode !== "old",
      path: process.execPath,
      args: ["-e", script, mode]
    }),
    (text) => sent.push(text)
  );
  onTestFinished(() => {
    voice.close();
    backend.close();
    vi.useRealTimers();
  });
  return { voice, sent, mic };
}

it("言語の準備を待ち、確定した文だけ直して、止めた後の続きも返す", async () => {
  const { voice, sent } = setup();
  const start = await voice.start(at);
  if (start.state !== "listening") throw Error(start.state);
  expect(voice.capturing()).toBe(true);
  voice.audio(start.id, new Int16Array([123]));
  await vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ fixed: "Claude Codeと", draft: "コーデ" }));
  const text = voice.stop(start.id);
  expect(voice.capturing()).toBe(false);
  expect(await text).toBe("Claude CodeとCodexでOctreeのREADMEをGitHubへ");
});
it("やめたら音も文も捨てる", async () => {
  const { voice, sent } = setup();
  const start = await voice.start(at);
  if (start.state !== "listening") throw Error(start.state);
  voice.cancel(start.id);
  voice.audio(start.id, new Int16Array([123]));
  expect(await voice.stop(start.id)).toBe("");
  expect(sent).toEqual([]);
  expect(voice.capturing()).toBe(false);
});
it("落ちたら途中の文を残し、マイクを許さない", async () => {
  const { voice, sent } = setup("crash");
  const start = await voice.start(at);
  if (start.state !== "listening") throw Error(start.state);
  voice.audio(start.id, new Int16Array([123]));
  await vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ ended: true, draft: "コーデ" }));
  expect(voice.capturing()).toBe(false);
  expect(await voice.stop(start.id)).toBe("Claude Codeとコーデ");
});
it("5分で入力を閉じ、3秒たっても終わらなければ打ち切る", async () => {
  vi.useFakeTimers();
  const { voice, sent } = setup("hang");
  const start = await voice.start(at);
  if (start.state !== "listening") throw Error(start.state);
  vi.advanceTimersByTime(303000);
  expect(sent.at(-1)?.ended).toBe(true);
  expect(await voice.stop(start.id)).toBe("");
});
it.each(["old", "unsupported"])("非対応の環境では許可を求めない（%s）", async (mode) => {
  const { voice, mic } = setup(mode, "not-determined");
  expect(await voice.start(at)).toEqual({ state: "unsupported" });
  expect(mic.askForMediaAccess).not.toHaveBeenCalled();
});
it.each(["denied", "not-determined"] as const)("拒否されたら始めない（%s）", async (status) => {
  const { voice, mic } = setup("normal", status);
  expect(await voice.start(at)).toEqual({ state: "denied" });
  expect(mic.askForMediaAccess).toHaveBeenCalledTimes(status === "denied" ? 0 : 1);
});
