// エンジンの名前と、選べるものの調べ方。画面からも読むので、zod を持ちこまない
import type { Effort, Engine } from "./codes";
import type { EngineInfo } from "./model/world";

// 画面にも、エージェントに渡す文にも、この名前で出す（訳さない）。並びは、画面に出す順
export const ENGINE_NAMES: Record<Engine, string> = {
  claude_code: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  grok: "Grok"
};

// モデルごとに選べる深さが違うエンジンでは、そのモデルの分だけ
export function effortsOf(e: EngineInfo | undefined, model: string): Effort[] {
  return e?.models.find((m) => m.name === model)?.efforts ?? e?.efforts ?? [];
}
// モデルによって枠が分かれているエンジンでは、そのモデルに効くものだけ
export function limitsOf<T extends { models?: string[] | undefined }>(
  e: { usage: T[] },
  model?: string | null
) {
  return e.usage.filter((u) => !model || !u.models || u.models.includes(model));
}
export function ranOut(e: Pick<EngineInfo, "usage">, model: string | null, now: number) {
  return limitsOf(e, model).some((u) => u.percent >= 100 && (u.resets_at == null || u.resets_at > now));
}
