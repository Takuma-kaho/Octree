// 手元のエンジンの状態を調べて、データベースの表に写す（外部インターフェース設計 3-1）
import { refreshPath } from "./process";
import type { OctreeEvent } from "@shared/events";
import { Engine } from "@shared/codes";
import { effortsOf } from "@shared/engines";
import { id, insert, run, one, transaction, update, type Db } from "../db";
import { changeSettings, getSettings } from "../db/settings";
import { engines, mcpLists } from "../db/world";
import { publish } from "../events";
import type { EngineHost, EngineProbe, FoundServer, ProviderAction } from "./types";

const INSTALL: Record<Engine, string> = {
  claude_code: "curl -fsSL https://claude.ai/install.sh | bash",
  codex: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
  opencode: "curl -fsSL https://opencode.ai/install | bash",
  antigravity: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
  grok: "curl -fsSL https://x.ai/cli/unified/install.sh | bash"
};
const WINDOWS: Record<string, string> = { PT5H: "Every 5 hours", P7D: "This week", P1M: "This month" };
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
  const busy = new Set<Engine>();
  function save(p: EngineProbe, latest?: string | null) {
    if (!db.isOpen) return;
    const events: OctreeEvent[] = [],
      now = clock();
    transaction(db, () => {
      const find = () => one(db, "SELECT id,latest_version FROM agents WHERE engine=?", p.engine);
      // あとから対応したエンジンは、はじめて調べたときに表へ足す
      if (!find())
        insert(db, "agents", {
          id: id("agt"),
          engine: p.engine,
          state: "not_installed",
          enabled: true,
          models: [],
          hidden_models: [],
          efforts: [],
          usage: []
        });
      const row = find()!;
      const candidate = latest ?? row.latest_version;
      const newer =
        typeof candidate === "string" &&
        p.version &&
        candidate.localeCompare(p.version, "en", { numeric: true }) > 0
          ? candidate
          : null;
      update(db, "agents", String(row.id), {
        state: p.state === "available" && newer ? "update_available" : p.state,
        version: p.version,
        latest_version: newer ?? p.version,
        account: p.account,
        plan_label: p.plan,
        install_command: INSTALL[p.engine],
        checked_at: now,
        // サインアウト中は取れない。前に分かったものを残す
        ...(p.models.length ? { models: p.models, efforts: p.efforts } : {}),
        ...(p.state === "available"
          ? {
              usage: p.usage.map((u) => ({
                window: (u.group ? u.group + " · " : "") + (WINDOWS[u.window] ?? u.window),
                percent: u.percent,
                resets_at: u.resets_at,
                resets: resets(u.resets_at, now),
                models: u.models
              }))
            }
          : {})
      });
      const { default_model } = getSettings(db),
        ready = engines(db).filter(
          (e) => e.enabled && ["available", "update_available"].includes(e.state) && e.models.length
        );
      const mine = ready.find((e) => e.engine === default_model.engine) ?? ready[0],
        first = mine?.models.find((m) => !m.hidden);
      // はじめのモデルが、手元のエンジンにない名前なら、エンジンのはじめのものにする
      const model = mine?.models.find((m) => !m.hidden && m.name === default_model.model) ?? first;
      const efforts = effortsOf(mine, model?.name ?? "");
      const effort = efforts.includes(default_model.effort)
        ? default_model.effort
        : (efforts[0] ?? default_model.effort);
      if (
        mine &&
        model &&
        (mine.engine !== default_model.engine ||
          model.name !== default_model.model ||
          effort !== default_model.effort)
      ) {
        const settings = changeSettings(
          db,
          { default_model: { ...default_model, engine: mine.engine, model: model.name, effort } },
          now
        );
        events.push({ type: "settings.changed", settings });
      }
      events.push({ type: "world.changed", lists: { engines: engines(db) } });
    });
    publish(events, emit);
  }
  function found(lists: Map<Engine, FoundServer[]>) {
    if (!db.isOpen || !lists.size) return;
    transaction(db, () => {
      const merged = new Map<string, FoundServer & { found_in: Engine[] }>();
      function add(server: FoundServer, engine: Engine) {
        const key = server.name.toLowerCase();
        const current = merged.get(key);
        if (!current) merged.set(key, { ...server, found_in: [engine] });
        else if (current.address === server.address && !current.found_in.includes(engine))
          current.found_in.push(engine);
      }
      const previous = mcpLists(db);
      for (const server of previous.found_mcp_servers)
        for (const engine of server.found_in) if (!lists.has(engine)) add(server, engine);
      for (const [engine, servers] of lists) for (const server of servers) add(server, engine);
      run(db, "DELETE FROM mcp_servers WHERE found_in IS NOT NULL");
      for (const [key, s] of merged)
        if (!previous.mcp_servers.some((m) => m.name.toLowerCase() === key))
          insert(db, "mcp_servers", {
            id: id("mcp"),
            name: s.name,
            url: s.address,
            local: s.local,
            enabled: false,
            found_in: s.found_in,
            state: "off"
          });
    });
    publish([{ type: "world.changed", lists: mcpLists(db) }], emit);
  }
  async function refresh() {
    refreshPath();
    const lists = new Map<Engine, FoundServer[]>();
    await Promise.all(
      Engine.options.map(async (engine) => {
        const probe = await host.probe(engine);
        if (!db.isOpen) return;
        save(probe);
        if (probe.state === "not_installed") {
          lists.set(engine, []);
          return;
        }
        const now = clock();
        const due =
          host.latest &&
          run(
            db,
            "UPDATE agents SET release_checked_at=? WHERE engine=? AND (release_checked_at IS NULL OR release_checked_at<=?)",
            now,
            engine,
            now - 86400000
          ).changes;
        const [latest, servers] = await Promise.all([
          due ? host.latest?.(engine).catch(() => null) : null,
          host.discover?.(engine).catch(() => null)
        ]);
        if (latest) save(probe, latest);
        if (servers) lists.set(engine, servers);
      })
    );
    found(lists);
  }
  function check() {
    running ??= refresh().finally(() => (running = null));
    return running;
  }
  async function operate(engine: Engine, action: ProviderAction) {
    if (!host.operate || busy.has(engine)) throw Error("busy");
    busy.add(engine);
    try {
      const failure = await host.operate(engine, action).then(
        () => null,
        (error: unknown) => ({ error })
      );
      await running;
      const probe = await host.probe(engine);
      save(probe);
      if (failure) throw failure.error;
      if (
        (action === "sign_in_engine" && probe.state !== "available") ||
        (action === "sign_out_engine" && probe.state !== "signed_out")
      )
        throw Error("agent_unavailable");
    } finally {
      busy.delete(engine);
    }
  }
  return { check, operate };
}
