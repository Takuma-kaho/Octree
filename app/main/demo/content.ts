import type { Priority } from "@shared/codes";
import type { AskTurn, Doing } from "@shared/model/item";
import { answers } from "./answers";
import { messages, options } from "./items";

const activities: Record<string, string[]> = {
  itm_P01: ["検索画面の色を直しています", "暗い背景で文字が読めるか確かめています"],
  itm_P02: ["横向きの画面を2列に分けています", "縦向きに戻したときの表示を確かめています"],
  itm_P04: ["今月の新機能を3つ選んでいます", "ニュースレターの紹介文を書いています", "見出しを整えています"]
};
export function nextActivity(itemId: string, current?: string | null): Doing | null {
  const notes = activities[itemId];
  if (!notes) return null;
  return { kind: "note", text: notes[(notes.indexOf(current ?? "") + 1) % notes.length]! };
}

export function guessPriority(text: string): Priority {
  if (/至急|急ぎ|今すぐ|止ま|壊れ|落ち|動かない|エラー/.test(text)) return "urgent";
  if (/今日|早め|リリース|締め切り|お客|返事|直して/.test(text)) return "high";
  if (/いつか|余裕|ついで|調べて|案を/.test(text)) return "low";
  return "medium";
}
export function guessProject(text: string) {
  if (/メニュー|予約|お店|営業|写真|喫茶/.test(text)) return "prj_02";
  if (/投稿|ニュースレター|発信|X/.test(text)) return "prj_03";
  return "prj_01";
}
export function titleOf(text: string) {
  const line = text
    .trim()
    .split("\n")[0]!
    .replace(/[。．.!！]+$/, "")
    .replace(/(してください|して欲しい|してほしい|して)$/, "する");
  const cut = line.split(/[、,]/)[0]!;
  return (cut.length >= 6 ? cut : line).slice(0, 26) || "New thread";
}

const generic = "その点も含めて、判断に要る材料を確認しました。ほかに気になることはありますか？";
// demo_html に埋め込む文章は固定の見本だけに限る。質問や利用者の編集内容は使わない。
function sample(item: string) {
  if (Object.hasOwn(answers, item)) return answers[item as keyof typeof answers];
  // 選択肢の名前は英語で持っている（画面が訳す）ので、答えの文には入れない
  const option = options.some((o) => o.proposal_id === item.replace(/^itm_/, "prp_"));
  const first =
    messages.find((m) => m.item_id === item && m.author_kind === "agent" && m.body)?.body?.split("\n\n")[0] ??
    "";
  return {
    answers: [["", option ? "材料を見るかぎり、おすすめは1つ目の選択肢です。" + first : generic]],
    promote: option ? "おすすめのとおりに進めて。" : generic,
    to_draft: false
  };
}
export function promote(item: string) {
  const a = sample(item);
  return { body: a.promote, target: a.to_draft ? ("draft" as const) : ("reply" as const) };
}
export function answerFor(item: string, turn: AskTurn) {
  const body = sample(item).answers.find(([re]) => new RegExp(re!).test(turn.question))?.[1] ?? generic;
  const pin = turn.attachments.find((a) => a.kind === "pin");
  const pre =
    (pin ? pin.name + " の場所についてですね。" : "") +
    (turn.attachments.some((a) => a.kind === "image") ? "画像も見ました。" : "");
  if (body.startsWith("<")) return pre ? "<p>" + pre + "</p>" + body : body;
  const i = body.search(/<(table|div|pre|ul|ol|p|blockquote)\b/);
  return "<p>" + pre + (i < 0 ? body + "</p>" : body.slice(0, i) + "</p>" + body.slice(i));
}
