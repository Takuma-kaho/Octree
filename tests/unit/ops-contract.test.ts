import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ErrorCode } from "../../app/shared/codes";
import { OPS, type OpName } from "../../app/shared/ops";
import type { OpDef } from "../../app/shared/ops/define";
import { SETTING_DEFAULTS, Settings } from "../../app/shared/model/settings";

// 操作一覧（10_operation_list.md）にあって、まだ作っていないもの。作る段階はテスト計画書 2章
const LATER = new Set([
  "search_decisions",
  "search_connector",
  "read_connector",
  "send",
  "add_artifact",
  "ask_decision",
  "post_update",
  "get_decision",
  "wait_for_decision"
]);

interface Row {
  human: boolean;
  ai: string | undefined;
  auto: boolean | undefined;
}

// 文書の表から、操作名ごとの「人・AI・自動」を読む
function readOperationList(): Map<string, Row> {
  const rows = new Map<string, Row>();
  let head: string[] = [];
  for (const line of readFileSync("docs/02_design/01_external/10_operation_list.md", "utf8").split("\n")) {
    if (!line.startsWith("|")) {
      head = [];
      continue;
    }
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (head.length === 0) {
      head = cells;
      continue;
    }
    const cell = (name: string): string | undefined => cells[head.indexOf(name)];
    for (const [, name = ""] of (cell("操作名") ?? "").matchAll(/`([a-z_]+)`/g)) {
      rows.set(name, {
        human: cell("人")?.startsWith("○") ?? false,
        ai: cell("AI"),
        auto: head.includes("自動") ? (cell("自動")?.startsWith("○") ?? false) : undefined
      });
    }
  }
  return rows;
}

const listed = readOperationList();
const ops = Object.entries(OPS) as [OpName, OpDef][];
// 段階：「作業まで」の上限が要り、そのうえで任せる範囲に従う（操作一覧 2章）
const AI_LEVEL: Record<string, string> = { 見る: "view", 提案: "suggest", 作業: "work", 段階: "work" };

describe("操作の定義", () => {
  it("操作一覧と、過不足なく合っている", () => {
    const missing = [...listed.keys()].filter((name) => !(name in OPS) && !LATER.has(name));
    const unlisted = ops.map(([name]) => name).filter((name) => !listed.has(name));
    expect({ missing, unlisted }).toEqual({ missing: [], unlisted: [] });
  });

  it.each(ops)("%s を呼べる相手が、操作一覧と合っている", (name, def) => {
    const row = listed.get(name);
    if (!row) throw new Error(`${name} が操作一覧にない`);
    if (row.ai !== undefined) {
      const level = Object.entries(AI_LEVEL).find(([word]) => row.ai?.startsWith(word))?.[1] ?? false;
      expect(def.callers.ai).toBe(level);
      if (row.ai.startsWith("段階")) expect(["external", "decision"]).toContain(def.effect);
    }
    if (row.auto !== undefined) expect(def.callers.auto).toBe(row.auto);
  });

  it.each(ops)("%s の書き方がそろっている", (name, def) => {
    expect(name).toMatch(/^[a-z]+(_[a-z]+)*$/);
    expect(def.about).toMatch(/^[A-Z].*\.$/s);
    for (const code of def.errors) expect(ErrorCode.options).toContain(code);
    // 止める・鍵・上限などは、どの上限の AI からも呼べない（承認制御設計 4-4）
    if (def.effect === "root") expect(def.callers.ai).toBe(false);
  });
});

describe("設定", () => {
  it("はじめの値が、設定の型に合っている", () => {
    expect(Settings.parse({ ...SETTING_DEFAULTS, language: "ja" })).toMatchObject(SETTING_DEFAULTS);
  });
});
