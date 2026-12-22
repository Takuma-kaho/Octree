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
    now += 3999;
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
  advance(4000);
  expect(one(db, "SELECT state FROM outbound WHERE item_id='itm_D04'")?.state).toBe("sent");
});
it.each(["direct", "grace"] as const)("6秒後の新着は一度だけ、%s の時刻どおりに送る", (level) => {
  const { call, advance, db, events } = fixture();
  call("set_policy", { ...person, level });
  call("decide", input);
  advance(5999);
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
  advance(6000);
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
  advance(6000);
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
  advance(6000);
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
    now += 4000;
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
