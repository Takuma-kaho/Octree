import { describe, expect, it, vi } from "vitest";
import type { OctreeEvent } from "@shared/events";
import type { ImmediateOp } from "../../app/main/ops/registry";
import type { AskTurn, ItemDetail, ItemSummary, Message, ModelChoice } from "@shared/model/item";
import type { Overview } from "@shared/model/world";
import { createBackend } from "../../app/main/ops/entry";
import { createStore, once, type Change, type Port } from "../../app/renderer/store";

// 中身は本物の裏から取り、届く順番だけをテストで決める
const { overview, source } = (() => {
  const backend = createBackend({ clock: () => 1_800_000_000_000 });
  const read = <T>(op: ImmediateOp, input: object): T => {
    const reply = backend.call(op, input);
    if (!reply.ok) throw Error(reply.error.hint);
    return reply.value as T;
  };
  const got = {
    overview: read<Overview>("get_overview", {}),
    source: {
      D01: read<ItemDetail>("get_item", { item_id: "itm_D01" }),
      P01: read<ItemDetail>("get_item", { item_id: "itm_P01" })
    }
  };
  backend.close();
  return got;
})();

function harness() {
  let send: (event: OctreeEvent) => void = () => {};
  const waiting: {
    op: string;
    input: unknown;
    op_id: string | undefined;
    done: (value: unknown) => void;
    fail: (e: Error) => void;
  }[] = [];
  const port: Port = {
    call: (op, input, op_id) =>
      new Promise((done, fail) =>
        waiting.push({ op, input, op_id, done: done as (value: unknown) => void, fail })
      ),
    listen: (listener) => {
      send = listener;
      return () => {};
    }
  };
  const store = createStore(port);
  const changes: Change["type"][] = [];
  store.on((c) => changes.push(c.type));
  // いちばん古い、答えを待っている呼び出しに答える
  const answer = async (value: unknown): Promise<void> => {
    waiting.shift()?.done(value);
    await flush();
  };
  const flush = (): Promise<void> => new Promise((done) => setTimeout(done));
  const ready = async (): Promise<void> => {
    const started = store.start();
    await answer(structuredClone(overview));
    await started;
  };
  return { store, waiting, answer, flush, ready, changes, send: (e: OctreeEvent) => send(e) };
}
const change = (id: string, values: Partial<ItemSummary>): ItemSummary => {
  const item = overview.items.find((x) => x.id === id);
  if (!item) throw Error(id);
  return { ...item, ...values };
};
const say = (d: ItemDetail, seq: number, body: string): Message => {
  const [first] = d.messages;
  if (!first) throw Error("no message");
  return { ...first, id: `msg_new_${seq}`, seq, body };
};

const CHOICE: ModelChoice = {
  engine: "claude_code",
  model: "Opus 5.5",
  effort: "medium",
  speed: "standard",
  permission: "ask"
};

