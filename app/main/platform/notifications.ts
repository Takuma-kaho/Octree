import { ENGINE_NAMES } from "@shared/engines";
import type { Engine } from "@shared/codes";
import type { OctreeEvent } from "@shared/events";
import { COLS, STOPPED, WAITING } from "@shared/notifications";
import { all, one, type Db } from "../db";
import { getSettings } from "../db/settings";

export interface Notice {
  title: string;
  body: string;
  subtitle?: string;
  silent: boolean;
}
export interface Desktop {
  ask(): void;
  focused(): boolean;
  show(notice: Notice, item: string | null): () => void;
  badge(count: number): void;
  login(enabled: boolean): void;
}

export function denied(error: string) {
  return /notificationsNotAllowed|notifications are not allowed|UNErrorDomain[ "':,=]*(?:code[ :=]*|error )?1\b/i.test(
    error
  );
}

function short(text: string) {
  return Array.from(
    text
      .slice(0, 512)
      .replace(/[\s\p{Cc}]+/gu, " ")
      .trim()
  )
    .slice(0, 100)
    .join("");
}
function minutes(time: string) {
  const [hour, minute] = time.split(":");
  return Number(hour) * 60 + Number(minute);
}

export function notifications(db: Db, desktop: Desktop, clock = Date.now) {
  let prefs = getSettings(db);
  const waiting = new Map<string, { title: string; body: string; engine: Engine | null; urgent: boolean }>();
  const visible = new Map<string | null, () => void>();
  let lastDay = "";
  function quiet(at: number) {
    const from = minutes(prefs.quiet_from),
      to = minutes(prefs.quiet_to);
    return prefs.quiet_hours && (from > to ? at >= from || at < to : at >= from && at < to);
  }
  function allowed(urgent: boolean) {
    return prefs.notify === "all" || (prefs.notify === "urgent" && urgent);
  }
  function clear(id: string | null) {
    visible.get(id)?.();
    visible.delete(id);
  }
  function badge() {
    desktop.badge(prefs.notify !== "off" && prefs.badge ? waiting.size : 0);
  }
  function read(id: string, title: string, priority: string) {
    const row = one(
      db,
      `SELECT
      (SELECT question FROM proposals WHERE item_id=? AND state='open') AS question,
      (SELECT a.engine FROM requests q JOIN runs r ON q.run_id=r.id JOIN agents a ON r.agent_id=a.id
        WHERE q.item_id=? AND q.state='pending' LIMIT 1) AS engine`,
      id,
      id
    );
    const body = short(title);
    return {
      title: short(String(row?.question ?? "")) || body,
      body,
      engine: (row?.engine ?? null) as Engine | null,
      urgent: priority === "high" || priority === "urgent"
    };
  }
  function reset() {
    for (const id of visible.keys()) clear(id);
    waiting.clear();
    for (const row of all(
      db,
      "SELECT id,title,priority FROM items WHERE state='needs_decision' AND deleted_at IS NULL"
    )) {
      const id = String(row.id);
      waiting.set(id, read(id, String(row.title), String(row.priority)));
    }
    prefs = getSettings(db);
    badge();
    desktop.login(prefs.open_at_login);
  }
  reset();
  function emit(event: OctreeEvent) {
    if (event.type === "data.deleted") return reset();
    if (event.type === "settings.changed") {
      const old = prefs;
      prefs = event.settings;
      if (old.notify === "off" && prefs.notify !== "off") desktop.ask();
      if (old.badge !== prefs.badge || (old.notify === "off") !== (prefs.notify === "off")) badge();
      if (old.open_at_login !== prefs.open_at_login) desktop.login(prefs.open_at_login);
      return;
    }
    if (event.type !== "item.changed") return;
    const { id, state, title, priority } = event.item;
    if (state !== "needs_decision") {
      if (waiting.delete(id)) badge();
      clear(id);
      return;
    }
    const before = waiting.get(id),
      next = read(id, title, priority);
    waiting.set(id, next);
    if (!before) badge();
    if (before && before.title === next.title && before.body === next.body && before.engine === next.engine)
      return;
    clear(id);
    const now = new Date(clock());
    if (
      event.restored ||
      !allowed(next.urgent) ||
      desktop.focused() ||
      (!next.engine && quiet(now.getHours() * 60 + now.getMinutes()))
    )
      return;
    const notice: Notice = { title: next.title, body: next.body, silent: !prefs.sound };
    if (next.engine)
      notice.subtitle = STOPPED[COLS.indexOf(prefs.language)]!.replace("{x}", ENGINE_NAMES[next.engine]);
    visible.set(id, desktop.show(notice, id));
  }
  function tick() {
    if (!prefs.morning_summary || prefs.notify === "off") return;
    const now = new Date(clock()),
      at = now.getHours() * 60 + now.getMinutes();
    if (at !== minutes(prefs.morning_summary_at) || lastDay === now.toDateString()) return;
    lastDay = now.toDateString();
    if (quiet(at) || desktop.focused()) return;
    const count = [...waiting.values()].filter((x) => allowed(x.urgent)).length;
    if (!count) return;
    clear(null);
    const body = WAITING[COLS.indexOf(prefs.language)]!.replace("{n}", String(count));
    visible.set(null, desktop.show({ title: "Octree", body, silent: !prefs.sound }, null));
  }
  return { emit, tick };
}
