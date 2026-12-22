import { describe, expect, it } from "vitest";
import { resolveInside } from "../../app/main/safe-path";

const root = "/app/renderer";

describe("resolveInside", () => {
  it("フォルダの中のものを返す", () => {
    expect(resolveInside(root, "/")).toBe("/app/renderer/index.html");
    expect(resolveInside(root, "/assets/a.js")).toBe("/app/renderer/assets/a.js");
  });

  it.each([
    "/../secrets/con.bin",
    "/%2e%2e/%2e%2e/etc/passwd",
    "/..%2f..%2fetc/passwd",
    "/../renderer-old/a"
  ])("外に出る %s は断る", (path) => expect(resolveInside(root, path)).toBeNull());

  it("読めない書き方は断る", () => {
    expect(resolveInside(root, "/%E0%A4%A")).toBeNull();
    expect(resolveInside(root, "/a%00.js")).toBeNull();
  });
});
