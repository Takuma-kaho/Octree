import { expect, it } from "vitest";
import { isOwnOrigin } from "../../app/main/ipc-sender";
it("配布版は自分の出どころだけ、開発版は指定されたサーバーだけを受け付ける", () => {
  expect(isOwnOrigin("app://octree/?os=mac")).toBe(true);
  for (const url of [
    "file:///app.html",
    "app://octree@bad",
    "app://octree.evil",
    "app://octree:123",
    "app://x@octree",
    "https://octree",
    "about:blank",
    "invalid"
  ])
    expect(isOwnOrigin(url)).toBe(false);
  const dev = "http://localhost:5173";
  expect(isOwnOrigin(dev + "/?os=mac", dev)).toBe(true);
  expect(isOwnOrigin("http://localhost:5174", dev)).toBe(false);
  expect(isOwnOrigin("app://octree/", dev)).toBe(false);
});
