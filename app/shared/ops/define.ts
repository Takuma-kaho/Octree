import type { z } from "zod";
import type { AppLevel, ErrorCode } from "../codes";

// 操作の効き方（内部設計書 3-4）
export type Effect =
  | "read" // 読むだけ
  | "reversible" // 中だけで済み、やり直せる
  | "external" // 外へ出る。AI から呼ばれたら、任せる範囲に従う
  | "decision" // 案件を決める。同上
  | "root"; // 止める、確認への返答、鍵、上限、消す。AI からはいつも断る

export interface OpDef<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  // AI が読む説明。いつ使うか、次に何ができるかまで書く
  about: string;
  input: I;
  output: O;
  callers: {
    human: boolean;
    // 要る上限。呼べないなら false
    ai: AppLevel | false;
    auto: boolean;
  };
  effect: Effect;
  errors: readonly ErrorCode[];
}

// effect と callers は必ず書かせる。書き忘れると守りが抜けるため、型で落とす
export function defineOp<I extends z.ZodType, O extends z.ZodType>(def: OpDef<I, O>): OpDef<I, O> {
  return def;
}

export const HUMAN = { human: true, ai: false, auto: false } as const;
