import { expect, it, vi } from "vitest";

const { showErrorBox, quit, createWindow, handle, openLive } = vi.hoisted(() => ({
  openLive: vi.fn(() => Promise.reject(Error("cannot open /private/personal/app.db"))),
  showErrorBox: vi.fn(),
  quit: vi.fn(),
  createWindow: vi.fn(),
  handle: vi.fn()
}));
vi.mock("electron", () => ({
  app: {
    setName: vi.fn(),
    requestSingleInstanceLock: () => true,
    on: vi.fn(),
    whenReady: () => Promise.resolve(),
    getLocale: () => "en",
    getVersion: () => "0.1.0",
    quit
  },
  session: { defaultSession: { setPermissionRequestHandler: vi.fn() } },
  BrowserWindow: {},
  safeStorage: {},
  dialog: { showErrorBox },
  ipcMain: { handle }
}));
vi.mock("../../app/main/live", () => ({ openLive }));
vi.mock("../../app/main/paths", () => ({ useDataDir: vi.fn(), dataPath: () => "/private/personal/app.db" }));
vi.mock("../../app/main/protocol", () => ({ registerScheme: vi.fn(), serveRenderer: vi.fn() }));
vi.mock("../../app/main/window", () => ({ createWindow }));
vi.mock("../../app/main/ops/entry", () => ({
  createBackend: () => {
    throw Error("cannot open /private/personal/app.db");
  }
}));
it("DBが開けなければ個人情報やスタックを出さずに知らせ、窓や受付を作らず終了する", async () => {
  vi.stubEnv("OCTREE_MODE", undefined);
  await import("../../app/main/index");
  vi.unstubAllEnvs();
  expect(openLive).toHaveBeenCalledOnce();
  expect(showErrorBox).toHaveBeenCalledOnce();
  expect(showErrorBox.mock.calls[0]?.join(" ")).toMatch(/open.*data/i);
  expect(showErrorBox.mock.calls[0]?.join(" ")).not.toMatch(/private|personal|\.db|\n\s*at /);
  expect(quit).toHaveBeenCalledOnce();
  expect(quit).toHaveBeenCalledAfter(showErrorBox);
  expect(createWindow).not.toHaveBeenCalled();
  expect(handle).not.toHaveBeenCalled();
});
