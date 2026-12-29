// 配るファイルを、ダウンロードした人の Mac と同じ目で確かめる
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import process from "node:process";

// 登録が済むまでの試し（release.mjs --try）では、配るための署名と公証のほかを確かめる
const trial = process.argv.includes("--try");
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const app = "dist/mac-arm64/Octree.app";
const zip = `dist/Octree-${version}-arm64-mac.zip`;
const dmg = `dist/Octree-${version}-arm64.dmg`;
function check(ok, what, detail = "") {
  if (!ok) throw new Error(`${what}\n${detail}`);
  process.stdout.write(`✓ ${what}\n`);
}
function run(command, ...args) {
  const { status, stdout, stderr } = spawnSync(command, args, { encoding: "utf8" });
  return { ok: status === 0, text: stdout + stderr };
}

for (const file of [app, zip, dmg]) check(existsSync(file), `${file} がある`);
const plist = (key) =>
  execFileSync("plutil", ["-extract", key, "raw", app + "/Contents/Info.plist"], { encoding: "utf8" }).trim();
check(plist("CFBundleShortVersionString") === version, `アプリの版は ${version}`);
check(plist("CFBundleIdentifier") === "app.octree.desktop", "アプリの ID が変わっていない");
check(
  existsSync(app + "/Contents/Resources/app.asar.unpacked/out/native/octree-speech"),
  "声で入力する部品が入っている"
);

const signed = run("codesign", "--verify", "--deep", "--strict", app);
check(signed.ok, "署名が壊れていない", signed.text);
if (!trial) {
  const identity = run("codesign", "-dvv", app).text;
  check(/^Authority=Developer ID Application: /m.test(identity), "配るための署名が付いている", identity);
  const gatekeeper = run("spctl", "--assess", "--type", "execute", "--verbose=2", app);
  check(
    gatekeeper.ok && /Notarized Developer ID/.test(gatekeeper.text),
    "Mac が開くのを許す",
    gatekeeper.text
  );
  const stapled = run("xcrun", "stapler", "validate", app);
  check(stapled.ok, "ネットがなくても開ける（公証の印が付いている）", stapled.text);
}

// 自動更新：アプリが見に行く先と、そこに置く目録が、いま作ったものを指している
const source = readFileSync(app + "/Contents/Resources/app-update.yml", "utf8");
check(/^owner: Takuma-kaho$/m.test(source) && /^repo: Octree$/m.test(source), "更新を探す先が正しい", source);
const list = readFileSync("dist/latest-mac.yml", "utf8");
const hash = createHash("sha512").update(readFileSync(zip)).digest("base64");
check(
  list.includes(`version: ${version}\n`) && list.includes(hash),
  "更新の目録が、配るファイルと合っている",
  list
);
