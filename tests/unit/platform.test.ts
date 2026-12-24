import { afterEach, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackend } from "../../app/main/ops/entry";
import { itemRow, summary } from "../../app/main/db/items";
import { changeSettings, getSettings } from "../../app/main/db/settings";
import { denied, notifications, type Desktop } from "../../app/main/platform/notifications";
import { moveSample, ModeMismatch } from "../../app/main/platform/sample";
import { quitAfterClose } from "../../app/main/platform/quit";
import type { Settings } from "@shared/model/settings";

const clean: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const close of clean.splice(0)) close();
});
function setup() {
  const backend = createBackend({ language: "ja" });
  clean.push(() => backend.close());
  const { db } = backend;
  changeSettings(db, { notify: "all" }, 1);
  const time = new Date(2026, 11, 24, 9);
  const close = vi.fn();
  const desktop = {
    ask: vi.fn(),
    focused: vi.fn(() => false),
    show: vi.fn<Desktop["show"]>(() => close),
    badge: vi.fn<Desktop["badge"]>(),
    login: vi.fn()
  };
  const { emit, tick } = notifications(db, desktop, () => time.getTime());
  const item = (id = "itm_D01") => summary(itemRow(db, id)!);
  let settings = getSettings(db);
  function set(changes: Partial<Settings>) {
    settings = { ...settings, ...changes };
    emit({ type: "settings.changed", settings });
  }
  return { db, desktop, close, item, emit, tick, set, time };
}

it("通知をオンに戻すときだけ許可を求め、件数を戻す", () => {
  const { desktop, set } = setup();
  const count = desktop.badge.mock.calls[0]?.[0];
  set({ notify: "off" });
  expect(desktop.badge).toHaveBeenLastCalledWith(0);
  expect(desktop.ask).not.toHaveBeenCalled();
  set({ notify: "all" });
  set({ notify: "urgent" });
  expect(desktop.ask).toHaveBeenCalledOnce();
  expect(desktop.badge).toHaveBeenLastCalledWith(count);
});
it("通知の許可を断られたときだけ区別する", () => {
  expect(denied("Error Domain=UNErrorDomain Code=1")).toBe(true);
  expect(denied("notificationsNotAllowed")).toBe(true);
  expect(denied("UNErrorDomain Code=10")).toBe(false);
  expect(denied("OtherDomain Code=1")).toBe(false);
  const openNotificationSettings = vi.fn();
  const b = createBackend({ dialogs: { openNotificationSettings } });
  clean.push(() => b.close());
  b.call("open_notification_settings", {});
  expect(openNotificationSettings).toHaveBeenCalledOnce();
});

