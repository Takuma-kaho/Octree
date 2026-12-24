// 仕分けの答えを案件に書く。取り込み（connectors/intake）が、案件と1通を書いたあとに、同じ書き込みの中で呼ぶ
import type { Incoming, Sorted } from "../connectors/types";
import type { Context } from "./context";

// sorted が null なら、仕分けなし（エンジンが使えない、読ませない）
export function applySorted(ctx: Context, item_id: string, incoming: Incoming, sorted: Sorted | null): void {
  void [ctx, item_id, incoming, sorted];
}
