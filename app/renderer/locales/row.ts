// 訳の表の1行。9つの言語が全部そろっていないと、型の確かめで落ちる
// 並びは strings.ts の COLS と同じ
export type StringRow = readonly [
  en: string,
  ja: string,
  zhHans: string,
  zhHant: string,
  ko: string,
  es: string,
  pt: string,
  fr: string,
  de: string
];
