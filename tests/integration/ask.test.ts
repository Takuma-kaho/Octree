import { services } from "../../app/main/ops/services";
import { expect, it, vi } from "vitest";
import { one } from "../../app/main/db";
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
const comment = { artifact_id: "art_D01_1", path: "src/sync/queue.ts", line: 13, body: "変数を変えて" };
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
it("考え中の停止とリセットは古い回答を届けない。下書きと汎用の回答を使い分ける", () => {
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
  expect(call("get_item", { item_id: "itm_D06" }).ask.turns[0]?.answer).toContain("Go with this plan");
  call("ask", ask);
  call("reset_ask", { item_id: ask.item_id });
  const n = events().length;
  advance(4000);
  expect(events()).toHaveLength(n);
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
  expect(call("get_item", key)).toMatchObject({ pins: [], ask: { turns: [] } });
});
it("差分コメントを作業に渡し、画像案を選択・追加する", () => {
  const { call, invoke, db, advance } = fixture();
  expect(call("comment_on_diff", comment).message).toMatchObject({
    label: "src/sync/queue.ts:13",
    body: comment.body
  });
  advance(0);
  expect(one(db, "SELECT event_type FROM run_events WHERE run_id='run_D01'")?.event_type).toBe(
    "prompt_engine"
  );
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
  for (const name of ["add_pin", "comment_on_diff", "pick_variant", "make_another"])
    expect(invoke(name, { ...pin, ...comment, artifact_id: "bad", index: 0 })).toMatchObject(missing);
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
    ["resume_ask", { turn_id: turn.id }],
    ["comment_on_diff", comment]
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

it("停止中に残した差分コメントは再開してから渡す", () => {
  const { call, advance, db } = fixture();
  const key = { item_id: "itm_D01" };
  call("stop_run", key);
  call("comment_on_diff", comment);
  advance(5000);
  const delivered = () => one(db, "SELECT event_type FROM run_events WHERE run_id='run_D01'");
  expect(delivered()).toBeUndefined();
  call("resume_run", key);
  advance(0);
  expect(delivered()?.event_type).toBe("prompt_engine");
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
