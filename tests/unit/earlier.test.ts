import { expect, it, vi } from "vitest";
import type { Engine } from "@shared/codes";
import type { ItemDetail, Message } from "@shared/model/item";
import { askedHtml, compactedUnder, past, pastMarks } from "../../app/renderer/screens/item-view";
import { createBackend } from "../../app/main/ops/entry";

// 部品のファイルは、読み込んだときに document へ聞き手を付ける。ここで見るのは、組み立てた文字だけ
vi.hoisted(() => Object.assign(globalThis, { document: { addEventListener: () => undefined } }));
vi.mock("../../app/renderer/shell/prefs", async (load) => ({
  ...(await load<object>()),
  minutesAgo: () => 60,
  timeLabel: () => "1h"
}));

const sample = (() => {
  const backend = createBackend({ clock: () => 1_800_000_000_000 });
  const reply = backend.call("get_item", { item_id: "itm_P01" });
  backend.close();
  if (!reply.ok) throw Error(reply.error.hint);
  return reply.value as ItemDetail;
})();
const AT = 1_700_000_000_000;
type Who = "user" | "agent" | "person" | "compacted";
// 並び順の番号は1から。current：いまの回がはじまる番号
function thread(
  who: Who[],
  current: number,
  {
    source = "claude_code",
    engines = ["claude_code"] as Engine[],
    at = (seq: number) => AT + seq,
    picks = [] as ItemDetail["picks"]
  } = {}
): ItemDetail {
  const messages = who.map((w, i): Message => {
    const compacted = w === "compacted";
    return {
      ...sample.messages[0]!,
      id: `m${i + 1}`,
      seq: i + 1,
      at: at(i + 1),
      kind: compacted ? "work_log" : "message",
      author_kind: compacted ? "agent" : w,
      engine: compacted || w === "agent" ? engines[i % engines.length]! : null,
      body: `${w}${i + 1}`,
      work: compacted ? { kind: "compacted", count: null } : null,
      failed: false
    };
  });
  const item = { ...sample.item, source, state: "needs_decision" } as ItemDetail["item"];
  return { ...sample, item, messages, current_from_seq: current, picks };
}

it("前のやり取りのボタンは、隠れている文があるときだけ出し、自分の印は付けない", () => {
  // いまの答えの上に出している入力しかない
  expect(pastMarks(thread(["user", "agent"], 2))).toBeNull();
  expect(pastMarks(thread(["user", "user", "agent"], 3))?.size).toBe(0);
  expect(pastMarks(thread(["user", "agent", "user", "agent"], 4))?.size).toBe(1);
  // 人とのやり取りでは、自分の文を答えの上に出さないので、1通だけでも隠れている
  const mail = thread(["user", "person"], 2, { source: "gmail" });
  expect(askedHtml(mail)).toBe("");
  expect(pastMarks(mail)?.size).toBe(0);
  expect(pastMarks(thread(["person"], 1, { source: "gmail" }))).toBeNull();
});
it("同じエンジンの印は、何度やり取りしても1つ", () => {
  // Antigravity のロゴは、描くたびに中の id が変わる
  const long = Array.from({ length: 200 }, (_, i): Who => (i % 2 ? "agent" : "user"));
  expect([...pastMarks(thread(long, 200, { engines: ["antigravity"] }))!.keys()]).toEqual(["antigravity"]);
  // 途中で替えたら、その分だけ
  const mixed = thread(["user", "agent", "agent", "agent", "user", "agent"], 6, {
    engines: ["codex", "antigravity"]
  });
  expect([...pastMarks(mixed)!.keys()]).toEqual(["antigravity", "codex"]);
});
it("会話の要約は、その前の最後の入力の下に1行だけ出す", () => {
  const line = "is-compacted";
  const where = (d: ItemDetail): boolean[] => past(d).map((x) => x.html.includes(line));
  expect(where(thread(["user", "compacted", "agent", "user", "agent"], 5))).toEqual([true, false]);
  expect(where(thread(["user", "agent", "user", "compacted", "compacted", "agent"], 6))).toEqual([
    false,
    true
  ]);
  const twice = thread(["user", "compacted", "compacted", "agent"], 4);
  expect(askedHtml(twice).split(line)).toHaveLength(2);
  // 同じ時刻に並んでも、番号の順
  expect(where(thread(["user", "compacted", "user", "agent"], 4, { at: () => AT }))).toEqual([true, false]);
  // 選んだボタンのあとの要約は、ボタンの下
  const pick = { label: "Merge it", own: false, at: AT + 2.5 };
  expect(where(thread(["user", "agent", "compacted", "agent"], 4, { picks: [pick] }))).toEqual([false, true]);
  // 答えの文がなく、入力がいまの回に残っているとき
  const only = thread(["user", "compacted"], 1);
  expect(askedHtml(only)).toBe("");
  expect(compactedUnder(only, only.messages[0]!)).toContain(line);
});
