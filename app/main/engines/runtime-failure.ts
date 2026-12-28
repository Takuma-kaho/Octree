import { limitsOf, ranOut } from "@shared/engines";
import type { Option } from "@shared/model/item";
import { engines } from "../db/world";
import { sourceName } from "../db/search";
import { getItem, required, type Context } from "../ops/context";
import type { Stream } from "./runtime-stream";

export interface Problem {
  code: string | null;
  resets_at?: number | null;
  folder?: string;
  projectFolder?: boolean;
}
type Action = { label: string; recovery: NonNullable<Option["recovery"]> };

export function failure(ctx: Context, s: Stream, problem: Problem) {
  const item = getItem(ctx.db, s.item);
  const list = engines(ctx.db);
  const current = required(list.find((e) => e.engine === s.choice.engine));
  const name = sourceName({ ...item, source: current.engine });
  const other = list.find(
    (e) =>
      e.engine !== current.engine &&
      e.enabled &&
      ["available", "update_available"].includes(e.state) &&
      e.models.some((m) => !m.hidden && !ranOut(e, m.name, ctx.now))
  );
  const actions: Action[] = [];
  const retry = () => actions.push({ label: "Try again now", recovery: { kind: "retry" } });
  function handoff() {
    if (other)
      actions.push({
        label: "Continue with " + sourceName({ ...item, source: other.engine }),
        recovery: { kind: "switch", engine: other.engine }
      });
  }
  const { code, folder } = problem;
  if (folder !== undefined) {
    retry();
    if (problem.projectFolder && item.project_id)
      actions.push({
        label: "Choose another folder",
        recovery: { kind: "folder", project: item.project_id, path: folder }
      });
    return { title: "Folder not found", line: folder || "This project has no folder.", actions };
  }
  if (current.engine === "opencode" && (code === "auth_expired" || current.state === "signed_out")) {
    retry();
    handoff();
    return {
      title: "You’re signed out of " + name,
      line: "Run opencode auth login in Terminal, then try again.",
      actions
    };
  }
  if (code === "auth_expired" || code === "not_connected" || current.state === "signed_out") {
    actions.push({ label: "Sign in and continue", recovery: { kind: "sign_in", engine: current.engine } });
    handoff();
    return { title: "You’re signed out of " + name, line: "Sign in to continue this task.", actions };
  }
  if (code === "usage_exhausted" || code === "rate_limited") {
    const at = Math.max(
      problem.resets_at ?? 0,
      ...limitsOf(current, s.choice.model)
        .filter((u) => u.percent >= 100)
        .map((u) => u.resets_at ?? 0)
    );
    let line = "Try again when usage resets.";
    if (Number.isSafeInteger(at) && at > ctx.now && at <= 8640000000000000) {
      const d = new Date(at);
      const time =
        (d.toDateString() === new Date(ctx.now).toDateString()
          ? ""
          : d.getMonth() + 1 + "/" + d.getDate() + " ") +
        d.getHours() +
        ":" +
        String(d.getMinutes()).padStart(2, "0");
      line = (time.includes("/") ? "Resets " : "Resets at ") + time;
      actions.push({ label: "Continue at " + time, recovery: { kind: "schedule", at } });
    }
    handoff();
    retry();
    return { title: (current.plan || name) + " usage limit reached", line, actions };
  }
  retry();
  if (current.state === "not_installed")
    return { title: name + " is not installed", line: "Install it and try again.", actions };
  return {
    title: code === "timeout" ? name + " timed out" : name + " stopped",
    line: "Try again to continue this task.",
    actions
  };
}
