import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { createBackend } from "../../app/main/ops/entry";
import { fixture } from "./fixture";
import { one } from "../../app/main/db";
import type { Sender } from "../../app/main/ops/outbox";

const person = { connector_id: "con_01", target: "佐藤 美咲", kind: "send_reply" } as const;
const input = { item_id: "itm_D04", option_id: "opt_D04_1", draft_body: null };
it("受領直後の停止から再起動しても確認が済むまで再送しない", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-"));
  let now = 1800000000000,
    sends = 0,
    checks = 0,
    key = "";
  const sender: Sender = {
    lookup(token) {
      checks++;
      return token === key ? "delivered" : null;
    },
    send(delivery) {
      sends++;
      key = delivery.idempotency_key;
      throw Error("受領直後の停止");
    }
  };
  const opts = { path: join(dir, "app.db"), clock: () => now, sender };
  try {
    const first = createBackend(opts);
    expect(first.call("decide", input).ok).toBe(true);
    now += 9999;
    first.tick();
    expect(sends).toBe(0);
    now++;
    first.tick();
    first.close();
    const next = createBackend(opts);
    try {
      now += 29999;
      next.tick();
      expect(checks).toBe(0);
      now++;
      next.tick();
      next.tick();
      expect(checks).toBe(1);
      expect(sends).toBe(1);
      expect(one(next.db, "SELECT state,external_id FROM outbound WHERE item_id='itm_D04'")).toMatchObject({
        state: "sent",
        external_id: "delivered"
      });
    } finally {
      next.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("本人が決めたものには設定変更を適用しない", () => {
  const { call, advance, db } = fixture();
  call("set_policy", { ...person, level: "grace" });
  call("decide", input);
  expect(call("set_policy", { ...person, level: "human_first" }).returned_item_ids).toEqual([]);
  advance(10000);
  expect(one(db, "SELECT state FROM outbound WHERE item_id='itm_D04'")?.state).toBe("sent");
});
it.each(["direct", "grace"] as const)("12秒後の新着は一度だけ、%s の時刻どおりに送る", (level) => {
  const { call, advance, db, events } = fixture();
  call("set_policy", { ...person, level });
  call("decide", input);
  advance(11999);
  expect(call("get_overview", {}).items).toHaveLength(24);
  advance(1);
  if (level === "grace") {
    expect(events.some((e) => e.type === "send.waiting")).toBe(true);
    advance(29999);
    expect(one(db, "SELECT count(*) n FROM demo_deliveries")?.n).toBe(1);
    advance(1);
  }
  advance(60000);
  expect(call("get_overview", {}).items).toHaveLength(25);
  expect(one(db, "SELECT count(*) n FROM demo_deliveries")?.n).toBe(2);
});
it("送信直前に作業が止まっていれば送らない", () => {
  const { call, advance, db } = fixture();
  call("set_policy", { ...person, level: "grace" });
  call("decide", input);
  advance(12000);
  const send = call("get_overview", {}).waiting_sends[0]!;
  db.prepare("UPDATE runs SET state='stopped' WHERE item_id=?").run(send.item_id);
  advance(30000);
  expect(call("get_item", { item_id: send.item_id }).item.state).toBe("needs_decision");
  expect(one(db, "SELECT count(*) n FROM demo_deliveries")?.n).toBe(1);
});
it("送信待ちの時点では送信済みと表示せず、通知のIDで取り消せる", () => {
  const { call, advance, db } = fixture();
  call("set_policy", { ...person, level: "grace" });
  call("decide", input);
  advance(12000);
  const send = call("get_overview", {}).waiting_sends[0]!;
  expect(call("get_item", { item_id: send.item_id }).item.outcome).toBeNull();
  expect(call("undo", { undo_id: send.outbound_id }).item.state).toBe("needs_decision");
  advance(60000);
  expect(one(db, "SELECT count(*) n FROM demo_deliveries")?.n).toBe(1);
});
it("同名でも相手のアドレスが変わっていれば送らない", () => {
  const { call, advance, db } = fixture();
  call("set_policy", { ...person, level: "grace" });
  call("decide", input);
  advance(12000);
  const send = call("get_overview", {}).waiting_sends[0]!;
  db.prepare(
    "UPDATE messages SET author_address='another@example.org' WHERE author_kind='person' AND item_id=?"
  ).run(send.item_id);
  advance(30000);
  expect(call("get_item", { item_id: send.item_id }).item.state).toBe("needs_decision");
  expect(one(db, "SELECT count(*) n FROM demo_deliveries")?.n).toBe(1);
});
it("送信の受領拒否を通知し、再実行しない", () => {
  const events: string[] = [];
  let now = 1800000000000,
    attempts = 0;
  const backend = createBackend({
    clock: () => now,
    sender: {
      lookup: () => null,
      send: () => {
        attempts++;
        return null;
      }
    },
    emit: (e) => {
      if (e.type === "send.ended") events.push(e.result);
    }
  });
  try {
    backend.call("decide", input);
    now += 10000;
    backend.tick();
    now += 60000;
    backend.tick();
    expect(attempts).toBe(1);
    expect(events).toEqual(["failed"]);
    expect(one(backend.db, "SELECT state FROM outbound WHERE item_id='itm_D04'")?.state).toBe("failed");
  } finally {
    backend.close();
  }
});

const reply = { item_id: "itm_D04", body: "自分で書いた返事", choice: null, attachments: [] };
it("自分で書いた返事では連続回数もデモの新着も変えない", () => {
  const { call, advance, db } = fixture();
  call("set_policy", { ...person, level: "grace" });
  call("reply", reply);
  advance(12000);
  expect(call("get_item", { item_id: reply.item_id }).sending?.streak).toBe(5);
  expect(one(db, "SELECT 1 FROM effect_outbox WHERE kind='demo_arrival'")).toBeUndefined();
  expect(call("get_overview", {}).items).toHaveLength(24);
});

it("投稿文は送信内容にだけ使い、判断には選んだPostを残す", () => {
  const { call, db } = fixture();
  const item_id = "itm_D07";
  call("decide", { item_id, option_id: "opt_D07_1", draft_body: null });
  expect(call("get_item", { item_id }).decision).toMatchObject({ chosen_label: "Post", reply_text: null });
  expect(
    one(db, "SELECT json_extract(payload,'$.body') body FROM outbound WHERE item_id=?", item_id)?.body
  ).toBeTruthy();
});

it("期限切れなら本人の返信と判断は受け付け、AIには許さない", () => {
  const { call, invoke, db } = fixture();
  const message = { ...reply, item_id: "itm_D08" };
  expect(invoke("reply", message, { actor: "agent", id: "run_P01" })).toMatchObject({
    ok: false,
    error: { code: "not_allowed" }
  });
  expect(call("reply", message).item).toMatchObject({ state: "done", ai_line: "Sent to kenji-o" });
  db.exec("UPDATE connectors SET state='expired' WHERE id='con_01'");
  expect(call("decide", input).item.state).toBe("done");
});

it("未接続・アカウント指定なしの送信は本人でも断る", () => {
  const { invoke, db } = fixture();
  db.exec("UPDATE connectors SET state='disconnected' WHERE id='con_01'");
  expect(invoke("reply", reply)).toMatchObject({ ok: false, error: { code: "not_connected" } });
  db.exec("UPDATE options SET connector_id=NULL WHERE id='opt_D04_1'");
  expect(invoke("decide", input)).toMatchObject({ ok: false, error: { code: "not_connected" } });
  db.exec("UPDATE items SET connector_id=NULL WHERE id='itm_D04'");
  expect(invoke("reply", reply)).toMatchObject({ ok: false, error: { code: "not_connected" } });
});

it.each(["itm_D01", "itm_D04"])(
  "音声返信 %s は書き起こし中に取り消せて、人宛てだけ送信後に完了する",
  (item_id) => {
    const { call, advance } = fixture();
    const before = call("get_item", { item_id });
    const voice = { item_id, body: "声での返事" };
    const first = call("reply_by_voice", voice);
    expect(first.item).toMatchObject({ state: "in_progress", ai_line: "Transcribing reply", outcome: null });
    advance(3999);
    call("undo", { undo_id: first.undo!.id });
    expect(call("get_item", { item_id })).toEqual(before);
    call("reply_by_voice", voice);
    advance(item_id === "itm_D04" ? 10000 : 4000);
    expect(call("get_item", { item_id }).item).toMatchObject(
      item_id === "itm_D04"
        ? { state: "done", ai_line: "Sent to 佐藤 美咲", outcome: "replied", work_state: null }
        : { state: "in_progress" }
    );
  }
);

it.each(["decide", "reply", "reply_by_voice"] as const)(
  "本人の %s が拒否されたら書いた文と提案を戻し、失敗だけ通知する",
  (op) => {
    let now = 1800000000000;
    const results: string[] = [];
    const backend = createBackend({
      clock: () => now,
      sender: { lookup: () => null, send: () => null },
      emit: (e) => {
        if (e.type === "send.ended") results.push(e.result);
      }
    });
    try {
      const { call, tick } = backend;
      expect(call(op, op === "decide" ? { ...input, draft_body: reply.body } : reply).ok).toBe(true);
      now += 10000;
      tick();
      expect(call("get_item", { item_id: input.item_id })).toMatchObject({
        value: {
          item: { state: "needs_decision", outcome: null, ai_line: "返信の下書きあり" },
          draft: { body: reply.body },
          proposal: { id: "prp_D04" },
          decision: null,
          sending: { streak: 5 }
        }
      });
      expect(results).toEqual(["failed"]);
      expect(call("search", { query: reply.body })).toMatchObject({
        value: { items: [{ item: { id: input.item_id } }] }
      });
    } finally {
      backend.close();
    }
  }
);

it("担当が交代した後の送信結果は古い担当が書き込めない", () => {
  let now = 1800000000000;
  const backend = createBackend({
    clock: () => now,
    sender: {
      lookup: () => null,
      send() {
        backend.db.exec("UPDATE effect_outbox SET lease_owner='new_worker' WHERE status='running'");
        return "old_result";
      }
    }
  });
  try {
    const { call, tick, db } = backend;
    expect(call("decide", input).ok).toBe(true);
    now += 10000;
    tick();
    expect(one(db, "SELECT state,external_id FROM outbound WHERE item_id=?", input.item_id)).toMatchObject({
      state: "sending",
      external_id: null
    });
    expect(one(db, "SELECT status FROM effect_outbox WHERE lease_owner='new_worker'")?.status).toBe(
      "running"
    );
  } finally {
    backend.close();
  }
});

it("送信中の停止後、未着でも許可が変わっていたら再送しない", () => {
  let now = 1800000000000,
    attempts = 0,
    checks = 0;
  const backend = createBackend({
    clock: () => now,
    review: () => true,
    sender: {
      lookup() {
        checks++;
        return null;
      },
      send() {
        attempts++;
        throw Error("未着のまま停止");
      }
    }
  });
  try {
    const { call, tick, db } = backend;
    expect(call("set_policy", { ...person, level: "direct" }).ok).toBe(true);
    expect(call("reply", reply, { actor: "agent", id: "run_P01" }).ok).toBe(true);
    tick();
    expect(attempts).toBe(1);
    expect(call("set_policy", { ...person, level: "human_first" }).ok).toBe(true);
    now += 30000;
    tick();
    expect(checks).toBe(1);
    expect(attempts).toBe(1);
    expect(one(db, "SELECT state FROM outbound WHERE item_id=?", input.item_id)?.state).toBe("cancelled");
    expect(one(db, "SELECT count(*) n FROM logs WHERE op='send_cancelled'")?.n).toBe(1);
  } finally {
    backend.close();
  }
});

it("再起動で任せた送信の猶予と取り消し期限を30秒取り直す", () => {
  const dir = mkdtempSync(join(tmpdir(), "octree-"));
  let now = 1800000000000;
  const options = { path: join(dir, "app.db"), clock: () => now, review: () => true };
  try {
    const first = createBackend(options);
    try {
      expect(first.call("set_policy", { ...person, level: "grace" }).ok).toBe(true);
      expect(first.call("reply", reply, { actor: "agent", id: "run_P01" }).ok).toBe(true);
      expect(first.call("reply", { ...reply, item_id: "itm_D05" }).ok).toBe(true);
    } finally {
      first.close();
    }
    now += 60000;
    const second = createBackend(options);
    try {
      const { db, call, tick } = second;
      tick();
      expect(one(db, "SELECT state FROM outbound WHERE item_id='itm_D05'")?.state).toBe("sent");
      const send = one(
        db,
        `SELECT o.id,o.state,o.send_after,d.commit_at,u.until,e.available_at FROM outbound o JOIN decisions d ON o.decision_id=d.id JOIN undo_changes u ON u.id=d.id JOIN effect_outbox e ON e.op_id=u.op_id WHERE o.item_id=?`,
        input.item_id
      );
      const until = now + 30000;
      expect(send).toMatchObject({
        state: "waiting",
        send_after: until,
        commit_at: until,
        until,
        available_at: until
      });
      now += 29999;
      tick();
      expect(call("undo", { undo_id: send!.id })).toMatchObject({
        ok: true,
        value: { item: { state: "needs_decision" } }
      });
    } finally {
      second.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("元の相手と待機中の送信先が違えば、送信直前に止めて記録する", () => {
  const { call, advance, db } = fixture();
  call("set_policy", { ...person, level: "grace" });
  call("decide", input);
  advance(12000);
  const send = call("get_overview", {}).waiting_sends[0]!;
  db.prepare(`UPDATE outbound SET "to"='別の相手' WHERE id=?`).run(send.outbound_id);
  advance(30000);
  expect(one(db, "SELECT state FROM outbound WHERE id=?", send.outbound_id)?.state).toBe("cancelled");
  expect(one(db, "SELECT op FROM logs WHERE target_id=?", send.outbound_id)?.op).toBe("send_cancelled");
  expect(one(db, "SELECT count(*) n FROM demo_deliveries")?.n).toBe(1);
});

it("作業IDのないマージも停止で判断待ちに戻り、送られない", () => {
  const { call, db, advance } = fixture();
  const key = { item_id: "itm_D01" };
  call("decide", { ...key, option_id: "opt_D01_1", draft_body: null });
  expect(one(db, "SELECT run_id FROM outbound WHERE item_id='itm_D01'")?.run_id).toBeNull();
  advance(3999);
  call("stop_run", key);
  advance(30000);
  expect(call("get_item", key)).toMatchObject({
    decision: null,
    item: { state: "needs_decision", outcome: null, work_state: null },
    proposal: { id: "prp_D01" }
  });
  expect(one(db, "SELECT count(*) n FROM demo_deliveries")?.n).toBe(0);
});
it("送信待ちの自動返信を停止すると下書きを残して判断待ちに戻す", () => {
  const { call, db, advance } = fixture();
  call("set_policy", { ...person, level: "grace" });
  call("decide", input);
  advance(12000);
  const send = call("get_overview", {}).waiting_sends[0]!;
  const key = { item_id: send.item_id };
  call("stop_run", key);
  advance(30000);
  expect(call("get_item", key)).toMatchObject({
    decision: null,
    item: { state: "needs_decision" },
    draft: { body: send.body }
  });
  expect(one(db, "SELECT count(*) n FROM demo_deliveries")?.n).toBe(1);
});
it("受領不明のマージは停止後に未着が分かっても送り直さない", () => {
  let now = 0,
    sends = 0;
  const b = createBackend({
    clock: () => now,
    sender: {
      lookup: () => null,
      send() {
        sends++;
        throw Error("未確認");
      }
    }
  });
  try {
    const key = { item_id: "itm_D01" };
    expect(b.call("decide", { ...key, option_id: "opt_D01_1", draft_body: null }).ok).toBe(true);
    now += 10000;
    b.tick();
    expect(b.call("stop_run", key).ok).toBe(true);
    now += 30000;
    b.tick();
    expect(sends).toBe(1);
    expect(b.call("get_item", key)).toMatchObject({ value: { item: { state: "needs_decision" } } });
  } finally {
    b.close();
  }
});
