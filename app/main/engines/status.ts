// 手元のエンジンの状態を調べて、データベースの表に写す（外部インターフェース設計 3-1）
import type { OctreeEvent } from "@shared/events";
import type { Engine } from "@shared/codes";
import { one, transaction, update, type Db } from "../db";
import { changeSettings, getSettings } from "../db/settings";
import { engines } from "../db/world";
import { publish } from "../events";
import type { EngineHost, EngineProbe } from "./types";

const INSTALL: Partial<Record<Engine, string>> = {
  claude_code: "curl -fsSL https://claude.ai/install.sh | bash",
  codex: "npm install -g @openai/codex"
};
const WINDOWS: Record<string, string> = { PT5H: "Every 5 hours", P7D: "This week" };
// 訳の表にある形にする
function resets(at: number | null, now: number) {
  if (at === null) return "";
  const d = new Date(at),
    time = d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0");
  return d.toDateString() === new Date(now).toDateString()
    ? "Resets at " + time
    : `Resets ${d.getMonth() + 1}/${d.getDate()} ${time}`;
}
export function createStatus(
  db: Db,
  host: EngineHost,
  clock: () => number,
  emit?: (event: OctreeEvent) => void
) {
  let running: Promise<void> | null = null;
  function save(p: EngineProbe) {
    const events: OctreeEvent[] = [],
      now = clock();
    transaction(db, () => {
      const row = one(db, "SELECT id FROM agents WHERE engine=?", p.engine);
      if (!row) return;
      update(db, "agents", String(row.id), {
        state: p.state,
        version: p.version,
        latest_version: p.version,
        account: p.account,
        plan_label: p.plan,
        install_command: INSTALL[p.engine] ?? null,
        checked_at: now,
        // サインアウト中は取れない。前に分かったものを残す
        ...(p.models.length ? { models: p.models, efforts: p.efforts } : {}),
        ...(p.state === "available"
          ? {
              usage: p.usage.map((u) => ({
                window: WINDOWS[u.window] ?? u.window,
                percent: u.percent,
                resets: resets(u.resets_at, now)
              }))
            }
          : {})
      });
      const { default_model } = getSettings(db),
        ready = engines(db).filter((e) => e.enabled && e.state === "available" && e.models.length);
      const mine = ready.find((e) => e.engine === default_model.engine) ?? ready[0],
        first = mine?.models[0];
      // はじめのモデルが、手元のエンジンにない名前なら、エンジンのはじめのものにする
      if (mine && first && !mine.models.some((m) => m.name === default_model.model)) {
        const settings = changeSettings(
          db,
          { default_model: { ...default_model, engine: mine.engine, model: first.name } },
          now
        );
        events.push({ type: "settings.changed", settings });
      }
      events.push({ type: "world.changed", lists: { engines: engines(db) } });
    });
    publish(events, emit);
  }
  return {
    // 1つが遅くても、分かったものから出す
    check: (): Promise<void> => {
      running ??= Promise.all(
        (["claude_code", "codex"] as const).map(async (engine) => save(await host.probe(engine)))
      )
        .then(() => {})
        .finally(() => (running = null));
      return running;
    }
  };
}
