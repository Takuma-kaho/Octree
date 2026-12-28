// エンジンの名前と、選べるものの調べ方。画面からも読むので、zod を持ちこまない
import type { Engine } from "./codes";

// 画面にも、エージェントに渡す文にも、この名前で出す（訳さない）。並びは、画面に出す順
export const ENGINE_NAMES: Record<Engine, string> = {
  claude_code: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode"
};
