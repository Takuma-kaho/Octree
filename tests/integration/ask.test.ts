import { readFileSync } from "node:fs";
import { join } from "node:path";
import { all, one } from "../../app/main/db";
import { exportData } from "../../app/main/files/export";
import { present } from "../../app/main/mcp/results";
import { services } from "../../app/main/ops/services";
import { expect, it, vi } from "vitest";
import { fixture } from "./fixture";

const choice = {
  engine: "claude_code",
  model: "Opus 5.5",
  permission: "auto",
  effort: "medium",
  speed: "standard"
} as const;
const ask = { item_id: "itm_D11", question: "電話の理由", choice, attachments: [], replace_turn_id: null };
const pin = { artifact_id: "art_D11_1", page: 0, path: "form", fx: 0.1, fy: 0.4, x: 33, y: 72 };
const missing = { error: { code: "not_found" } },
  invalid = { error: { code: "invalid_request" } };
const post = { artifact_id: "art_D07_1" };
it("考え中を先に出し、回答の表示途中で止め、続けてから同じ場所を置き換える", () => {
  const { call, advance, events } = fixture();
  const { turn } = call("ask", ask);
  expect(turn).toMatchObject({ state: "answering", answer: "", format: "demo_html" });
  const key = { turn_id: turn.id },
    turns = () => call("get_item", { item_id: ask.item_id }).ask.turns;
  advance(1699);
  expect(turns()[0]?.state).toBe("answering");
  advance(801);
  const answer = turns()[0]!.answer;
  expect(answer).toContain("当日に遅れる");
  const shown_answer = answer.slice(0, 9);
  expect(call("stop_ask", { ...key, shown_answer }).turn.answer).toBe(shown_answer);
  advance(5000);
  expect(turns()[0]?.state).toBe("stopped");
  call("resume_ask", key);
  advance(2600);
  expect(turns()[0]).toMatchObject({ answer, state: "done" });
  expect(call("use_as_reply", key)).toEqual({
    body: "電話番号は任意にして、メールを必須にして。",
    target: "reply"
  });
  call("ask", { ...ask, question: "途中でやめる？", replace_turn_id: turn.id });
  advance(2600);
  expect(turns()).toHaveLength(1);
  expect(turns()[0]?.answer).toContain("<table>");
  expect(events.filter((e) => e.type === "ask.changed").map((e) => e.turn.state)).toEqual([
    "answering",
    "done",
    "stopped",
    "done",
    "answering",
    "done"
  ]);
});
it("停止中の回答は届かない。新しい相談に切り替えても前の回答は続く", () => {
  const { call, advance, events: allEvents } = fixture();
  const events = () => allEvents.filter((e) => e.type !== "run.doing");
  const { turn } = call("ask", { ...ask, item_id: "itm_D04", question: "不明" });
  const key = { turn_id: turn.id };
  call("stop_ask", { ...key, shown_answer: "" });
  advance(4000);
  expect(events().at(-1)).toMatchObject({ type: "ask.changed", turn: { state: "stopped", answer: "" } });
  const reply = call("use_as_reply", key);
  expect(reply.target).toBe("draft");
  expect(reply.body).toContain("写真ありがとうございます");
  call("resume_ask", key);
  advance(4000);
  expect(events().at(-1)).toMatchObject({
    turn: { answer: "<p>その点も含めて、判断に要る材料を確認しました。ほかに気になることはありますか？</p>" }
  });
  call("ask", { ...ask, item_id: "itm_D06" });
  advance(3000);
  expect(call("get_item", { item_id: "itm_D06" }).ask.turns[0]?.answer).toContain(
    "おすすめは1つ目の選択肢です"
  );
  const item = { item_id: ask.item_id };
  const first = call("ask", ask).turn;
  call("reset_ask", item);
  const next = call("ask", { ...ask, question: "別の質問" }).turn;
  advance(4000);
  expect(call("get_item", item).ask).toMatchObject({
    chat_id: next.chat_id,
    turns: [{ id: next.id, state: "done" }],
    chats: [{ id: next.chat_id }, { id: first.chat_id }]
  });
  call("open_ask_chat", { ...item, chat_id: first.chat_id });
  expect(call("get_item", item).ask.turns).toMatchObject([{ id: first.id, state: "done" }]);
  const follow = call("ask", { ...ask, question: "続き" }).turn;
  expect(follow.chat_id).toBe(first.chat_id);
  expect(call("get_item", item).ask.chats.map((c) => c.title)).toEqual([ask.question, "別の質問"]);
});
it("送信済みのピンの番号は固定し、未送信だけを詰める", () => {
  const { call, invoke, advance } = fixture();
  const first = call("add_pin", pin).pins[0]!;
  const second = call("add_pin", pin).pins[1]!;
  call("add_pin", pin);
  call("ask", { ...ask, attachments: [{ kind: "pin", pin_id: first.id }] });
  expect(invoke("remove_pin", { pin_id: first.id })).toMatchObject({ error: { code: "duplicate" } });
  expect(call("remove_pin", { pin_id: second.id }).pins.map((p) => [p.n, p.sent])).toEqual([
    [1, true],
    [2, false]
  ]);
  advance(3000);
  const key = { item_id: ask.item_id };
  expect(call("get_item", key).ask.turns[0]?.answer).toContain("Pin 1 の場所");
  call("reset_ask", key);
  const { chats } = call("get_item", key).ask;
  // 前のチャットのピンは、そのチャットのものとして残る。番号は、新しいチャットで1から
  const fresh = call("get_item", key);
  expect(fresh.ask).toMatchObject({ chat_id: null, turns: [] });
  expect(fresh.pins.map((p) => p.chat_id)).toEqual([chats[0]!.id, chats[0]!.id]);
  const shown = () => {
    const { pins, ask } = call("get_item", key);
    return pins.filter((p) => p.chat_id === ask.chat_id);
  };
  const draft = call("add_pin", pin).pins;
  expect(draft).toMatchObject([{ n: 1, sent: false }]);
  expect(invoke("ask", { ...ask, attachments: [{ kind: "pin", pin_id: first.id }] })).toMatchObject(missing);
  call("add_pin", pin);
  const left = call("remove_pin", { pin_id: draft[0]!.id }).pins;
  expect(left).toMatchObject([{ n: 1, sent: false }]);
  const chat_id = chats[0]!.id;
  expect(invoke("open_ask_chat", { item_id: "itm_D01", chat_id })).toMatchObject(missing);
  call("open_ask_chat", { ...key, chat_id });
  expect(invoke("remove_pin", { pin_id: left[0]!.id })).toMatchObject(missing);
  expect(shown()).toMatchObject([
    { id: first.id, n: 1, sent: true },
    { n: 2, sent: false }
  ]);
  call("reset_ask", key);
  expect(shown()).toEqual(left);
  call("reset_ask", key);
  expect(shown()).toEqual([]);
  expect(call("get_item", key).ask).toMatchObject({ chats, chat_id: null });
});
it("画像案を選択・追加する", () => {
  const { call, invoke } = fixture();
  expect(invoke("pick_variant", { ...post, index: 3 })).toMatchObject(invalid);
  expect(call("pick_variant", { ...post, index: 1 }).artifact.content).toMatchObject({ chosen_image: 1 });
  expect(call("make_another", post).artifact.content).toMatchObject({
    chosen_image: 3,
    images: ["Gradient", "Light", "Dark", "Simple"].map((name, i) => ({ name, src: `demo:${i}` }))
  });
  expect(call("get_artifact", post).content).toMatchObject({ chosen_image: 3 });
});
it("見つからない相談・成果物と利用できないエンジンを断る", () => {
  const { invoke, call, db } = fixture();
  for (const name of ["stop_ask", "resume_ask", "use_as_reply"])
    expect(invoke(name, { turn_id: "bad", shown_answer: "" })).toMatchObject(missing);
  for (const name of ["ask", "reset_ask"])
    expect(invoke(name, { ...ask, item_id: "bad" })).toMatchObject(missing);
  for (const name of ["add_pin", "pick_variant", "make_another"])
    expect(invoke(name, { ...pin, artifact_id: "bad", index: 0 })).toMatchObject(missing);
  expect(invoke("remove_pin", { pin_id: "bad" })).toMatchObject(missing);
  expect(invoke("ask", { ...ask, question: " " })).toMatchObject(invalid);
  const { turn } = call("ask", ask);
  expect(invoke("ask", { ...ask, item_id: "itm_D01", replace_turn_id: turn.id })).toMatchObject(missing);
  call("stop_ask", { turn_id: turn.id, shown_answer: "" });
  db.exec(`UPDATE agents SET usage=json_set(usage,'$[0].percent',100) WHERE id='agt_01'`);
  for (const [op, input] of [
    ["ask", ask],
    ["make_another", post]
  ] as const)
    expect(invoke(op, input)).toMatchObject({ error: { code: "usage_exhausted" } });
  call("sign_out_engine", { engine_id: "agt_01" });
  for (const [op, input] of [
    ["ask", ask],
    ["make_another", post],
    ["resume_ask", { turn_id: turn.id }]
  ] as const)
    expect(invoke(op, input)).toMatchObject({ error: { code: "agent_unavailable" } });
});

