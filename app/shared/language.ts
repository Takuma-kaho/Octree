// 言語の札（"ja-JP"、"zh-TW"、"es-419" など）から、画面の9つの言語のどれかを選ぶ
import { Language } from "./model/settings";

const TRADITIONAL = ["zh-hant", "zh-tw", "zh-hk", "zh-mo"];

export function langOf(tag = ""): Language | undefined {
  const t = tag.toLowerCase();
  const base = t.split("-")[0];
  if (base === "zh") return TRADITIONAL.some((x) => t === x || t.startsWith(`${x}-`)) ? "zh-Hant" : "zh-Hans";
  return Language.options.find((l) => l === base);
}
