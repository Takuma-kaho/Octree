import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { calendar as googleCalendar } from "../../app/main/connectors/calendar";
import { fakeGoogle } from "../../app/main/connectors/testing/google";
import { fakeConnector, fakeOutside, incoming } from "../../app/main/connectors/testing/fake";
import type { EventPlan, EventRequest } from "../../app/main/connectors/types";
import { insert, one, run } from "../../app/main/db";
import type { EngineEvent } from "../../app/main/engines/types";
import { Failure } from "../../app/main/ops/context";
import { createBackend } from "../../app/main/ops/entry";

const T = 1800000000000,
  H = 3600000;
const sato = { name: "佐藤 美咲", address: "misaki@example.com" };
const times = [24, 25, 48].map((h) => ({
  start: new Date(T + h * H).toISOString().slice(0, 16),
  end: new Date(T + (h + 1) * H).toISOString().slice(0, 16)
}));
const create = {
  action: "create",
  title: "佐藤さんと打ち合わせ",
  meet: true,
  guests: [sato],
  times
} as const;
const plan = (action: EventPlan["action"], h: number, guests = [sato]): EventPlan => ({
  action,
  title: "佐藤さんと打ち合わせ",
  notes: "",
  guests,
  info: {
    start: T + h * H,
    end: T + (h + 1) * H,
    all_day: false,
    place: "Google Meet",
    guests: guests.length,
    repeats: action === "delete_following",
    before: null,
    cancelled: false,
    day: [{ title: "歯医者", start: T, end: T + H, overlaps: false }]
  },
  target: { calendar: "me@example.com", event: "e" + h }
});
async function fixture(
  mode: "ask_first" | "background" = "ask_first",
  text = "打ち合わせを入れて",
  google?: Awaited<ReturnType<typeof fakeGoogle>>
) {
  const dir = mkdtempSync(join(tmpdir(), "octree-plans-"));
  const calendar = fakeConnector(),
    outside = fakeOutside(),
    secrets = new Map<string, string>(),
    prompts: string[] = [],
    asked: { request: EventRequest; scopes: string[] | null }[] = [];
  outside.connectors.google_calendar = calendar.connector;
  let plans = [24, 25, 48].map((h) => plan("create", h));
  calendar.connector.plan = (_, request, scopes) => {
    asked.push({ request, scopes });
    return Promise.resolve(plans);
  };
  if (google) outside.connectors.google_calendar = googleCalendar(google.screen, google.url, () => now);
  let now = T,
    send: (id: string, e: EngineEvent) => void = () => {};
  const done = () => Promise.resolve();
  const b = createBackend({
    mode: "live",
    path: join(dir, "db"),
    clock: () => now,
    review: () => true,
    live: {
      outside,
      secrets: {
        put: (k, v) => secrets.set(k, v),
        get: (k) => secrets.get(k)!,
        remove: (k) => secrets.delete(k)
      },
      host: {
        listen: (fn) => {
          send = fn;
          return () => {};
        },
        open: () => Promise.resolve({ session_id: "s", resumed: false }),
        prompt: (_, parts) => {
          prompts.push(parts[0]?.type === "text" ? parts[0].text : "");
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
  run(b.db, "UPDATE agents SET state='available',enabled=1");
  async function call<N extends OpName>(name: N, input: OpInput<N>) {
    const reply = await b.call(name, input);
    if (!reply.ok) throw Error(name + " " + reply.error.code);
    return reply.value as OpOutput<N>;
  }
  async function tick(ms = 0) {
    now += ms;
    b.tick();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const { connector } = await call("connect", {
    service: "google_calendar",
    method: "browser_login",
    fields: { client_id: "c", client_secret: "s" }
  });
  const { item } = await call("start_thread", {
    text,
    choice: { engine: "codex", model: "m", permission: "auto", effort: "medium", speed: "standard" },
    project_id: null,
    folder_id: null,
    separate_copy: false,
    priority: null,
    repeat: null,
    match_text: null,
    mode,
    attachments: []
  });
  await tick();
  const detail = () => call("get_item", { item_id: item.id });
  const agent = { actor: "agent", id: (await detail()).run!.id } as const;
  let count = 0;
  const propose = (change: object = create) =>
    b.call(
      String("propose_event"),
      { item_id: item.id, connector_id: connector.id, request_key: "k" + ++count, change },
      agent
    );
  async function finish() {
    send(agent.id, { type: "text", message_id: "m" + count, text: "どれにしますか？" });
    send(agent.id, { type: "ended", reason: "done", error: null });
    await tick(300);
  }
  const pick = async (i: number) =>
    call("decide", {
      item_id: item.id,
      option_id: (await detail()).proposal!.options[i]!.id,
      draft_body: null
    });
  return {
    b,
    db: b.db,
    call,
    tick,
    calendar,
    outside,
    connector,
    item,
    detail,
    agent,
    propose,
    finish,
    pick,
    prompts,
    asked,
    use: (next: EventPlan[]) => void (plans = next)
  };
}

it("頼む → 案が並ぶ → 選ぶ → 10秒後に、選んだ案だけが届く", async () => {
  const f = await fixture("ask_first", "佐藤さん（misaki@example.com）と打ち合わせを入れて");
  expect(await f.propose()).toMatchObject({ ok: true });
  await f.finish();
  const d = await f.detail();
  expect(d).toMatchObject({
    item: { state: "needs_decision", ai_line: create.title, reason: "decision_needed" },
    change: { info: { start: T + 24 * H } }
  });
  expect(d.messages.filter((m) => m.kind === "proposal")).toHaveLength(1);
  expect(d.proposal!.options.map((o) => [o.event?.info.start ?? null, o.recommended])).toEqual([
    [T + 24 * H, true],
    [T + 25 * H, false],
    [T + 48 * H, false],
    [null, false]
  ]);
  expect(JSON.stringify(d)).not.toContain('"target"');
  expect(f.asked[0]).toMatchObject({ scopes: null, request: { action: "create", notes: "", place: null } });

  const { undo } = await f.pick(1);
  await f.tick(9000);
  expect(f.calendar.sent).toEqual([]);
  await f.call("undo", { undo_id: undo!.id });
  await f.tick(60000);
  expect(f.calendar.sent).toEqual([]);

  await f.pick(1);
  await f.tick(10001);
  expect(f.calendar.sent).toMatchObject([
    { kind: "comment", rsvp: null, to: [], body: "", change: { target: { event: "e25" } } }
  ]);
  await f.tick(60000);
  expect(f.calendar.sent).toHaveLength(1);
  expect(await f.detail()).toMatchObject({
    item: { state: "done", ai_line: "Invited 佐藤 美咲" },
    change: { info: { start: T + 25 * H } }
  });
});

it("「作らない」なら何も届かない。任せる範囲があっても、エージェントには決めさせない", async () => {
  const f = await fixture();
  f.use([plan("create", 24, [])]);
  await f.propose({ ...create, guests: [], times: [times[0]] });
  const { proposal } = await f.detail();
  insert(f.db, "policies", {
    id: "pol_1",
    op: "decide",
    level: "direct",
    kind: "comment",
    connector_id: f.connector.id,
    covers_untrusted: true,
    state: "active",
    created_at: T
  });
  expect(
    await f.b.call(
      String("decide"),
      { item_id: f.item.id, option_id: proposal!.options[0]!.id, draft_body: null },
      f.agent
    )
  ).toMatchObject({ ok: false, error: { code: "human_only" } });
  await f.tick(60000);
  expect(one(f.db, "SELECT 1 FROM outbound")).toBeUndefined();
  expect((await f.detail()).item.state).toBe("needs_decision");
  await f.pick(1);
  await f.tick(60000);
  expect(f.calendar.sent).toEqual([]);
  expect((await f.detail()).item).toMatchObject({ state: "done", ai_line: "Not created" });
});

it("推測した住所への招待は受けず、つながる先で読んだ住所なら受ける", async () => {
  const f = await fixture();
  expect(await f.propose()).toMatchObject({
    ok: false,
    error: { code: "invalid_request", hint: expect.stringContaining(sato.address) as string }
  });
  expect((await f.detail()).proposal).toBeNull();
  f.calendar.deliver(incoming("mail", "資料です"));
  const read = await f.b.call(
    String("read_connector"),
    { connector_id: f.connector.id, id: "mail" },
    f.agent
  );
  expect(read).toMatchObject({ ok: true, value: { messages: [{ address: sato.address }] } });
  expect(await f.propose()).toMatchObject({ ok: true });
  f.b.db.exec("UPDATE connectors SET agents_allowed=0");
  expect(await f.propose()).toMatchObject({ ok: false, error: { code: "not_allowed" } });
});

it("裏で進める作業でも、予定の案は本人を待つ", async () => {
  const f = await fixture("background");
  f.use([plan("delete", 24), plan("delete_following", 24)]);
  await f.propose({ action: "delete", id: "e24" });
  await f.finish();
  const d = await f.detail();
  expect(d.item.state).toBe("needs_decision");
  expect(d.proposal!.options.map((o) => o.label)).toEqual([
    "Delete it and tell 1 person",
    "Delete this and all following and tell 1 person",
    "Keep it"
  ]);
});

it("選ぶまでに変わっていたら、何もせずに見直しを聞く", async () => {
  const f = await fixture();
  f.use([plan("move", 24)]);
  await f.propose({ action: "move", id: "e24", times: [times[0]] });
  await f.finish();
  const real = f.calendar.connector;
  f.outside.connectors.google_calendar = {
    ...real,
    send: () => Promise.reject(new Failure("duplicate", "changed"))
  };
  await f.pick(0);
  await f.tick(10001);
  const d = await f.detail();
  expect(d).toMatchObject({
    item: { state: "needs_decision", ai_line: "The calendar changed, so nothing was done" },
    change: null
  });
  expect(d.proposal!.options.map((o) => o.label)).toEqual(["Check the event again", "Leave it"]);
  f.outside.connectors.google_calendar = real;
  await f.pick(0);
  await f.tick(4001);
  await f.tick();
  expect(f.prompts.at(-1)).toBe("Check the event again");
  expect(await f.propose({ action: "move", id: "e24", times: [times[0]] })).toMatchObject({ ok: true });
  await f.finish();
  await f.pick(0);
  await f.tick(10001);
  expect(f.calendar.sent).toMatchObject([{ change: { action: "move" } }]);
  expect((await f.detail()).item.ai_line).toBe("Event moved, 1 person told");
});

it("通し：頼む → 選ぶ → Google に作られ、動かし、これから先も消す", async () => {
  const me = "me@example.com",
    t = (h: number) => ({ dateTime: new Date(T + h * H).toISOString() });
  const google = await fakeGoogle(me, [
    {
      id: "weekly",
      summary: "週次レビュー",
      organizer: { email: me, self: true },
      recurrence: ["RRULE:FREQ=WEEKLY"],
      start: t(-144),
      end: t(-143)
    },
    {
      id: "weekly_2",
      summary: "週次レビュー",
      organizer: { email: me, self: true },
      attendees: [{ email: me, self: true, organizer: true }, { email: "ken@example.com" }],
      recurringEventId: "weekly",
      originalStartTime: t(24),
      start: t(24),
      end: t(25)
    }
  ]);
  onTestFinished(() => void google.close());
  const local = (h: number) => {
    const d = new Date(T + h * H);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  const slot = (h: number) => ({ start: local(h), end: local(h + 1) });
  const f = await fixture("ask_first", "佐藤さん misaki@example.com と打ち合わせを入れて", google);
  // エージェントが選んだ時間が重なっていたら、案にしない
  expect(await f.propose({ ...create, times: [slot(24), slot(30)] })).toMatchObject({
    ok: false,
    error: { code: "invalid_request", hint: expect.stringMatching(/^Available times: /) as string }
  });
  expect(await f.propose({ ...create, times: [slot(30)] })).toMatchObject({ ok: true });
  await f.finish();
  await f.pick(0);
  await f.tick(10001);
  await expect
    .poll(() => google.writes)
    .toMatchObject([
      { method: "POST", updates: "all", body: { attendees: [{ email: sato.address }], ...{ start: t(30) } } }
    ]);
  const { id } = google.writes[0]!;
  const again = async (change: object, option: number) => {
    await f
      .call("reply", { item_id: f.item.id, body: "つぎ", attachments: [], choice: null })
      .catch(() => {});
    f.db.exec("UPDATE items SET state='in_progress'; UPDATE runs SET state='working'");
    expect(await f.propose(change)).toMatchObject({ ok: true });
    await f.finish();
    await f.pick(option);
    await f.tick(10001);
  };
  await again({ action: "move", id, times: [slot(32)] }, 0);
  await expect.poll(() => google.writes[1]).toMatchObject({ method: "PATCH", id, body: { start: t(32) } });
  await again({ action: "delete", id: "weekly_2" }, 1);
  await expect
    .poll(() => google.writes[2])
    .toMatchObject({
      method: "PATCH",
      id: "weekly",
      body: { recurrence: [expect.stringMatching(/^RRULE:FREQ=WEEKLY;UNTIL=\d{8}T\d{6}Z$/) as string] }
    });
  expect(google.writes).toHaveLength(3);
});
