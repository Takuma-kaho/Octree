import { aiOps } from "./ai";
import type { z } from "zod";
import type { ErrorCode } from "../codes";
import { askOps } from "./ask";
import { itemOps } from "./items";
import { threadOps } from "./threads";
import { worldOps } from "./world";

// すべての操作の定義。画面の入口も、AI の道具も、ここから作る（内部設計書 3-4）
export const OPS = { ...aiOps, ...itemOps, ...askOps, ...threadOps, ...worldOps };

export type OpName = keyof typeof OPS;
export type OpInput<N extends OpName> = z.input<(typeof OPS)[N]["input"]>;
export type OpParsed<N extends OpName> = z.output<(typeof OPS)[N]["input"]>;
export type OpOutput<N extends OpName> = z.output<(typeof OPS)[N]["output"]>;

export const isOpName = (name: string): name is OpName => Object.hasOwn(OPS, name);

// 操作の失敗。hint には、次に何ができるかを書く（コーディング規約 4-2）。本文や鍵は入れない
export interface OpFailure {
  code: ErrorCode;
  hint: string;
}
// 窓のあいだでは例外がそのまま渡らないので、結果に包んで返す
export type OpReply<T = unknown> = { ok: true; value: T } | { ok: false; error: OpFailure };