it("表示途中の回答に差し込まれたHTMLを実行可能な形で保存しない", () => {
  const { call } = fixture();
  const { turn } = call("ask", ask);
  call("stop_ask", { turn_id: turn.id, shown_answer: '<img src=x onerror="alert(1)">' });
  expect(call("get_item", { item_id: ask.item_id }).ask.turns[0]?.answer).toBe(
    '&lt;img src=x onerror="alert(1)">'
  );
});
it("考え中の再開は同じ速度と考える量で頼む", () => {
  const { call, db } = fixture();
  const spy = vi.spyOn(services(db).engine, "ask");
  const { turn } = call("ask", { ...ask, choice: { ...choice, effort: "high", speed: "fast" } });
  call("stop_ask", { turn_id: turn.id, shown_answer: "" });
  call("resume_ask", { turn_id: turn.id });
  expect(spy.mock.calls[1]?.[2]).toEqual({ ...choice, permission: "ask", effort: "high", speed: "fast" });
});

it("やり直すとき、付けたものを渡さなければ、前に付けた画像とピンをそのまま使う", () => {
  const { call, advance } = fixture();
  const pin_id = call("add_pin", pin).pins[0]?.id ?? "";
  const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const { turn } = call("ask", {
    ...ask,
    question: "",
    attachments: [
      { kind: "pin", pin_id },
      { kind: "image", name: "画面.png", mime: "image/png", data }
    ]
  });
  advance(2600);
  const again = call("ask", { ...ask, question: "", replace_turn_id: turn.id }).turn;
  expect(again.attachments).toEqual(turn.attachments);
  advance(2600);
  expect(call("get_item", { item_id: ask.item_id }).ask.turns[0]?.answer).toContain(
    "Pin 1 の場所についてですね。画像も見ました。"
  );
});

