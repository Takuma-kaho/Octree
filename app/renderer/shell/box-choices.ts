// 新しいスレッドの箱で選んだもの（プロジェクト・フォルダ・優先度・任せ方・くり返し・モデル）。
// 書きかけの文と一緒に窓に残し、開き直したら戻す（画面詳細設計 2-2）
import { effortsOf } from "@shared/engines";
import type { Effort, Mode, Permission, Speed } from "@shared/codes";
import type { ModelChoice } from "@shared/model/item";
import type { EngineInfo, Project, Repeat } from "@shared/model/world";
import { oneOf } from "./dom";
import { PRI_ORDER, type PriChoice } from "./pri-menu";
import { DATES, DAYS, EVERY, freshRepeat, REPEAT, TIMES, type RepeatDraft } from "./repeat";

// proj の auto と pri の agent_decides は、送ったあとに裏が、書いた文から決める
export interface BoxSettings {
  proj: string;
  pri: PriChoice;
  mode: Mode;
  // プロジェクトのフォルダの id。null は、はじめのフォルダ
  folder: string | null;
  copy: boolean;
  repeat: RepeatDraft | null;
}
export interface BoxChoices {
  set: BoxSettings;
  // null なら、いまはもう選べない（設定の「新しいスレッドのモデル」から始める）
  choice: ModelChoice | null;
}

const MODES = ["ask_first", "act_and_notify", "background"] as const satisfies Mode[];
const EFFORTS = ["low", "medium", "high", "max", "xhigh"] as const satisfies Effort[];
const SPEEDS = ["standard", "fast"] as const satisfies Speed[];
const PERMISSIONS = ["ask", "edits", "auto", "full"] as const satisfies Permission[];

type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields | null => (typeof v === "object" && v !== null ? (v as Fields) : null);
const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

function readRepeat(v: unknown): RepeatDraft | null {
  const r = fields(v);
  const kind = oneOf(
    REPEAT.map(([k]) => k),
    text(r?.kind)
  );
  if (!r || !kind) return null;
  const list: unknown[] = Array.isArray(r.days) ? r.days : [];
  const repeat: Repeat = {
    kind,
    days: DAYS.map(([k]) => k).filter((k) => list.includes(k)),
    date: DATES.find((d) => d === r.date) ?? null,
    every: EVERY.find((n) => n === r.every) ?? null,
    time: oneOf(TIMES, text(r.time)) ?? null
  };
  return freshRepeat(repeat);
}
function readChoice(v: unknown, engines: EngineInfo[]): ModelChoice | null {
  const c = fields(v);
  const engine = engines.find((e) => e.engine === c?.engine);
  const model = engine?.models.find((m) => m.name === c?.model && !m.hidden);
  const efforts = effortsOf(engine, model?.name ?? "");
  // 深さを選べないモデルでは、残してあった値をそのまま持っておく
  const effort = oneOf<Effort>(efforts.length ? efforts : EFFORTS, text(c?.effort)),
    speed = oneOf(SPEEDS, text(c?.speed)),
    permission = oneOf(PERMISSIONS, text(c?.permission));
  return engine?.enabled && model && effort && speed && permission
    ? { engine: engine.engine, model: model.name, effort, speed, permission }
    : null;
}
// 残しておいたものを読む。閉じているあいだに消えたもの（プロジェクト、フォルダ、モデル）は、はじめの値にする
export function readBoxChoices(
  saved: unknown,
  fresh: BoxSettings,
  { projects, engines }: { projects: Project[]; engines: EngineInfo[] }
): BoxChoices | null {
  const at = fields(saved),
    s = fields(at?.set);
  if (!at || !s) return null;
  const project = projects.find((p) => p.id === s.proj && !p.archived);
  return {
    set: {
      proj: s.proj === "none" ? "none" : (project?.id ?? "auto"),
      pri: oneOf<PriChoice>([...PRI_ORDER, "agent_decides"], text(s.pri)) ?? fresh.pri,
      mode: oneOf(MODES, text(s.mode)) ?? fresh.mode,
      folder:
        project && (s.folder === "all" || project.folders.some((f) => f.id === s.folder))
          ? (text(s.folder) ?? null)
          : null,
      copy: typeof s.copy === "boolean" ? s.copy : fresh.copy,
      repeat: readRepeat(s.repeat)
    },
    choice: readChoice(at.choice, engines)
  };
}
