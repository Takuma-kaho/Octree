// 画面の文字の訳（9言語）。1行が1つの文字：[English, 日本語, 简体中文, 繁體中文, 한국어, Español, Português, Français, Deutsch]
// - 英語は画面に出るとおりに書く（’ や “” もそのまま）。ちがうと訳されず英語のまま出る
// - 変わる部分は {n}（数）・{t}（時刻）・{x} などの型。{x} の中身も、この表にあれば訳される。人が書いた名前や文は {own}（訳さない）
// - 場所ごとにファイルを分けている（ここで1つにまとめる）
import type { Language } from "@shared/model/settings";
import type { StringRow } from "./row";
import { SHELL } from "./shell";
import { INBOX } from "./inbox";
import { ITEM } from "./item";
import { THREAD } from "./thread";
import { SETTINGS } from "./settings";
import { TOUR } from "./tour";

export const COLS = ["en", "ja", "zh-Hans", "zh-Hant", "ko", "es", "pt", "fr", "de"] as const satisfies readonly Language[];
export const STRINGS: readonly StringRow[] = [...SHELL, ...INBOX, ...ITEM, ...THREAD, ...SETTINGS, ...TOUR];