it("開いていない相談の停止・再開・やり直し・返信は元の相談だけに反映する", () => {
  const { db, call, advance } = fixture();
  const key = { item_id: ask.item_id };
  const first = call("ask", ask).turn;
  const id = { turn_id: first.id };
  call("ask", { ...ask, question: "続き" });
  const stopAsk = vi.fn(() => "");
  services(db).engine.stopAsk = stopAsk;
  call("reset_ask", key);
  expect(stopAsk).not.toHaveBeenCalled();
  delete services(db).engine.stopAsk;
  const next = call("ask", { ...ask, question: "別の質問" }).turn;
  expect(call("stop_ask", { ...id, shown_answer: "" }).turn.state).toBe("stopped");
  expect(call("resume_ask", id).turn.chat_id).toBe(first.chat_id);
  advance(3000);
  expect(call("use_as_reply", id).target).toBe("reply");
  db.exec("UPDATE ask_turns SET compaction='done'");
  const retry = call("ask", { ...ask, question: "修正", replace_turn_id: first.id }).turn;
  expect(retry).toMatchObject({ chat_id: first.chat_id, compaction: null });
  expect(call("get_item", key).ask).toMatchObject({
    chat_id: next.chat_id,
    turns: [{ id: next.id }],
    chats: [{ title: "修正" }, { title: "別の質問" }]
  });
  call("open_ask_chat", { ...key, chat_id: first.chat_id });
  expect(call("get_item", key).ask.turns).toMatchObject([
    { id: first.id, question: "修正" },
    { question: "続き" }
  ]);
});

