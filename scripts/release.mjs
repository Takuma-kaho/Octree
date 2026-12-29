// 新しい版を配る。組み立て・署名・公証・確認まで通ったときだけ、GitHub の Releases に下書きを作る
// 下書きの「Publish release」を押すまで、誰にも届かない。--try：何も送らずに、組み立てと確認だけを試す
// 先に1回だけ：xcrun notarytool store-credentials octree-notary
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

const trial = process.argv.includes("--try");
const REPO = "Takuma-kaho/Octree";
const PROFILE = "octree-notary";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
function stop(text) {
  process.stderr.write(text + "\n");
  process.exit(1);
}
function run(command, args, env = {}) {
  const { status } = spawnSync(command, args, { stdio: "inherit", env: { ...process.env, ...env } });
  if (status !== 0) stop(`止まりました：${command} ${args[0]}。まだ何も配っていません。`);
}
const quiet = (command, args) => spawnSync(command, args, { encoding: "utf8" });

if (process.platform !== "darwin" || process.arch !== "arm64")
  stop("Apple シリコンの Mac で実行してください。");
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tag = "v" + version;
const head = git("rev-parse", "HEAD");
// この版の配布。なければ null。下書きなら、途中で止まった前の回のもの
function released() {
  const { status, stdout, stderr } = quiet("gh", [
    ...["release", "view", tag, "--repo", REPO, "--json", "isDraft"]
  ]);
  if (status === 0) return JSON.parse(stdout);
  if (/not found/i.test(stderr)) return null;
  return stop("GitHub の配布の一覧を確かめられませんでした。\n" + stderr);
}
if (!trial) {
  if (git("branch", "--show-current") !== "main") stop("main に移ってから、もう一度実行してください。");
  if (git("status", "--porcelain")) stop("まだ保存していない変更があります。");
  git("fetch", "--quiet", "--tags", "origin", "main");
  if (head !== git("rev-parse", "origin/main")) stop("GitHub の main と同じにしてください。");
  if (git("tag", "--list", tag) || released()?.isDraft === false)
    stop(`${version} はもう配っています。package.json の version を上げてください。`);
  const ci = quiet("gh", [
    ...["run", "list", "--repo", REPO, "--workflow", "CI", "--commit", head],
    ...["--json", "conclusion", "--jq", ".[0].conclusion"]
  ]).stdout.trim();
  if (ci !== "success") stop("GitHub の自動テストが、まだ通っていません。");
  if (
    !quiet("security", ["find-identity", "-v", "-p", "codesigning"]).stdout.includes(
      "Developer ID Application"
    )
  )
    stop("配るための署名（Developer ID Application）が、この Mac にありません。");
  if (quiet("xcrun", ["notarytool", "history", "--keychain-profile", PROFILE]).status !== 0)
    stop(`公証の準備がまだです。xcrun notarytool store-credentials ${PROFILE}`);
}

rmSync("dist", { recursive: true, force: true });
run("pnpm", ["install", "--frozen-lockfile"]);
run("pnpm", ["audit", "--prod"]);
run("pnpm", ["test"]);
run("pnpm", ["build"]);
const sign = trial
  ? ["-c.mac.type=development", "-c.mac.timestamp=none", "-c.mac.notarize=false"]
  : ["-c.forceCodeSigning=true", "-c.mac.notarize=true"];
run(
  "pnpm",
  ["exec", "electron-builder", "--mac", "--arm64", "--publish", "never", ...sign],
  trial ? {} : { APPLE_KEYCHAIN_PROFILE: PROFILE }
);
run("node", ["scripts/check-release.mjs", ...(trial ? ["--try"] : [])]);

// ダウンロードした人と同じように、dmg から取り出したものを開く
const box = mkdtempSync(join(tmpdir(), "octree-dmg-"));
const dmg = `dist/Octree-${version}-arm64.dmg`;
run("hdiutil", ["attach", "-quiet", "-nobrowse", "-readonly", "-mountpoint", join(box, "disk"), dmg]);
const copied = quiet("ditto", [join(box, "disk/Octree.app"), join(box, "Octree.app")]).status === 0;
run("hdiutil", ["detach", "-quiet", join(box, "disk")]);
const opened = copied && quiet("node", ["scripts/first-open.mjs", join(box, "Octree.app")]);
rmSync(box, { recursive: true, force: true });
process.stdout.write(opened ? opened.stdout : "");
if (!opened || opened.status !== 0)
  stop(`はじめて開く確認で止まりました。まだ何も配っていません。\n${opened?.stderr ?? ""}`);

if (trial) {
  process.stdout.write("試しは全部通りました。何も送っていません。\n");
  process.exit(0);
}
// 組み立てているあいだに変わっていたら、確かめたものと違うものを配ることになる
if (git("rev-parse", "HEAD") !== head || git("status", "--porcelain")) stop("途中でコードが変わりました。");
// タグは作らない。下書きを公開したときに、GitHub がこのコミットに付ける。途中で止まっても、やり直せる
const at = ["--repo", REPO, "--draft", "--target", head];
if (released()) run("gh", ["release", "edit", tag, ...at]);
else run("gh", ["release", "create", tag, ...at, "--title", "Octree " + version, "--generate-notes"]);
const files = readdirSync("dist")
  .filter((name) => /\.(dmg|zip|blockmap)$|^latest-mac\.yml$/.test(name))
  .map((name) => join("dist", name));
run("gh", ["release", "upload", tag, ...files, "--repo", REPO, "--clobber"]);
process.stdout.write("下書きができました。中を見て「Publish release」を押すと、公開されます。\n");
