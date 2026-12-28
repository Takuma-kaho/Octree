import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { folderName } from "@shared/model/folder-name";
import { lastFolders, shortPath } from "../../app/main/files/last-folders";

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "octree-save-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("付けた名前をそのままフォルダの名前にし、使えない文字だけを替える", () => {
  expect(folderName("引っ越しの準備")).toBe("引っ越しの準備");
  expect(folderName("  My App 2 ")).toBe("My App 2");
  expect(folderName("A/B: 案?")).toBe("A-B- 案");
  expect(folderName("../../etc")).toBe("etc");
  expect(folderName(".hidden")).toBe("hidden");
  expect(folderName("-rf")).toBe("rf");
  // Mac の濁点の分かれた形も、同じ名前にそろえる
  expect(folderName("か\u3099")).toBe("が");
  for (const none of ["", " ", "...", "/"]) expect(folderName(none)).toBe("New project");
  expect(Buffer.byteLength(folderName("あ".repeat(300)))).toBeLessThanOrEqual(200);
});
it("書き出しとフォルダ選びで、前の場所を別々に覚える", () => {
  const file = join(dir, "folders.json"),
    a = join(dir, "a"),
    b = join(dir, "b");
  mkdirSync(a);
  mkdirSync(b);
  expect(lastFolders(file).last("chosen")).toBeUndefined();
  lastFolders(file).remember("chosen", join(a, "project"));
  lastFolders(file).remember("exported", join(b, "export.zip"));
  expect(lastFolders(file).last("chosen")).toBe(a);
  expect(lastFolders(file).last("exported")).toBe(b);
  // なくなった場所や、壊れた記録は使わない
  rmSync(a, { recursive: true });
  expect(lastFolders(file).last("chosen")).toBeUndefined();
  writeFileSync(file, "{");
  expect(lastFolders(file).last("exported")).toBeUndefined();
  expect(lastFolders(file).near(join(b, "gone", "deeper"))).toBe(b);
});
it("ホームの中は ~/ で見せる", () => {
  expect(shortPath(join(homedir(), "Work"))).toBe("~/Work");
  expect(shortPath("/Volumes/Disk/x")).toBe("/Volumes/Disk/x");
  expect(shortPath(homedir() + "2/x")).toBe(homedir() + "2/x");
});
