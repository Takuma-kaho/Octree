import type { HostOptions } from "./process";
import type { SessionStart } from "./types";

// エンジンは、claude.ai や ChatGPT につないだカレンダーを自分で持っていることがある。残しておくと、本人が選ぶ前に
// 予定を書けてしまうので、Octree のカレンダーを使う作業では切る。この会話にだけ渡し、本人の設定は変えない
const CLAUDE = "mcp__claude_ai_Google_Calendar";
// ChatGPT の Google カレンダー（だれでも同じ ID）
const CODEX = "apps.connector_947e0d954944416db111db556030eea6.enabled";

export function claudeOptions(start: SessionStart, { isolated }: HostOptions) {
  if (start.engine !== "claude_code" || start.purpose !== "work") return {};
  return {
    // Octree の道具は、Octree が自分で守る（permissions.ts も聞かずに通す）。先に許しておかないと、
    // 自動の見張りが、切ったカレンダーの抜け道とみなして止める
    ...(start.octree_calendar ? { disallowedTools: [CLAUDE], allowedTools: ["mcp__octree"] } : {}),
    ...(isolated ? { strictMcpConfig: true } : {})
  };
}
export function codexEnv(start: SessionStart, { isolated }: HostOptions): NodeJS.ProcessEnv {
  const config = {
    ...(start.octree_calendar ? { [CODEX]: false } : {}),
    ...(isolated ? { "features.apps": false } : {})
  };
  return Object.keys(config).length ? { CODEX_CONFIG: JSON.stringify(config) } : {};
}
