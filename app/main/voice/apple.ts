import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { release } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import { VOICE_RATE } from "@shared/voice";
import { all, type Db } from "../db";
import { getSettings } from "../db/settings";
import type { Heard, Listening, Recognizer } from "./index";

const locales = {
  ja: "ja-JP",
  en: "en-US",
  "zh-Hans": "zh-CN",
  "zh-Hant": "zh-TW",
  ko: "ko-KR",
  es: "es-ES",
  pt: "pt-BR",
  fr: "fr-FR",
  de: "de-DE"
};
const limit = 5 * 60;
// アプリの形にすると、動かすものだけは、まとめたファイルの外に置かれる
const executable = join(import.meta.dirname, "../native/octree-speech").replace(
  /app\.asar(?=[\\/])/,
  "app.asar.unpacked"
);
const message = z.object({
  type: z.enum(["preparing", "ready", "draft", "fixed", "done", "unsupported", "failed"]),
  text: z.string().default("")
});

function hints(db: Db, item: string | null) {
  const words = new Set(["Claude Code", "Codex", "Octree", "MCP", "README", "GitHub"]);
  const rows = all(
    db,
    `SELECT p.name,f.path FROM projects p LEFT JOIN project_folders f ON f.project_id=p.id
    WHERE p.state='active' ORDER BY p.id=(SELECT project_id FROM items WHERE id=?) DESC,p.sort,f.seq LIMIT 100`,
    item
  );
  for (const row of rows) {
    words.add(String(row.name));
    if (typeof row.path === "string") words.add(basename(row.path));
  }
  return [...words].slice(0, 100);
}

function correct(text: string) {
  return text
    .replaceAll("クロードコード", "Claude Code")
    .replaceAll("コーデックス", "Codex")
    .replaceAll("オクトリー", "Octree")
    .replaceAll("リードミー", "README")
    .replaceAll("ギットハブ", "GitHub");
}

type Microphone = Pick<Electron.SystemPreferences, "getMediaAccessStatus" | "askForMediaAccess">;
export function appleVoice(
  db: Db,
  mic: Microphone,
  helper = {
    // macOS 26 は Darwin 25
    supported: process.platform === "darwin" && parseInt(release(), 10) >= 25 && existsSync(executable),
    path: executable,
    args: [] as string[]
  }
): Recognizer {
  let pending: Listening | undefined;
  return {
    async start(at, heard) {
      pending?.cancel();
      if (!helper.supported) return { state: "unsupported" };
      const permission = mic.getMediaAccessStatus("microphone");
      if (permission !== "granted" && permission !== "not-determined") return { state: "denied" };
      const locale = locales[getSettings(db).language];
      const session = listen(helper.path, helper.args, locale, hints(db, at.item_id), heard);
      pending = session;
      try {
        const state = await session.ready;
        if (state !== "ready") return { state };
        if (permission === "not-determined" && !(await mic.askForMediaAccess("microphone")))
          return { state: "denied" };
        if (!session.begin()) return { state: "failed" };
        return { capture: true, listening: session };
      } finally {
        if (pending === session) pending = undefined;
        if (!session.active()) session.cancel();
      }
    }
  };
}

function listen(path: string, args: string[], locale: string, words: string[], heard: Heard) {
  const child = spawn(path, args, { stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: child.stdout });
  const ready = Promise.withResolvers<"ready" | "unsupported" | "failed">();
  const result = Promise.withResolvers<string>();
  let fixed = "",
    draft = "",
    remaining = limit * VOICE_RATE;
  let active = false,
    closed = false,
    stopping = false;
  let timer = setTimeout(finish, 30000);

  function finish(state: "unsupported" | "failed" = "failed") {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    lines.close();
    child.stdin.destroy();
    if (child.exitCode === null) child.kill("SIGKILL");
    ready.resolve(state);
    result.resolve((fixed + draft).trim());
    if (active) heard({ fixed, draft, ended: true });
    active = false;
  }

  function stop() {
    if (!closed && !stopping) {
      stopping = true;
      clearTimeout(timer);
      timer = setTimeout(finish, 3000);
      child.stdin.end();
    }
    return result.promise;
  }

  child.once("error", () => finish());
  child.once("close", () => finish());
  child.stdin.on("error", () => finish());
  lines.on("error", () => finish());
  lines.on("line", (line) => {
    if (closed) return;
    let event;
    try {
      event = message.parse(JSON.parse(line));
    } catch {
      return finish();
    }
    switch (event.type) {
      case "preparing":
        clearTimeout(timer);
        timer = setTimeout(finish, 300000);
        break;
      case "ready":
        clearTimeout(timer);
        ready.resolve("ready");
        break;
      case "unsupported":
      case "failed":
        return finish(event.type);
      case "done":
        return finish();
      case "fixed":
      case "draft":
        if (event.type === "fixed") {
          fixed += locale === "ja-JP" ? correct(event.text) : event.text;
          draft = "";
        } else draft = event.text;
        if (active) heard({ fixed, draft });
    }
  });
  child.stdin.write(JSON.stringify({ locale, hints: words }) + "\n");
  return {
    ready: ready.promise,
    active: () => active,
    begin() {
      if (closed) return false;
      active = true;
      timer = setTimeout(() => void stop(), limit * 1000);
      return true;
    },
    audio(samples: Int16Array) {
      if (!active || stopping) return;
      const part = samples.subarray(0, remaining);
      child.stdin.write(Buffer.from(part.buffer, part.byteOffset, part.byteLength));
      remaining -= part.length;
      if (!remaining) void stop();
    },
    stop() {
      active = false;
      return stop();
    },
    cancel() {
      active = false;
      fixed = draft = "";
      finish();
    }
  };
}
