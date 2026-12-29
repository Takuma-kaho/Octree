// 配るファイルを、ダウンロードした人の Mac と同じ目で確かめる
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import process from "node:process";

// 登録が済むまでの試し（release.mjs --try）では、配るための署名と公証のほかを確かめる
const trial = process.argv.includes("--try");
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const app = "dist/mac-arm64/Octree.app";
const zip = `dist/Octree-${version}-arm64-mac.zip`;
const dmg = "dist/Octree.dmg";
function check(ok, what, detail = "") {
  if (!ok) throw new Error(`${what}\n${detail}`);
  process.stdout.write(`✓ ${what}\n`);
}
function run(command, ...args) {
  const { status, stdout, stderr } = spawnSync(command, args, { encoding: "utf8" });
  return { ok: status === 0, text: stdout + stderr };
}

for (const file of [app, zip, dmg]) check(existsSync(file), `${file} がある`);
check(
  readFileSync("site/index.html", "utf8").includes(`/releases/latest/download/${basename(dmg)}"`),
  "サイトのボタンが、この dmg を指す"
);

// 本当に配るのは zip と dmg の中身。組み立てたフォルダではなく、取り出したものを調べる
function inspect(path, from) {
  const plist = (key) =>
    execFileSync("plutil", ["-extract", key, "raw", path + "/Contents/Info.plist"], {
      encoding: "utf8"
    }).trim();
  check(plist("CFBundleShortVersionString") === version, `${from}：版は ${version}`);
  check(plist("CFBundleIdentifier") === "app.octree.desktop", `${from}：アプリの ID が変わっていない`);
  check(
    existsSync(path + "/Contents/Resources/app.asar.unpacked/out/native/octree-speech"),
    `${from}：声で入力する部品が入っている`
  );
  const source = readFileSync(path + "/Contents/Resources/app-update.yml", "utf8");
  check(
    /^owner: Takuma-kaho$/m.test(source) && /^repo: Octree$/m.test(source),
    `${from}：更新を探す先が正しい`,
    source
  );
  const signed = run("codesign", "--verify", "--deep", "--strict", path);
  check(signed.ok, `${from}：署名が壊れていない`, signed.text);
  if (trial) return;
  const identity = run("codesign", "-dvv", path).text;
  check(
    /^Authority=Developer ID Application: /m.test(identity),
    `${from}：配るための署名が付いている`,
    identity
  );
  const gatekeeper = run("spctl", "--assess", "--type", "execute", "--verbose=2", path);
  check(
    gatekeeper.ok && /Notarized Developer ID/.test(gatekeeper.text),
    `${from}：Mac が開くのを許す`,
    gatekeeper.text
  );
  const stapled = run("xcrun", "stapler", "validate", path);
  check(stapled.ok, `${from}：ネットがなくても開ける（公証の印が付いている）`, stapled.text);
}
const box = mkdtempSync(join(tmpdir(), "octree-check-"));
const disk = join(box, "disk");
try {
  execFileSync("ditto", ["-x", "-k", zip, join(box, "zip")]);
  inspect(join(box, "zip/Octree.app"), "zip");
  execFileSync("hdiutil", ["attach", "-quiet", "-nobrowse", "-readonly", "-mountpoint", disk, dmg]);
  try {
    inspect(join(disk, "Octree.app"), "dmg");
  } finally {
    execFileSync("hdiutil", ["detach", "-quiet", disk]);
  }
} finally {
  rmSync(box, { recursive: true, force: true });
}

// 自動更新の目録。版・ファイル名・大きさ・ハッシュが、同じ1つの zip を指していること
const list = readFileSync("dist/latest-mac.yml", "utf8");
const entries = list
  .split(/^ {2}- url: /m)
  .slice(1)
  .map((text) => ({
    url: text.split("\n")[0].trim(),
    sha512: /^ {4}sha512: (\S+)$/m.exec(text)?.[1],
    size: Number(/^ {4}size: (\d+)$/m.exec(text)?.[1])
  }));
const hash = (file) => createHash("sha512").update(readFileSync(file)).digest("base64");
const top = (key) => new RegExp(`^${key}: (.+)$`, "m").exec(list)?.[1];
check(top("version") === version, `目録の版は ${version}`, list);
check(
  entries.some((e) => e.url === basename(zip)),
  "目録に zip がある",
  list
);
for (const e of entries) {
  const file = join("dist", e.url);
  check(
    existsSync(file) && hash(file) === e.sha512 && statSync(file).size === e.size,
    `目録の ${e.url} が、配るファイルと同じ`,
    list
  );
}
check(
  top("path") === basename(zip) && top("sha512") === hash(zip),
  "目録のはじめの更新先が zip を指す",
  list
);
