import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { OctreeEvent } from "@shared/events";
import { all, one, run, transaction } from "../../app/main/db";
import { changeSettings } from "../../app/main/db/settings";
import { services } from "../../app/main/ops/services";
import { createTidy } from "../../app/main/ops/tidy";
import { fixture } from "./fixture";

const DAY = 86_400_000;
function setup() {
  const { db, call } = fixture();
  let now = 1800000000000;
  const events: OctreeEvent[] = [];
  const tidy = createTidy(
    db,
    () => now,
    (e) => events.push(e)
  );
  const left = () => all(db, "SELECT id FROM items ORDER BY id").map((r) => String(r.id));
  return {
    db,
    call,
    events,
    left,
    // 1日分の片付けを、終わるまで
    day: (ms = DAY) => {
      now += ms;
      for (let i = 0; i < 20; i++) tidy();
    },
    age: (id: string, state: string, days: number) => {
      run(
        db,
        "UPDATE items SET state=?,work_state=NULL,state_changed_at=? WHERE id=?",
        state,
        now - days * DAY,
        id
      );
      run(db, "UPDATE runs SET state='succeeded',copy_path=NULL,resume_at=NULL WHERE item_id=?", id);
      run(db, "UPDATE outbound SET state='sent' WHERE item_id=?", id);
      run(db, "UPDATE effect_outbox SET status='succeeded'");
    }
  };
}

it("見本の全部の案件を、つながったものごと消せる。設定・決まり・自動の作業は残る", () => {
  const { db, left, age, day, events } = setup();
  const kept = () =>
    ["settings", "rules", "automations", "projects", "connectors", "agents"].map(
      (t) => one(db, `SELECT count(*) n FROM ${t}`)?.n
    );
  const before = kept(),
    ids = left();
  expect(ids.length).toBeGreaterThan(20);
  for (const id of ids) age(id, "done", 91);
  day();
  expect(left()).toEqual([]);
  for (const table of [
    "messages",
    "runs",
    "run_events",
    "decisions",
    "options",
    "artifacts",
    "outbound",
    "search_index"
  ])
    expect(one(db, `SELECT count(*) n FROM ${table}`)?.n).toBe(0);
  expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  expect(kept()).toEqual(before);
  expect(events.flatMap((e) => (e.type === "items.removed" ? e.ids : [])).sort()).toEqual(ids);
});

it("設定の期間を守る。非表示は30日。判断待ちと進行中は、どれだけ古くても残る", () => {
  const { db, left, age, day } = setup();
  const [a, b, c, d, e, f] = left() as [string, string, string, string, string, string];
  age(a, "done", 88);
  age(b, "done", 95);
  age(c, "hidden", 31);
  age(d, "hidden", 20);
  age(e, "needs_decision", 400);
  age(f, "in_progress", 400);
  day();
  expect(left()).toEqual(expect.arrayContaining([a, d, e, f]));
  expect(left()).not.toContain(b);
  expect(left()).not.toContain(c);
  changeSettings(db, { keep_done: "forever" }, 0);
  day(100 * DAY);
  expect(left()).toContain(a);
  changeSettings(db, { keep_done: "30" }, 0);
  day();
  expect(left()).not.toContain(a);
});

it("手元に変更が残るコピー、送っている途中、続きの予約があるものは残す", () => {
  const { db, left, age, day } = setup();
  const ids = all(db, "SELECT DISTINCT item_id FROM runs LIMIT 3").map((r) => String(r.item_id));
  for (const id of ids) age(id, "done", 200);
  const [copy, soon, moving] = ids as [string, string, string];
  run(db, "UPDATE runs SET copy_path='/copies/x' WHERE item_id=?", copy);
  run(db, "UPDATE runs SET state='stopped',resume_at=1 WHERE item_id=?", soon);
  run(db, "UPDATE runs SET state='working' WHERE item_id=?", moving);
  day();
  expect(left()).toEqual(expect.arrayContaining(ids));
});

it("添付のファイルも消す。自動の作業がまだ使っている添付は、案件ごと残す", () => {
  const { db, left, age, day } = setup();
  const { storage } = services(db);
  const [a, b] = left() as [string, string];
  const save = (id: string) =>
    transaction(db, () => storage.write(id, "art_x" + id, "bin", Buffer.from("x")));
  const mine = save(a),
    shared = save(b);
  run(
    db,
    "UPDATE automations SET files=? WHERE id=(SELECT id FROM automations LIMIT 1)",
    JSON.stringify([{ kind: "file", name: "x", src: "file:" + shared }])
  );
  age(a, "done", 200);
  age(b, "done", 200);
  day();
  expect(left()).not.toContain(a);
  expect(existsSync(join(storage.root, mine))).toBe(false);
  expect(left()).toContain(b);
  expect(existsSync(join(storage.root, shared))).toBe(true);
});
