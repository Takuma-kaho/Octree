import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ref } from "../../app/renderer/shell/composer";
import type { Box, Press } from "../../app/renderer/shell/send";

// 送る・残す・作るの共通の部品（画面詳細設計 2-6）。裏の答えだけを、テストの中で決める
type Call = { op: string; input: Record<string, unknown>; done: (v: unknown) => void; lose: () => void };
let kept: Map<string, string>;
let calls: Call[];
beforeEach(() => {
  kept = new Map();
  calls = [];
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k)
  });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("octree", {
    call: (op: string, input: Record<string, unknown>) =>
      new Promise((done, fail) =>
        calls.push({
          op,
          input,
          done: (value) => done({ ok: true, value }),
          lose: () => fail(new Error("lost"))
        })
      )
  });
});
afterEach(() => vi.unstubAllGlobals());

const load = async () => {
  vi.resetModules();
  return {
    ...(await import("../../app/renderer/shell/send")),
    ...(await import("../../app/renderer/shell/drafts"))
  };
};
const flush = (): Promise<void> => new Promise((done) => setTimeout(done));
const image = (name: string) => ({ kind: "image", name, mime: "image/png", data: name }) as const;
const KEY = "ask:a";
// 決まりを足す操作を借りる（引数がいちばん少ない）。付けたものは、名前だけを文に入れる
const go = (sent: Press) =>
  sent.send("save_rule", (refs) => ({
    id: null,
    text: [sent.text, ...refs.map((r) => ("name" in r ? r.name : "id" in r ? r.id : r.body))].join("|"),
    enabled: true
  }));
const last = (): Call => {
  const c = calls.at(-1);
  if (!c) throw Error("no call");
  return c;
};

describe("送るもの", () => {
  it("押したときの文と、そのとき読んでいたファイルだけを送る。あとから足したものは欄に残る", async () => {
    const { press, draftBox, setDraft, draftOf, readFor } = await load();
    const read = (name: string, ms: number): Promise<void> =>
      readFor(
        KEY,
        new Promise((done) =>
          setTimeout(() => {
            const ref = image(name);
            setDraft(KEY, { refs: [...draftOf(KEY).refs, ref] });
            done([ref]);
          }, ms)
        )
      );
    setDraft(KEY, { text: "これで" });
    void read("one", 20);
    const sent = press(draftBox(KEY));
    const work = go(sent);
    // 押したあとに貼ったほうが、先に読めた
    await read("two", 5);
    setDraft(KEY, { text: "これで いい？" });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(last().input.text).toBe("これで|one");
    expect(sent.untouched()).toBe(false);
    last().done({});
    await work;
    expect(draftOf(KEY)).toEqual({ text: "いい？", refs: [image("two")] });
    expect(sent.untouched()).toBe(false);
  });

  it("読んでいたファイルが1つでも読めなければ、いつ失敗しても何も送らず、全部残す", async () => {
    const { press, draftBox, setDraft, draftOf, readFor } = await load();
    setDraft(KEY, { text: "これで" });
    void readFor(KEY, Promise.resolve(null));
    const sent = press(draftBox(KEY));
    // 送るまでに、ほかのことを待っていた。失敗は、もう終わっている
    await flush();
    await flush();
    expect(await go(sent)).toBeNull();
    expect(calls).toHaveLength(0);
    expect(draftOf(KEY).text).toBe("これで");
  });

  it("読んでいるだけで、まだ何も書いていない箱も書きかけ。選んだものが残る", async () => {
    const { setDraft, draftOf, readFor } = await load();
    const work = readFor("new", new Promise((done) => setTimeout(() => done(null), 5)));
    setDraft("new", { choices: { pri: "urgent" } });
    expect(draftOf("new").choices).toEqual({ pri: "urgent" });
    await work;
    setDraft("new", {});
    expect(draftOf("new").choices).toBeUndefined();
  });

  it("空の欄からは、何も送らない。前からの画像だけが残っているときは送る", async () => {
    const { press, draftBox } = await load();
    expect(await go(press(draftBox(KEY)))).toBeNull();
    expect(calls).toHaveLength(0);
    void go(press({ ...draftBox(KEY), filled: () => true }));
    await flush();
    expect(calls).toHaveLength(1);
  });
});