describe("画面の写し（store）", () => {
  it("全部を受け取る前に届いたできごとも、なくさない", async () => {
    const { store, answer, send } = harness();
    const started = store.start();
    send({ type: "item.changed", item: change("itm_D01", { title: "あとの題" }) });
    await answer(structuredClone(overview));
    await started;
    expect(store.item("itm_D01")?.title).toBe("あとの題");
  });

  it("隠したものと、送るまで待っているものは、一覧に出さない", async () => {
    const { store, ready, send } = harness();
    await ready();
    const n = store.listed().length;
    send({ type: "item.changed", item: change("itm_D01", { state: "hidden" }) });
    send({
      type: "send.waiting",
      send: {
        outbound_id: "out_x",
        item_id: "itm_D04",
        to: "佐藤",
        body: "はい",
        send_at: 0,
        undo_id: "out_x"
      }
    });
    expect(store.listed()).toHaveLength(n - 2);
    send({ type: "send.ended", outbound_id: "out_x", item_id: "itm_D04", result: "returned" });
    expect(store.listed()).toHaveLength(n - 1);
  });

  it("送れなかったら、待っているものから外して、送れなかったことを伝える", async () => {
    const { store, ready, send, changes } = harness();
    await ready();
    send({ type: "send.ended", outbound_id: "out_x", item_id: "itm_D04", result: "failed" });
    expect(changes).toContain("send_failed");
    expect(store.data.waiting_sends).toEqual([]);
  });

  it("操作の答えが先に届いても、できごとが先に届いても、新しいほうが残る", async () => {
    const { store, ready, answer, send } = harness();
    await ready();
    const first = store.call("set_priority", { item_id: "itm_D01", priority: "low" });
    await answer({ item: change("itm_D01", { priority: "low" }), undo: null, learned: null });
    await first;
    expect(store.item("itm_D01")?.priority).toBe("low");

    const second = store.call("set_priority", { item_id: "itm_D01", priority: "medium" });
    // 答えより先に、さらに新しい変更のできごとが届いた
    send({ type: "item.changed", item: change("itm_D01", { priority: "urgent" }) });
    await answer({ item: change("itm_D01", { priority: "medium" }), undo: null, learned: null });
    await second;
    expect(store.item("itm_D01")?.priority).toBe("urgent");
  });

  it("作ったものは、できごとを待たずに読める", async () => {
    const { store, ready, answer } = harness();
    await ready();
    const project = {
      id: "prj_new",
      name: "新しい",
      color: "#4F7BE0",
      icon: "dot",
      archived: false,
      folders: []
    };
    const made = store.call("create_project", {
      name: "新しい",
      color: "#4F7BE0",
      icon: "dot",
      folders: []
    });
    await answer({ project });
    await made;
    expect(store.project("prj_new")).toEqual(project);
  });

  it("断られた操作は、写しを変えない", async () => {
    const { store, ready, waiting, changes } = harness();
    await ready();
    const before = structuredClone(store.data);
    const failed = store.call("mark_done", { item_id: "itm_D01" });
    waiting.shift()?.fail(new Error("duplicate"));
    await expect(failed).rejects.toThrow("duplicate");
    expect(store.data).toEqual(before);
    expect(changes).toEqual([]);
  });

  it("開いている案件の中身が変わったら取り直し、開いていないものは取りに行かない", async () => {
    const { store, ready, answer, waiting, send } = harness();
    await ready();
    send({ type: "item.detail_changed", item_id: "itm_D01" });
    expect(waiting).toHaveLength(0);
    const opened = store.load("itm_D01");
    await answer(source.D01);
    await opened;
    send({ type: "item.detail_changed", item_id: "itm_D01" });
    expect(waiting.map((w) => w.op)).toEqual(["get_item"]);
    await answer({ ...source.D01, current_from_seq: 1 });
    expect(store.detail("itm_D01")?.current_from_seq).toBe(1);
    store.release("itm_D01");
    send({ type: "item.detail_changed", item_id: "itm_D01" });
    expect(waiting).toHaveLength(0);
  });

  it("古い get_item の答えは、あとから頼んだ答えを上書きしない", async () => {
    const { store, ready, waiting, flush } = harness();
    await ready();
    const [one, two] = [store.load("itm_D01"), store.load("itm_D01")];
    const [first, second] = waiting.splice(0);
    second?.done({ ...source.D01, current_from_seq: 2 });
    await flush();
    first?.done({ ...source.D01, current_from_seq: 9 });
    await Promise.all([one, two]);
    expect(store.detail("itm_D01")?.current_from_seq).toBe(2);
  });

  it("取りに行っているあいだに中身が変わったら、答えを使わずに取り直す", async () => {
    const { store, ready, answer, waiting, send } = harness();
    await ready();
    const opened = store.load("itm_D01");
    send({ type: "item.detail_changed", item_id: "itm_D01" });
    await answer({ ...source.D01, current_from_seq: 1 }); // 変わる前に作られた答え
    expect(store.detail("itm_D01")).toBeUndefined();
    expect(waiting.map((w) => w.op)).toEqual(["get_item"]);
    await answer({ ...source.D01, current_from_seq: 2 });
    expect((await opened).current_from_seq).toBe(2);
    expect(store.detail("itm_D01")?.current_from_seq).toBe(2);
    expect(waiting).toHaveLength(0);
  });

  it("あとから取りに行ったものがあれば、先に頼んだほうも、その新しい答えを受け取る", async () => {
    const { store, ready, waiting, flush } = harness();
    await ready();
    const [one, two] = [store.load("itm_D01"), store.load("itm_D01")];
    const [first, second] = waiting.splice(0);
    first?.done({ ...source.D01, current_from_seq: 1 });
    await flush();
    expect(store.detail("itm_D01")).toBeUndefined();
    second?.done({ ...source.D01, current_from_seq: 2 });
    expect((await Promise.all([one, two])).map((d) => d.current_from_seq)).toEqual([2, 2]);
  });

  it("取りに行っているあいだに届いた一覧の1行は、古い答えの1行で戻さない", async () => {
    const { store, ready, answer, send } = harness();
    await ready();
    const opened = store.load("itm_D01");
    send({ type: "item.changed", item: change("itm_D01", { state: "done" }) });
    await answer(source.D01);
    expect((await opened).item.state).toBe("done");
  });

  it("閉じたあとに届いた get_item の答えは、残さない", async () => {
    const { store, ready, answer } = harness();
    await ready();
    const opened = store.load("itm_D01");
    store.release("itm_D01");
    await answer(source.D01);
    await opened;
    expect(store.detail("itm_D01")).toBeUndefined();
  });

  it("取り直しているあいだに届いた1通をなくさず、もう一度取りに行く", async () => {
    const { store, ready, answer, waiting, send } = harness();
    await ready();
    const opened = store.load("itm_P01");
    await answer(source.P01);
    await opened;
    send({ type: "item.detail_changed", item_id: "itm_P01" });
    const message = say(source.P01, 99, "新しい一文");
    send({ type: "thread.message", item_id: "itm_P01", message });
    await answer(source.P01); // この1通より前に作られた答え
    expect(store.detail("itm_P01")?.messages.at(-1)?.body).toBe("新しい一文");
    expect(waiting.map((w) => w.op)).toEqual(["get_item"]);
    await answer({ ...source.P01, messages: [...source.P01.messages, message] });
    expect(store.detail("itm_P01")?.messages.filter((m) => m.id === message.id)).toHaveLength(1);
    expect(waiting).toHaveLength(0);
  });

  it("描き終わった画像と「いま何をしているか」を、取り直した古い答えで戻さない", async () => {
    const { store, ready, answer, send } = harness();
    await ready();
    const image = (src: string | null): Message => ({
      ...say(source.P01, 99, ""),
      image: { name: "画像", src }
    });
    const before = { ...source.P01, messages: [...source.P01.messages, image(null)] };
    const opened = store.load("itm_P01");
    await answer(before);
    await opened;
    send({ type: "item.detail_changed", item_id: "itm_P01" });
    send({ type: "thread.message", item_id: "itm_P01", message: image("demo:0") });
    const doing = { kind: "running", text: "npm test" } as const;
    send({ type: "run.doing", item_id: "itm_P01", doing });
    await answer(before);
    expect(store.detail("itm_P01")?.messages.at(-1)?.image?.src).toBe("demo:0");
    expect(store.detail("itm_P01")?.run?.doing).toEqual(doing);
  });

  it("相談の1往復も、できごとのほうが新しければ、あとから届いた答えで戻さない", async () => {
    const { store, ready, answer, waiting, send, flush } = harness();
    await ready();
    const opened = store.load("itm_D01");
    await answer(source.D01);
    await opened;
    const item_id = "itm_D01";
    const turn = (state: AskTurn["state"]): AskTurn => ({
      id: "ask_1",
      chat_id: "chat_1",
      seq: 1,
      question: "なぜ？",
      attachments: [],
      engine: "claude_code",
      model: "Opus",
      answer: "",
      format: "markdown",
      state,
      at: 1
    });
    const states = (): string[] | undefined => store.detail(item_id)?.ask.turns.map((t) => t.state);
    const asked = store.call("stop_ask", { turn_id: "ask_1", shown_answer: "" });
    send({ type: "ask.changed", item_id, turn: turn("answering") });
    send({ type: "ask.changed", item_id, turn: turn("stopped") });
    await answer({ turn: turn("answering") });
    await asked;
    expect(states()).toEqual(["stopped"]);
    // 取り直した中身が、できごとより前に作られていても同じ
    const again = store.load(item_id);
    send({ type: "ask.changed", item_id, turn: turn("stopped") });
    await answer({ ...source.D01, ask: { ...source.D01.ask, turns: [turn("answering")] } });
    await again;
    expect(states()).toEqual(["stopped"]);
    waiting.splice(0);
    await flush();
  });

  it("送り直したものは、同じ番号で渡し、はじめの答えではなく、いまの中身を写しに入れる", async () => {
    const { store, ready, answer, waiting } = harness();
    await ready();
    const input = { item_id: "itm_P01", body: "続けて", attachments: [], choice: CHOICE };
    const again = store.send("reply_thread", input, "ui_1", true);
    expect(waiting[0]?.op_id).toBe("ui_1");
    // はじめに受けたときの答え。そのあとに終わっている
    await answer({ item: change("itm_P01", { work_state: "working" }), message: source.P01.messages[0] });
    expect(waiting.map((w) => w.op)).toEqual(["get_item"]);
    await answer({ ...source.P01, item: change("itm_P01", { state: "done", work_state: null }) });
    await again;
    expect(store.item("itm_P01")?.state).toBe("done");
    // 一覧に並ぶものは、もう届いている新しいほうを残す
    const [rule] = store.data.rules;
    if (!rule) throw Error("rule");
    const saved = store.send("save_rule", { id: null, text: rule.text, enabled: true }, "ui_2", true);
    await answer({ rule: { ...rule, text: "前の文" } });
    await saved;
    expect(store.data.rules[0]?.text).toBe(rule.text);
  });

  it("送る前に確かめるときは、取りに行くあいだに変わったら取り直し、取り直せなければ失敗する", async () => {
    const { store, ready, answer, waiting, send, flush } = harness();
    await ready();
    const open = store.load("itm_D01");
    await answer(source.D01);
    await open;
    const draft = (body: string): ItemDetail => ({ ...source.D01, rule_note: body }) as ItemDetail;
    // 待つあいだに変わり、その取り直しだけが失敗した
    const lost = store.confirm("itm_D01");
    const result = expect(lost).rejects.toThrow("lost");
    send({ type: "item.detail_changed", item_id: "itm_D01" });
    waiting.splice(1, 1)[0]?.fail(new Error("lost"));
    await flush();
    await answer(draft("前の中身"));
    waiting.shift()?.fail(new Error("lost"));
    await result;
    // 変わらなくなった答えを返す
    const ok = store.confirm("itm_D01");
    send({ type: "item.detail_changed", item_id: "itm_D01" });
    await answer(draft("前の中身"));
    await answer(draft("いまの中身"));
    if (waiting.length) await answer(draft("いまの中身"));
    expect(await ok).toEqual(draft("いまの中身"));
  });

  it("同じ id の1通は、足さずに入れ替える", async () => {
    const { store, ready, answer, send } = harness();
    await ready();
    const opened = store.load("itm_P01");
    await answer(source.P01);
    await opened;
    const n = source.P01.messages.length;
    send({ type: "thread.message", item_id: "itm_P01", message: say(source.P01, 99, "書きかけ") });
    send({ type: "thread.message", item_id: "itm_P01", message: say(source.P01, 99, "書き終わり") });
    expect(store.detail("itm_P01")?.messages).toHaveLength(n + 1);
    expect(store.detail("itm_P01")?.messages.at(-1)?.body).toBe("書き終わり");
  });
});

it("同じ名前の仕事は、前のものが終わるまで2回目を受けない", async () => {
  let finish = (): void => {};
  const work = vi.fn(() => new Promise<string>((done) => (finish = () => done("ok"))));
  const first = once("item:1", work);
  expect(await once("item:1", work)).toBeUndefined();
  finish();
  expect(await first).toBe("ok");
  void once("item:1", work);
  expect(work).toHaveBeenCalledTimes(2);
  // 断られても、次は受ける
  await expect(once("item:2", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(await once("item:2", () => Promise.resolve(1))).toBe(1);
});

it("作業の変化だけで開いた案件の現在の作業を入れ替える", async () => {
  const { store, ready, answer, send, waiting } = harness();
  await ready();
  const item_id = "itm_P01";
  const open = store.load(item_id);
  await answer(source.P01);
  await open;
  for (const doing of [{ kind: "drawing" as const, text: "画像" }, null]) {
    send({ type: "run.doing", item_id, doing });
    expect(store.detail(item_id)?.run?.doing).toEqual(doing);
  }
  expect(waiting).toHaveLength(0);
});
