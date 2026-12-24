import type { VoicePlace } from "@shared/voice";
import { json, one, type Db } from "../db";
import type { Recognizer } from "./index";

const PIECE = 4; // 1回に増える字の数
const EVERY = 220;

function phrase(db: Db, at: VoicePlace) {
  if (at.place === "thread" && at.item_id === null) return "終わったら、前とあとの違いも見せて";
  if (at.place === "automation") return "終わったら、前とあとの違いも見せて";
  if (at.place === "ask" && at.item_id !== null) {
    const row = one(db, "SELECT ask_suggestions FROM items WHERE id=?", at.item_id);
    const list = row && json(row.ask_suggestions);
    if (Array.isArray(list) && typeof list[0] === "string") return list[0];
  }
  return "あと、急ぎじゃないので丁寧めにお願い";
}

// 見本：マイクを使わず、決まった文を話しているように少しずつ出す。止めたら、最後まで入れて返す
export const sampleVoice = (db: Db): Recognizer => ({
  start(at, heard) {
    const text = phrase(db, at);
    let shown = 0;
    const timer = setInterval(() => {
      shown = Math.min(text.length, shown + PIECE);
      const fixed = Math.max(0, shown - PIECE);
      heard(
        shown === text.length
          ? { fixed: text, draft: "" }
          : { fixed: text.slice(0, fixed), draft: text.slice(fixed, shown) }
      );
      if (shown === text.length) clearInterval(timer);
    }, EVERY);
    return Promise.resolve({
      capture: false,
      listening: {
        audio() {},
        stop() {
          clearInterval(timer);
          return Promise.resolve(text);
        },
        cancel: () => clearInterval(timer)
      }
    });
  }
});