describe("欄から消すもの", () => {
  const after = async (edits: string[]): Promise<string> => {
    const { press, draftBox, setDraft, draftOf } = await load();
    setDraft(KEY, { text: "続けて" });
    const work = go(press(draftBox(KEY)));
    await flush();
    for (const text of edits) setDraft(KEY, { text });
    last().done({});
    await work;
    return draftOf(KEY).text;
  };
  it("書き足していなければ全部、書き足していたら、送った分だけ", async () => {
    expect(await after([])).toBe("");
    expect(await after(["続けて 早めに"])).toBe("早めに");
    expect(await after(["続け", "続けて", "続けて早めに"])).toBe("早めに");
  });
  it("空にしてから書いた文は、同じ文字で始まっていても、同じ文でも、そのまま残す", async () => {
    expect(await after(["", "続けて確認して"])).toBe("続けて確認して");
    expect(await after(["", "続けて"])).toBe("続けて");
  });
  // 全部を選んで打ちかえたときは、窓の入力でしか分からない（tests/e2e/rewriting.spec.ts）
  it("文頭を直しても、もとの文に戻れば送った文。直したままなら、欄に残す", async () => {
    expect(await after(["x続けて", "続けて"])).toBe("");
    expect(await after(["x続けて"])).toBe("x続けて");
  });
  it("つけたものは、送ったものだけを外す。番号を付け直したピンも同じもの", async () => {
    const { press, draftBox, setDraft, draftOf } = await load();
    const pin: Ref = { kind: "pin", id: "pin_1", n: 2, label: "Photos" };
    setDraft(KEY, { text: "見て", refs: [pin] });
    const work = go(press(draftBox(KEY), { refs: [{ ...pin, n: 1 }] }));
    await flush();
    setDraft(KEY, { refs: [pin, image("three")] });
    last().done({});
    await work;
    expect(draftOf(KEY).refs).toEqual([image("three")]);
  });
  it("送っているあいだに書き直したコメントは残る。残したコメントは、窓を開き直しても読める", async () => {
    const { press, draftBox, setDraft, draftOf, flushDrafts } = await load();
    const said = (body: string): Ref => ({
      kind: "comment",
      artifact_id: "art",
      path: "a.ts",
      side: "new",
      line: 1,
      body
    });
    const kept = said("残す");
    setDraft(KEY, { refs: [kept, said("前")] });
    const work = go(press(draftBox(KEY)));
    await flush();
    setDraft(KEY, { refs: [kept, said("あと")] });
    last().done({});
    await work;
    expect(draftOf(KEY).refs).toEqual([said("あと")]);
    flushDrafts();
    expect((await load()).draftOf(KEY).refs).toEqual([said("あと")]);
  });
  it("画面に出ている欄も、同じときに直す", async () => {
    const { press, draftBox, setDraft } = await load();
    const shown: string[] = [];
    setDraft(KEY, { text: "続けて" });
    const work = go(press(draftBox(KEY, ({ text }) => shown.push(text))));
    await flush();
    setDraft(KEY, { text: "続けて次" });
    last().done({});
    await work;
    expect(shown).toEqual(["次"]);
  });
});

describe("番号", () => {
  const id = (): unknown => last().input.op_id;
  const lose = async (sent: Press): Promise<unknown> => {
    const result = expect(go(sent)).rejects.toThrow("lost");
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await flush();
    const used = id();
    last().lose();
    await result;
    return used;
  };
  it("答えが届かなかったものは同じ番号で送り直し、届いたあとは新しい番号にする", async () => {
    const { press, draftBox, setDraft } = await load();
    setDraft(KEY, { text: "続けて" });
    const first = await lose(press(draftBox(KEY)));
    expect(first).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    // 窓を開き直しても続けられる
    const again = await load();
    again.setDraft(KEY, { text: "続けて" });
    const work = go(again.press(again.draftBox(KEY)));
    await flush();
    expect(id()).toBe(first);
    last().done({});
    await work;
    again.setDraft(KEY, { text: "続けて" });
    expect(await lose(again.press(again.draftBox(KEY)))).not.toBe(first);
  });
  it("待つあいだに1文字足して消しても、同じ欄の同じ文は、同じ番号", async () => {
    const { press, draftBox, setDraft } = await load();
    setDraft(KEY, { text: "続けて" });
    const work = lose(press(draftBox(KEY)));
    setDraft(KEY, { text: "続けてx" });
    const first = await work;
    setDraft(KEY, { text: "続けて" });
    expect(await lose(press(draftBox(KEY)))).toBe(first);
  });
  it("欄を空にしたら、同じ文でも別の番号。送っている途中に空にしたときも同じ", async () => {
    const { press, draftBox, setDraft } = await load();
    setDraft(KEY, { text: "続けて" });
    const first = await lose(press(draftBox(KEY)));
    setDraft(KEY, { text: "" });
    setDraft(KEY, { text: "続けて" });
    const work = lose(press(draftBox(KEY)));
    setDraft(KEY, { text: "" });
    setDraft(KEY, { text: "続けて" });
    const second = await work;
    expect(second).not.toBe(first);
    expect(await lose(press(draftBox(KEY)))).not.toBe(second);
  });
  it("欄のないもの（例の問い、選択肢）は、欄に書いてある文と混ざらない", async () => {
    const { press, draftBox, setDraft, draftOf } = await load();
    setDraft(KEY, { text: "" });
    const chip = await lose(press(`${KEY}:chip`));
    setDraft(KEY, { text: "書いている途中" });
    expect(await lose(press(`${KEY}:chip`))).toBe(chip);
    expect(await lose(press(draftBox(KEY)))).not.toBe(chip);
    expect(draftOf(KEY).text).toBe("書いている途中");
  });
  it("鍵の入った中身は、目印も窓に残さない", async () => {
    const { press } = await load();
    const first = await lose(press("mcp", { secret: true }));
    expect(kept.has("octree.tries.v1")).toBe(false);
    expect(await lose(press("mcp", { secret: true }))).toBe(first);
  });
});

it("何も触っていないのは、同じ場所にいて、欄に何も残っていないときだけ", async () => {
  const { press, setDraft, draftBox } = await load();
  let there = true;
  setDraft(KEY, { text: "続けて" });
  const sent = press(draftBox(KEY), { stay: () => there });
  const work = go(sent);
  await flush();
  last().done({});
  await work;
  expect(sent.untouched()).toBe(true);
  there = false;
  expect(sent.untouched()).toBe(false);
  there = true;
  // 待ったあとの、もう1つの待ち時間（画面を取り直すなど）に書きはじめた
  setDraft(KEY, { text: "次" });
  expect(sent.untouched()).toBe(false);
  const box: Box = { key: "rule", read: () => ({ text: "", refs: [] }), write: () => {} };
  expect(press(box).untouched()).toBe(true);
});
