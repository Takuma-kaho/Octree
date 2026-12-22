// 画面の文字の訳（9言語）。1行が1つの文字：[English, 日本語, 简体中文, 繁體中文, 한국어, Español, Português, Français, Deutsch]
// - 英語は画面に出るとおりに書く（’ や “” もそのまま）。ちがうと訳されず英語のまま出る
// - 変わる部分は {n}（数）・{t}（時刻）・{x} などの型。{x} の中身も、この表にあれば訳される
// - 場所ごとにファイルを分けている（ここで1つにまとめる）
import { SHELL } from "./shell.js";
import { INBOX } from "./inbox.js";
import { ITEM } from "./item.js";
import { THREAD } from "./thread.js";
import { SETTINGS } from "./settings.js";
import { TOUR } from "./tour.js";

export const COLS = ["en", "ja", "zh-Hans", "zh-Hant", "ko", "es", "pt", "fr", "de"];
export const STRINGS = [...SHELL, ...INBOX, ...ITEM, ...THREAD, ...SETTINGS, ...TOUR];
