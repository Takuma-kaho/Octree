import { ModeMismatch } from "../platform/sample";
import type { Language } from "@shared/model/settings";
import { insert, one, transaction, type Db } from "../db";
import { changeSettings } from "../db/settings";
import { setCount, streakKey } from "../db/learning";
import { nextActivity } from "./content";
import { reindex } from "../db/search";
import { agents, automations, clients, connectors, projects, rules, servers } from "./world";
import { artifacts, items, messages, options } from "./items";

function friday(now: number) {
  const next = new Date(now);
  next.setHours(17, 0, 0, 0);
  next.setDate(next.getDate() + ((12 - next.getDay()) % 7));
  if (next.getTime() <= now) next.setDate(next.getDate() + 7);
  return next.getTime();
}

export function seed(db: Db, now: number, language: Language, requested?: "live" | "demo") {
  const ago = (minutes: number) => now - minutes * 60000;
  const populate = () => {
    const saved = one(db, "SELECT mode FROM database_mode")?.mode;
    if (saved && requested && saved !== requested) throw new ModeMismatch();
    const mode = saved ?? requested ?? "demo";
    if (!saved) insert(db, "database_mode", { singleton: 1, mode });
    if (one(db, "SELECT 1 FROM settings UNION ALL SELECT 1 FROM items LIMIT 1")) return;
    // ほかの設定は、変えたものだけを残す（はじめの値は getSettings が補う）
    changeSettings(db, { language }, now);
    if (mode === "live") {
      // checked_at が空ならまだ調べていない。調査前には起動できない。
      for (const [id, engine] of [
        ["agt_01", "claude_code"],
        ["agt_02", "codex"]
      ])
        insert(db, "agents", {
          id,
          engine,
          state: "not_installed",
          enabled: true,
          models: [],
          hidden_models: [],
          efforts: [],
          usage: []
        });
      return;
    }
    // 見本は、試作品とくらべられるように、束ねずに1行ずつ並べる
    changeSettings(db, { group_by: "none" }, now);
    for (const { folders, ...p } of projects) {
      insert(db, "projects", p);
      folders.forEach((path, seq) =>
        insert(db, "project_folders", {
          id: p.id + "_" + seq,
          project_id: p.id,
          path,
          seq,
          created_by_app: false
        })
      );
    }
    for (const { minutes, scopes, selected, ...c } of connectors) {
      insert(db, "connectors", { ...c, checked_at: ago(minutes) });
      for (const scope of scopes)
        insert(db, "connector_scopes", { connector_id: c.id, scope, selected: selected.includes(scope) });
      insert(db, "sync_state", { connector_id: c.id, state: "idle" });
    }
    for (const a of agents) insert(db, "agents", { ...a, checked_at: ago(1) });
    for (const s of servers) insert(db, "mcp_servers", s);
    for (const { minutes, ...client } of clients)
      insert(db, "client_apps", { ...client, last_used_at: ago(minutes), connected_at: ago(minutes) });
    for (const { minutes, ...a } of automations)
      insert(db, "automations", {
        ...a,
        engine: "claude_code",
        model: "Opus 5.5",
        effort: "medium",
        speed: "standard",
        permission: "auto",
        files: [],
        last_run_at: minutes ? ago(minutes) : null,
        time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        next_run_at: minutes ? null : friday(now)
      });
    for (const { minutes, ...r } of rules)
      insert(db, "rules", {
        ...r,
        last_hit_at: ago(minutes),
        created_at: ago(10080 + Number(r.id.slice(-1)))
      });
    setCount(db, streakKey("con_01", "佐藤 美咲"), 5);
    for (const { minutes, waiting_for, ...item } of items) {
      const at = ago(minutes),
        suffix = item.id.slice(4);
      const trust = item.connector_id ? "external_untrusted" : "local_workspace";
      insert(db, "items", {
        ask_reads: "提案と、これまでのやり取り",
        ask_suggestions: ["くわしく説明して", "前提は合ってる？", "あなたならどうする？"],
        ...item,
        arrived_at: at,
        state_changed_at: at
      });
      const thread = messages.filter((m) => m.item_id === item.id);
      for (const { minutes, ...m } of thread)
        insert(db, "messages", {
          failed: false,
          ...m,
          work: m.work?.agents
            ? {
                ...m.work,
                agents: m.work.agents.map((a) => ({
                  ...a,
                  started_at: ago(a.started_at),
                  ended_at: a.ended_at === null ? null : ago(a.ended_at)
                }))
              }
            : (m.work ?? null),
          model: m.engine ? (m.engine === "codex" ? "GPT-5.5" : "Opus 5.5") : null,
          trust: m.author_kind === "user" ? "user" : trust,
          at: ago(minutes)
        });
      for (const a of artifacts.filter((a) => a.item_id === item.id))
        insert(db, "artifacts", {
          ...a,
          trust,
          kind: a.data.kind,
          name: a.data.kind === "prototype" ? "予約フォーム" : a.name,
          pages: a.data.kind === "prototype" ? ["入力", "確認", "完了"] : null
        });
      if (item.agent_id) {
        insert(db, "runs", {
          id: "run_" + suffix,
          item_id: item.id,
          agent_id: item.agent_id,
          started_by: suffix === "C05" ? "automation" : "user",
          model: item.source === "codex" ? "GPT-5.5" : "Opus 5.5",
          effort: "medium",
          speed: "standard",
          permission: "auto",
          trust,
          state:
            item.work_state ??
            (item.state === "done" || item.reason === "fyi"
              ? "succeeded"
              : suffix === "D09"
                ? "failed"
                : "waiting_user"),
          doing: nextActivity(item.id),
          started_at: ago(thread[0]?.minutes ?? minutes),
          waiting_for: waiting_for ?? null
        });
      }
      if (item.state === "needs_decision") {
        const proposalId = "prp_" + suffix;
        insert(db, "proposals", {
          id: proposalId,
          item_id: item.id,
          question: thread.findLast((m) => m.headline)?.headline ?? item.title,
          state: "open",
          created_at: at
        });
        for (const o of options.filter((o) => o.proposal_id === proposalId)) insert(db, "options", o);
      }
      if (item.state === "done" && suffix !== "C05") {
        insert(db, "decisions", {
          id: "dec_" + suffix,
          item_id: item.id,
          kind: suffix === "C01" ? "reply" : suffix === "C04" ? "done" : "approve",
          decided_by: "user",
          reply_text: thread.find((m) => m.to)?.body ?? null,
          commit_at: at,
          at: at - 4000
        });
      }
      reindex(db, item.id);
    }
    seedHistory(db, ago);
  };
  if (db.isTransaction) populate();
  else transaction(db, populate);
}
function seedHistory(db: Db, ago: (minutes: number) => number) {
  const requests = [
    ["D03", "command", "npm install sharp", "pending"],
    ["D02", "question", "どの案にする？", "pending"],
    ["P01", "file_change", "色の設定ファイルを書き換える", "answered", "allow_session", "user"],
    ["C02", "network", "アイコンの素材を取りに行く", "answered", "allow_once", "engine"],
    ["P02", "tool", "画面を撮る道具を使う", "expired"],
    ["W01", "command", "rm -rf build", "answered", "deny", "user"],
    ["C02", "command", "古い作業の続き", "cancelled"]
  ] as const;
  requests.forEach(([key, kind, text, state, answer, answered_by], i) => {
    const engine_options =
      i === 0
        ? ["allow_once", "allow_session", "deny"].map((answer, i) => ({
            option_id: "opt_D03_" + (i + 1),
            answer
          }))
        : [];
    insert(db, "requests", {
      id: "req_0" + (i + 1),
      item_id: "itm_" + key,
      run_id: "run_" + key,
      kind,
      detail: { text },
      engine_options,
      state,
      answer: answer ?? null,
      answered_by: answered_by ?? null,
      created_at: ago(items.find((x) => x.id === "itm_" + key)!.minutes)
    });
  });
  const history = [
    ["C01", "con_01", "sent"],
    ["C03", "con_03", "sent"],
    ["C04", "con_02", "failed"],
    ["C01", "con_01", "cancelled"]
  ] as const;
  history.forEach(([key, connector_id, state], i) => {
    const item = items.find((x) => x.id === "itm_" + key)!;
    const at = ago(item.minutes);
    insert(db, "outbound", {
      id: "out_0" + (i + 1),
      item_id: item.id,
      decision_id: "dec_" + key,
      connector_id,
      kind: key === "C03" ? "post" : "send_reply",
      level: "human_first",
      trust: item.connector_id ? "external_untrusted" : "local_workspace",
      to: item.sender_name,
      payload: { body: messages.find((m) => m.item_id === item.id && m.to)?.body ?? item.title },
      state,
      send_after: at,
      idempotency_key: "demo_" + i,
      sent_at: state === "sent" ? at : null
    });
  });
}
