import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import type { EventInfo } from "@shared/model/item";
import { fakeConnector, fakeOutside, incoming } from "../../app/main/connectors/testing/fake";
import type { Incoming } from "../../app/main/connectors/types";
import { one, run } from "../../app/main/db";
import type { EngineEvent } from "../../app/main/engines/types";
import { createBackend } from "../../app/main/ops/entry";

const H = 3600000,
  T = 1800000000000;
const event = (fields: Partial<EventInfo> = {}): NonNullable<Incoming["event"]> => ({
  start: T + 24 * H,
  end: T + 25 * H,
  all_day: false,
  place: "Google Meet",
  guests: 2,
  repeats: false,
  before: null,
  cancelled: false,
  day: [],
  free: [{ start: T + 26 * H, end: T + 27 * H }],
  ...fields
});
const busy = { day: [{ title: "歯医者", start: T + 24 * H, end: T + 25 * H, overlaps: true }] };
const invite = (id: string, version = 1, fields: Partial<EventInfo> = {}): Incoming => {
  const x = incoming(id, "Google Meet", { kind: "invite", title: "打ち合わせ", event: event(fields) });
  x.messages[0]!.id = id + ":" + version;
  x.messages[0]!.at = T + version;
  return x;
};
async function fixture(draft: string | null = null) {
  const dir = mkdtempSync(join(tmpdir(), "octree-invites-"));
  const calendar = fakeConnector(),
    gmail = fakeConnector(),
    outside = fakeOutside(),
    secrets = new Map<string, string>(),
    prompts: string[] = [],
    listeners = new Set<(id: string, e: EngineEvent) => void>();
  outside.connectors.google_calendar = calendar.connector;
  outside.connectors.gmail = gmail.connector;
  let now = T;
  const done = () => Promise.resolve();
  const b = createBackend({
    mode: "live",
    path: join(dir, "db"),
    clock: () => now,
    live: {
      outside,
      secrets: {
        put: (k, v) => secrets.set(k, v),
        get: (k) => secrets.get(k)!,
        remove: (k) => secrets.delete(k)
      },
      host: {
        listen: (fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        open: () => Promise.resolve({ session_id: "s", resumed: false }),
        prompt: (id, parts) => {
          const text = parts[0]?.type === "text" ? parts[0].text : "";
          prompts.push(text);
          const rows = (JSON.parse(text) as { untrusted_text: { key: number }[] }).untrusted_text.map(
            ({ key }) => ({
              key,
              need: "none",
              line: null,
              priority: "high",
              project_id: null,
              draft,
              routine: true,
              rule_ids: []
            })
          );
          for (const emit of listeners) {
            emit(id, { type: "text", message_id: "m", text: JSON.stringify(rows) });
            emit(id, { type: "ended", reason: "done", error: null });
          }
          return done();
        },
        answer: done,
        close: done,
        cancel: done,
        dispose: done,
        probe: () => Promise.reject(Error())
      },
      gateway: { url: "", issue: () => "key", revoke: () => {}, close: done },
      workspaces: {
        resolve: (p) => Promise.resolve(p),
        createCopy: () => Promise.resolve(null),
        removeCopy: () => Promise.resolve(false)
      }
    }
  });
  onTestFinished(async () => {
    await b.close();
    rmSync(dir, { recursive: true, force: true });
  });
  run(b.db, `UPDATE agents SET state='available',enabled=1,models='[{"name":"m","label":"M"}]'`);
  async function call<N extends OpName>(name: N, input: OpInput<N>) {
    const reply = await b.call(name, input);
    if (!reply.ok) throw Error(name + " " + reply.error.code);
    return reply.value as OpOutput<N>;
  }
  const { connector } = await call("connect", {
    service: "google_calendar",
    method: "browser_login",
    fields: { client_id: "id", client_secret: "secret_458937" }
  });
  await call("check_connector", { connector_id: connector.id });
  return {
    db: b.db,
    call,
    calendar,
    gmail,
    prompts,
    async deliver(x?: Incoming) {
      if (x) calendar.deliver(x);
      await call("check_connector", { connector_id: connector.id });
      const row = x && one(b.db, "SELECT id FROM items WHERE external_id=?", x.id);
      return row ? await call("get_item", { item_id: String(row.id) }) : null;
    },
    async tick(ms: number) {
      now += ms;
      b.tick();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
}
const labels = (d: OpOutput<"get_item"> | null) =>
  d?.proposal?.options.map((o) => o.label + (o.recommended ? "*" : ""));

it("招待は、仕分けの答えによらず判断待ちに並び、選ぶと出欠だけが届く", async () => {
  const f = await fixture("使わない文");
  const d = (await f.deliver(invite("a")))!;
  expect(d).toMatchObject({
    item: { state: "needs_decision", source: "google_calendar", reason: "decision_needed", priority: "high" },
    draft: null,
    sending: null,
    event: { place: "Google Meet", guests: 2, day: [] }
  });
  expect(d.event).not.toHaveProperty("free");
  expect(labels(d)).toEqual(["Attend*", "Decline", "Maybe"]);
  const { item } = await f.call("decide", {
    item_id: d.item.id,
    option_id: d.proposal!.options[1]!.id,
    draft_body: null
  });
  expect(item).toMatchObject({ state: "done", ai_line: "Declined" });
  expect(f.calendar.sent).toEqual([]);
  await f.tick(11000);
  expect(f.calendar.sent).toMatchObject([{ thread: "a", kind: "comment", rsvp: "declined", body: "" }]);
});
it("重なっていれば別の時間のお願いをすすめ、未定とひとことを送る", async () => {
  const f = await fixture("別の予定があります。11時はいかがですか？");
  const d = (await f.deliver(invite("a", 1, busy)))!;
  expect(f.prompts[0]).toContain('"overlaps_another_event":true');
  expect(f.prompts[0]).not.toContain("歯医者");
  expect(labels(d)).toEqual(["Ask for another time*", "Attend", "Decline"]);
  expect(d.draft).toMatchObject({ body: "別の予定があります。11時はいかがですか？", send_label: "Ask" });
  await f.call("decide", {
    item_id: d.item.id,
    option_id: d.proposal!.options[0]!.id,
    draft_body: "10時はどうですか？"
  });
  await f.tick(11000);
  expect(f.calendar.sent).toMatchObject([{ rsvp: "tentative", body: "10時はどうですか？" }]);
});
it("重なっていて文がないときは、どれもすすめない", async () => {
  const f = await fixture();
  expect(labels(await f.deliver(invite("a", 1, busy)))).toEqual(["Attend", "Decline", "Maybe"]);
});
it("時間の変更で戻り、中止は返事を求めない", async () => {
  const f = await fixture();
  const d = (await f.deliver(invite("a")))!;
  await f.call("decide", { item_id: d.item.id, option_id: d.proposal!.options[0]!.id, draft_body: null });
  await f.tick(11000);
  const before = { start: T + 24 * H, end: T + 25 * H };
  const moved = (await f.deliver(invite("a", 2, { start: T + 30 * H, end: T + 31 * H, before })))!;
  expect(moved).toMatchObject({
    item: { id: d.item.id, state: "needs_decision", ai_line: "The time changed" },
    event: { before }
  });
  expect(labels(moved)).toEqual(["Still attend*", "Decline", "Maybe"]);
  const off = (await f.deliver(invite("a", 3, { cancelled: true })))!;
  expect(off.item.ai_line).toBe("Cancelled");
  expect(labels(off)).toEqual(["Mark done*"]);
});
it("その日の予定が動いたら、並べ直さずに中身だけ変える", async () => {
  const f = await fixture();
  const d = (await f.deliver(invite("a")))!;
  const { free: _free, ...next } = event(busy);
  f.calendar.move("a", next);
  await f.deliver();
  const after = await f.call("get_item", { item_id: d.item.id });
  expect(after.event!.day).toHaveLength(1);
  expect(after.messages).toHaveLength(d.messages.length);
});
it("よそで返したら返信ずみ、返す前に中止されたら閉じる", async () => {
  const f = await fixture();
  const a = (await f.deliver(invite("a")))!,
    b = (await f.deliver(invite("b")))!;
  f.calendar.close("a");
  f.calendar.vanish("b");
  await f.deliver();
  const line = async (id: string) => (await f.call("get_item", { item_id: id })).item;
  expect(await line(a.item.id)).toMatchObject({ state: "done", ai_line: "Replied in Google Calendar" });
  expect(await line(b.item.id)).toMatchObject({ state: "done", ai_line: "Closed in Google Calendar" });
});
it("同じアカウントのカレンダーがあれば、招待のメールは二重に出さない", async () => {
  const f = await fixture();
  const { connector } = await f.call("connect", {
    service: "gmail",
    method: "app_password",
    fields: { email: "me@example.com", app_password: "x" }
  });
  await f.call("check_connector", { connector_id: connector.id });
  await f.call("save_connector", { connector_id: connector.id, feed: "all" } as OpInput<"save_connector">);
  await f.tick(20);
  f.gmail.deliver(incoming("mail", "招待", { calendar: true }), incoming("other", "ふつうのメール"));
  await f.call("check_connector", { connector_id: connector.id });
  const has = (id: string) => !!one(f.db, "SELECT 1 FROM items WHERE external_id=?", id);
  expect([has("mail"), has("other")]).toEqual([false, true]);
});
