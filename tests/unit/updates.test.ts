import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { readFileSync } from "node:fs";
import { NEWS } from "../../app/renderer/data/labels";
import { createBackend } from "../../app/main/ops/entry";
import { createUpdates, type Feed } from "../../app/main/platform/updates";

afterEach(() => vi.restoreAllMocks());
const feed = (find: Feed["find"], fetch: Feed["fetch"] = () => Promise.resolve()) => ({
  find: vi.fn(find),
  fetch: vi.fn(fetch),
  restart: vi.fn()
});
const settle = () => new Promise((done) => setTimeout(done));

it("新しい版を見つけたら、1回だけ落とす。もっと新しい版が出たら、また落とす", async () => {
  let latest: string | null = null;
  const f = feed(() => Promise.resolve(latest));
  const updates = createUpdates(f);
  expect(await updates.check()).toBeNull();
  expect(f.fetch).not.toHaveBeenCalled();
  latest = "0.2.0";
  expect(await updates.check()).toBe("0.2.0");
  expect(await updates.check()).toBe("0.2.0");
  expect(f.fetch).toHaveBeenCalledTimes(1);
  latest = "0.2.1";
  await updates.check();
  expect(f.fetch).toHaveBeenCalledTimes(2);
});

it("落とすのに失敗しても、答えは返る。次に調べたときに、もう一度落とす", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const f = feed(
    () => Promise.resolve("0.2.0"),
    () => Promise.reject(Error("offline"))
  );
  const updates = createUpdates(f);
  expect(await updates.check()).toBe("0.2.0");
  await settle();
  await updates.check();
  expect(f.fetch).toHaveBeenCalledTimes(2);
});

it("落とし終わるまで待ってから開き直す。見つけた版がないときと、落とせなかったときは、開き直さない", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  let ready = () => {},
    broken: (error: Error) => void = () => {};
  const f = feed(
    () => Promise.resolve("0.2.0"),
    () =>
      new Promise<void>((resolve, reject) => {
        ready = resolve;
        broken = reject;
      })
  );
  const b = createBackend({ updates: createUpdates(f) });
  const call = (op: string) => Promise.resolve(b.call(op, {}));
  expect(await call("install_app_update")).toMatchObject({ error: { code: "not_found" } });
  await call("check_app_update");
  let reply = call("install_app_update");
  await vi.advanceTimersByTimeAsync(5000);
  expect(f.restart).not.toHaveBeenCalled();
  broken(Error("signature"));
  expect(await reply).toMatchObject({ error: { code: "busy" } });
  await call("check_app_update");
  reply = call("install_app_update");
  await vi.advanceTimersByTimeAsync(0);
  ready();
  expect(await reply).toEqual({ ok: true, value: {} });
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.restart).toHaveBeenCalledTimes(1);
  b.close();
});

it("落としている途中にもっと新しい版が出ても、混ぜない。終わってから次のを落とす", async () => {
  let latest = "1.0.1",
    ready = () => {};
  const f = feed(
    () => Promise.resolve(latest),
    () => new Promise<void>((resolve) => (ready = resolve))
  );
  const updates = createUpdates(f);
  expect(await updates.check()).toBe("1.0.1");
  latest = "1.0.2";
  expect(await updates.check()).toBe("1.0.1");
  expect(f.fetch).toHaveBeenCalledTimes(1);
  ready();
  await settle();
  expect(await updates.check()).toBe("1.0.2");
  expect(f.fetch).toHaveBeenCalledTimes(2);
});

it("落とし終えたら知らせる。落とせなければ、知らせを取り下げる", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let latest = "0.2.0";
  const told: (string | null)[] = [];
  const f = feed(
    () => Promise.resolve(latest),
    () => (latest === "0.2.0" ? Promise.resolve() : Promise.reject(Error("offline")))
  );
  const updates = createUpdates(f, undefined, (version) => told.push(version));
  await updates.check();
  await settle();
  expect(told).toEqual(["0.2.0"]);
  latest = "0.2.1";
  await updates.check();
  await settle();
  expect(told).toEqual(["0.2.0", null]);
});

it("答えが来なければ、待つのをやめる", async () => {
  await expect(
    createUpdates(
      feed(() => new Promise(() => {})),
      5
    ).check()
  ).rejects.toThrow("timeout");
});

it("操作は、見つけた版を返す。つながらなければ、最新だとは答えない", async () => {
  let find = () => Promise.resolve<string | null>("0.2.0");
  const b = createBackend({ version: "0.1.0", updates: createUpdates(feed(() => find())) });
  const ask = () => Promise.resolve(b.call("check_app_update" as string, {}));
  expect(await ask()).toEqual({ ok: true, value: { version: "0.1.0", latest: "0.2.0" } });
  find = () => Promise.resolve(null);
  expect(await ask()).toEqual({ ok: true, value: { version: "0.1.0", latest: "0.1.0" } });
  find = () => Promise.reject(Error("offline"));
  expect(await ask()).toMatchObject({ ok: false, error: { code: "timeout" } });
  b.close();
});

it("開いたときと1日に1回調べる。つながらなければ、1時間後にもう一度", async () => {
  const HOUR = 3_600_000;
  let now = Date.now(),
    online = true;
  const f = feed(() => (online ? Promise.resolve(null) : Promise.reject(Error("offline"))));
  const b = createBackend({ clock: () => now, updates: createUpdates(f) });
  const after = async (ms: number) => {
    now += ms;
    b.tick();
    await settle();
    return f.find.mock.calls.length;
  };
  expect(await after(0)).toBe(1);
  expect(await after(23 * HOUR)).toBe(1);
  online = false;
  expect(await after(HOUR)).toBe(2);
  expect(await after(HOUR / 2)).toBe(2);
  online = true;
  expect(await after(HOUR / 2)).toBe(3);
  expect(await after(HOUR)).toBe(3);
  b.close();
});

it("「新しくなったこと」の版は、アプリの版と同じ", () => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  expect(NEWS.version).toBe(version);
});
