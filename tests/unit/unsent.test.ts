import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Overview } from "@shared/model/world";
import { createBackend } from "../../app/main/ops/entry";
import { readBoxChoices, type BoxSettings } from "../../app/renderer/shell/box-choices";

// この窓に残す、書きかけのもの（画面詳細設計 2-2）。窓の保存場所だけを、テストの中に置く
let kept: Map<string, string>;
beforeEach(() => {
  kept = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k)
  });
  vi.stubGlobal("window", globalThis);
});
afterEach(() => vi.unstubAllGlobals());
// アプリを開き直したことにする（残したものを、はじめから読む）
const reopen = async () => {
  vi.resetModules();
  return {
    ...(await import("../../app/renderer/shell/drafts")),
    ...(await import("../../app/renderer/shell/edits"))
  };
};

describe("書きかけ", () => {
  it("裏が受けたものだけを消し、待つあいだに書き足した文とつけ足したものは残す", async () => {
    const { draftOf, setDraft, dropSent } = await reopen();
    const pin = { kind: "pin", id: "pin_1", n: 1, label: "Photos" } as const;
    const image = { kind: "image", name: "a.png", mime: "image/png", data: "AAAA" } as const;
    setDraft("ask:a", { text: "ひとつめ", refs: [pin] });
    // 番号を付け直すと別のものになるので、同じピンかどうかは id で見る
    const sent = { text: "ひとつめ", refs: [{ ...pin }] };
    setDraft("ask:a", { text: "ひとつめ ふたつめ", refs: [pin, image] });
    dropSent("ask:a", sent);
    expect(draftOf("ask:a")).toEqual({ text: "ふたつめ", refs: [image] });
    // 消してから書き直した文も、そのまま残す
    setDraft("ask:a", { text: "書き直し", refs: [] });
    dropSent("ask:a", sent);
    expect(draftOf("ask:a").text).toBe("書き直し");
    // 書き足していなければ、何も残らない
    setDraft("ask:a", { text: "ひとつめ", refs: [pin] });
    dropSent("ask:a", sent);
    expect(draftOf("ask:a")).toEqual({ text: "", refs: [] });
  });

  it("箱で選んだものは、文と一緒に残り、文がなくなると消える", async () => {
    const { setDraft, flushDrafts } = await reopen();
    setDraft("new", { text: "速くして" });
    setDraft("new", { choices: { set: { proj: "prj_01" } } });
    flushDrafts();
    const again = await reopen();
    expect(again.draftOf("new")).toMatchObject({ text: "速くして", choices: { set: { proj: "prj_01" } } });
    again.setDraft("new", { text: "" });
    expect(again.draftOf("new").choices).toBeUndefined();
  });

  it("下書きの直しは、すぐに残る。裏に残したら消すが、そのあとの直しは消さない", async () => {
    const { edits } = await reopen();
    edits.set("itm_D04", "直した文");
    const again = (await reopen()).edits;
    expect(again.ids()).toEqual(["itm_D04"]);
    again.set("itm_D04", "もっと直した文");
    again.drop("itm_D04", "直した文");
    expect(again.get("itm_D04")).toBe("もっと直した文");
    again.drop("itm_D04");
    expect((await reopen()).edits.ids()).toEqual([]);
    kept.set("octree.edits.v1", "{こわれた");
    expect((await reopen()).edits.ids()).toEqual([]);
  });
});

describe("箱で選んだものを読む", () => {
  const world = ((): Overview => {
    const backend = createBackend({ clock: () => 1_800_000_000_000 });
    const reply = backend.call("get_overview", {});
    backend.close();
    if (!reply.ok) throw Error(reply.error.hint);
    return reply.value as Overview;
  })();
  const fresh: BoxSettings = {
    proj: "auto",
    pri: "agent_decides",
    mode: "ask_first",
    folder: null,
    copy: true,
    repeat: null
  };
  const project = world.projects.find((p) => p.folders.length && !p.archived);
  if (!project) throw Error("project");
  const set: BoxSettings = {
    proj: project.id,
    pri: "urgent",
    mode: "background",
    folder: project.folders[0]?.id ?? null,
    copy: false,
    repeat: { kind: "weekly", days: ["tue", "fri"], date: 1, every: 2, time: "18:30" }
  };
  const choice = {
    engine: "codex",
    model: "GPT-5-Codex",
    effort: "high",
    speed: "fast",
    permission: "ask"
  } as const;
  const read = (v: unknown, at = world) => readBoxChoices(JSON.parse(JSON.stringify(v)), fresh, at);

  it("いまも選べるものは、そのまま戻る", () => {
    expect(read({ set, choice })).toEqual({ set, choice });
    expect(read({ set: { ...set, folder: "all" }, choice })?.set.folder).toBe("all");
  });
  it("なくなったプロジェクト、フォルダ、モデルは、はじめの値にする", () => {
    const gone = {
      projects: world.projects.map((p) => ({ ...p, archived: p.id === project.id })),
      engines: world.engines.map((e) => ({ ...e, models: e.models.filter((m) => m.name !== choice.model) }))
    };
    const got = readBoxChoices({ set, choice }, fresh, gone);
    expect(got).toEqual({ set: { ...set, proj: "auto", folder: null }, choice: null });
    expect(read({ set: { ...set, folder: "fld_x" }, choice })?.set.folder).toBeNull();
  });
  it("知らない形のものは使わない", () => {
    expect(readBoxChoices(undefined, fresh, world)).toBeNull();
    expect(read({ set: "x" })).toBeNull();
    expect(read({ set: { pri: 3, mode: "x", copy: "yes", repeat: { kind: "x" } }, choice: [] })).toEqual({
      set: fresh,
      choice: null
    });
  });
});