it("作業やほかのアプリには前の相談を見せず、MCPには相談自体を載せない", () => {
  const { db, call, invoke } = fixture();
  const key = { item_id: ask.item_id };
  const first = call("ask", ask).turn;
  call("reset_ask", key);
  const next = call("ask", { ...ask, question: "いまの質問" }).turn;
  db.prepare("UPDATE messages SET attachments=? WHERE item_id=?").run(
    JSON.stringify([{ kind: "chat", name: first.question, src: first.chat_id }]),
    key.item_id
  );
  expect(call("get_item", key).messages[0]?.attachments[0]?.src).toBe(first.chat_id);
  for (const caller of [
    { actor: "agent", id: "run_P01" },
    { actor: "other_app", id: "cli_01" }
  ] as const) {
    const reply = invoke("get_item", key, caller);
    if (!reply.ok) throw Error(reply.error.code);
    expect(reply.value).toMatchObject({ ask: { chat_id: null, chats: [], turns: [] } });
    for (const secret of [first.question, next.question, first.chat_id, next.chat_id])
      expect(JSON.stringify(reply.value)).not.toContain(secret);
    const mcp = present(db, caller.id, "get_item", reply.value, 0, key, caller);
    expect(JSON.stringify(mcp)).not.toContain(next.question);
    expect(invoke("open_ask_chat", { ...key, chat_id: first.chat_id }, caller).ok).toBe(false);
  }
});

it("過去の相談の添付も復旧・書き出しの対象にし、全消去ではすべて消す", () => {
  const { db, call } = fixture();
  const key = { item_id: ask.item_id };
  const { storage } = services(db);
  const file = {
    kind: "file",
    name: "memo.txt",
    mime: "text/plain",
    data: Buffer.from("private memo").toString("base64")
  } as const;
  const pin_id = call("add_pin", pin).pins[0]!.id;
  const first = call("ask", { ...ask, question: "", attachments: [file, { kind: "pin", pin_id }] }).turn;
  call("reset_ask", key);
  const next = call("ask", ask).turn;
  expect(call("get_item", key).ask.chats.map((c) => c.title)).toEqual([ask.question, file.name]);
  storage.recover();
  const zip = join(storage.dir, "test.zip");
  exportData(db, storage.root, zip, 1800000000000, "test");
  const data = readFileSync(zip);
  const body = data.subarray(41, 41 + data.readUInt32LE(18)).toString();
  const { items } = JSON.parse(body) as { items: { id: string }[] };
  expect(items.find((item) => item.id === ask.item_id)).toMatchObject({
    ask: { chat_id: next.chat_id, turns: [first, next] },
    pins: [{ chat_id: first.chat_id, id: pin_id }]
  });
  expect(data.includes("private memo")).toBe(true);
  call("delete_all", {});
  for (const table of ["ask_chats", "ask_turns", "pins", "demo_answers"])
    expect(one(db, `SELECT 1 FROM ${table}`)).toBeUndefined();
  expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
});
