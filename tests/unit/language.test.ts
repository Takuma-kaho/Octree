import { expect, it } from "vitest";
import { langOf } from "@shared/language";

it.each([
  ["es-419", "es"], // 中南米の Mac は、国が違ってもこの札になる
  ["es-ES", "es"],
  ["pt-BR", "pt"],
  ["en-GB", "en"],
  ["ja", "ja"],
  ["zh-CN", "zh-Hans"],
  ["zh-TW", "zh-Hant"],
  ["zh-Hant-HK", "zh-Hant"],
  ["it", undefined]
])("Mac の言語 %s は %s で始める", (tag, language) => {
  expect(langOf(tag)).toBe(language);
});
