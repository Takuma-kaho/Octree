// 操作が断られたときに出す文（メッセージ一覧 6章）。画面は元のまま残し、理由だけを知らせる
import type { Engine } from "@shared/codes";
import { SOURCES } from "../data/labels";
import { OpError } from "../api";
import { store } from "../store";
import { toast } from "./toast";

// to：送る相手。engine：動かそうとしたエンジン。at：つながる先の名前
export interface Aim {
  to?: string | undefined;
  engine?: Engine | undefined;
  at?: string | undefined;
}
export function failText(error: unknown, { to, engine, at }: Aim = {}): string {
  const code = error instanceof OpError ? error.code : undefined;
  if (code === "agent_unavailable" && engine) return `${SOURCES[engine].name} isn’t signed in`;
  if (code === "usage_exhausted" && engine) {
    const full = store.engine(engine)?.usage.find((u) => u.percent >= 100);
    return `${SOURCES[engine].name} plan ran out${full ? ` · ${full.resets}` : ""}`;
  }
  if (to && (code === "not_connected" || code === "auth_expired" || code === "send_failed"))
    return `Couldn’t send to ${to}`;
  if (at && (code === "not_connected" || code === "auth_expired" || code === "timeout"))
    return `Couldn’t reach ${at}`;
  return "That didn’t work. Try again.";
}
export const failed =
  (title: string, aim?: Aim) =>
  (error: unknown): void =>
    void toast(title, failText(error, aim));
// 取り消せる時間を過ぎていた
export const undoFailed =
  (title: string) =>
  (error: unknown): void =>
    void toast(
      title,
      error instanceof OpError && (error.code === "timeout" || error.code === "not_found")
        ? "Too late to undo"
        : failText(error)
    );