it("起動・既読・取り消しでは知らせず、問いが変われば入れ替える", () => {
  const { db, desktop, close, item, emit, set } = setup();
  const before = item();
  const count = Number(db.prepare("SELECT count(*) n FROM items WHERE state='needs_decision'").get()?.n);
  expect(desktop.badge).toHaveBeenCalledWith(count);
  emit({ type: "item.changed", item: { ...before, unread: false } });
  emit({ type: "item.changed", item: { ...before, state: "done" } });
  expect(desktop.badge).toHaveBeenLastCalledWith(count - 1);
  emit({ type: "item.changed", item: before, restored: true });
  expect(desktop.show).not.toHaveBeenCalled();
  set({ sound: false });
  db.prepare("UPDATE proposals SET question=? WHERE item_id=?").run("実行\nしますか？", before.id);
  const changed = { ...before, title: "題\r\n" + "あ".repeat(110) };
  emit({ type: "item.changed", item: changed });
  emit({ type: "item.changed", item: changed });
  expect(desktop.show).toHaveBeenCalledExactlyOnceWith(
    { title: "実行 しますか？", body: "題 " + "あ".repeat(98), silent: true },
    before.id
  );
  emit({ type: "item.changed", item: before });
  expect(close).toHaveBeenCalledOnce();
  expect(desktop.show).toHaveBeenCalledTimes(2);
  set({ badge: false, open_at_login: false });
  expect(desktop.badge).toHaveBeenLastCalledWith(0);
  expect(desktop.login).toHaveBeenLastCalledWith(false);
});
it("深夜はエンジンの確認だけを出し、前面とオフでは出さない", () => {
  const { desktop, item, emit, set, time } = setup();
  time.setHours(23);
  const send = (id: string, title: string) =>
    emit({ type: "item.changed", item: { ...item(id), title, priority: "urgent" } });
  send("itm_D01", "夜");
  send("itm_D03", "確認");
  expect(desktop.show.mock.calls[0]?.[0].subtitle).toContain("判断を待っています");
  expect(desktop.show.mock.calls[0]?.[1]).toBe("itm_D03");
  desktop.focused.mockReturnValue(true);
  send("itm_D03", "前面");
  desktop.focused.mockReturnValue(false);
  set({ notify: "off" });
  send("itm_D03", "オフ");
  expect(desktop.show).toHaveBeenCalledOnce();
});
it("優先度が高いものだけを知らせ、朝は一度だけまとめる", () => {
  const { desktop, item, emit, set, tick, time, db } = setup();
  set({ notify: "urgent", morning_summary: true });
  for (const priority of ["medium", "high"] as const)
    emit({ type: "item.changed", item: { ...item(), id: priority, priority, title: priority } });
  expect(desktop.show).toHaveBeenCalledExactlyOnceWith(
    { title: "high", body: "high", silent: false },
    "high"
  );
  const count =
    Number(
      db
        .prepare(
          "SELECT count(*) n FROM items WHERE state='needs_decision' AND priority IN ('urgent','high')"
        )
        .get()?.n
    ) + 1;
  tick();
  tick();
  expect(desktop.show).toHaveBeenCalledTimes(2);
  expect(desktop.show).toHaveBeenLastCalledWith(
    { title: "Octree", body: count + " 件が判断を待っています", silent: false },
    null
  );
  time.setDate(25);
  for (const row of db.prepare("SELECT id FROM items").all())
    emit({ type: "item.changed", item: { ...item(String(row.id)), state: "done" } });
  emit({ type: "item.changed", item: { ...item(), id: "high", state: "done" } });
  tick();
  expect(desktop.show).toHaveBeenCalledTimes(2);
});

it.each([true, false])("見本をフォルダごと退避する（旧版 %s）", (legacy) => {
  const root = mkdtempSync(join(tmpdir(), "octree-move-"));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "Octree"),
    path = join(dir, "app.db");
  mkdirSync(dir);
  const demo = createBackend({ path });
  if (legacy) demo.db.exec("DROP TABLE database_mode; PRAGMA user_version=9");
  demo.close();
  writeFileSync(join(dir, "bounds"), "元");
  if (legacy) mkdirSync(dir + " Sample");
  moveSample(dir);
  expect(existsSync(dir)).toBe(false);
  const saved = readdirSync(root).find((name) =>
    legacy ? /^Octree Sample \d{4}-/.test(name) : name === "Octree Sample"
  );
  expect(readFileSync(join(root, saved!, "bounds"), "utf8")).toBe("元");
  if (legacy) expect(readdirSync(dir + " Sample")).toEqual([]);
  mkdirSync(dir);
  const live = createBackend({ path, mode: "live" });
  expect(live.db.prepare("SELECT 1 FROM items").get()).toBeUndefined();
  live.close();
  moveSample(dir);
  expect(existsSync(path)).toBe(true);
  expect(() => createBackend({ path, mode: "demo" })).toThrow(ModeMismatch);
});

it.each([true, false])("終了は保存を待ち、8秒で打ち切る（保存完了 %s）", async (resolves) => {
  vi.useFakeTimers();
  const quit = vi.fn(),
    preventDefault = vi.fn();
  const close = vi.fn(
    () =>
      new Promise<void>((done) => {
        if (resolves) setTimeout(done, 100);
      })
  );
  const handler = quitAfterClose(close, quit);
  handler({ preventDefault });
  handler({ preventDefault });
  await vi.advanceTimersByTimeAsync(resolves ? 99 : 7999);
  expect(close).toHaveBeenCalledOnce();
  expect(quit).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  handler({ preventDefault });
  expect(preventDefault).toHaveBeenCalledTimes(2);
  expect(quit).toHaveBeenCalledOnce();
});
