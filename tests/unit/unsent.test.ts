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

  it("別の欄へ移すと、前の書きかけの後ろに足し、読んでいる途中のファイルも移った先に付く", async () => {
    const { setDraft, draftOf, moveDraft } = await reopen();
    const { readFor } = await import("../../app/renderer/shell/send");
    const file = (name: string) => ({ kind: "file" as const, name, mime: "text/plain", data: "" });
    setDraft("reply:a", { text: "前の文", refs: [file("1.txt")] });
    setDraft("thread:a", { text: "続き", refs: [file("2.txt")] });
    let done = (): void => {};
    const read = new Promise<void>((go) => (done = go)).then(() => {
      setDraft("thread:a", { refs: [...draftOf("thread:a").refs, file("3.txt")] });
      return [file("3.txt")];
    });
    void readFor("thread:a", read);
    const landed = vi.fn();
    expect(moveDraft("thread:a", "reply:a", landed)).toBe("前の文\n".length);
    expect(draftOf("reply:a").text).toBe("前の文\n続き");
    expect(draftOf("thread:a")).toMatchObject({ text: "", refs: [] });
    done();
    await vi.waitFor(() => expect(landed).toHaveBeenCalled());
    expect(draftOf("reply:a").refs.map((r) => "name" in r && r.name)).toEqual(["1.txt", "2.txt", "3.txt"]);
    expect(draftOf("thread:a").refs).toEqual([]);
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
