// アプリの形にして、この Mac の「アプリケーション」に入れる（導入・運用設計書 2-5）
// データは Application Support/Octree のまま。入れ直しても消えない
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

const id = "app.octree.desktop";
// 入れる場所は変えられる（例：pnpm app:install ~/Applications）
const folder = resolve(process.argv[2] ?? "/Applications");
const to = join(folder, "Octree.app");
const next = join(folder, ".Octree-new.app");
const made = `dist/mac${process.arch === "arm64" ? "-arm64" : ""}/Octree.app`;

function stop(text) {
  process.stderr.write(text + "\n");
  process.exit(1);
}
function run(command, args) {
  if (spawnSync(command, args, { stdio: "inherit" }).status !== 0) stop("アプリを作れませんでした。");
}
const running = () => spawnSync("pgrep", ["-f", to + "/Contents/MacOS/"]).status === 0;
const idOf = (path) =>
  execFileSync("plutil", ["-extract", "CFBundleIdentifier", "raw", path + "/Contents/Info.plist"], {
    encoding: "utf8"
  }).trim();

if (process.platform !== "darwin") stop("いまは macOS だけです。");
if (existsSync(to) && idOf(to) !== id)
  stop(to + " は別のアプリです。どかしてから、もう一度実行してください。");
if (running()) stop("Octree を ⌘Q で終わらせてから、もう一度実行してください。");
run("pnpm", ["build"]);
// 手元の開発用の署名を使う。入れ直しても、Mac が同じアプリとして扱う
run("pnpm", [
  "exec",
  "electron-builder",
  "--mac",
  "dir",
  process.arch === "arm64" ? "--arm64" : "--x64",
  "--publish",
  "never",
  "-c.mac.type=development",
  "-c.mac.timestamp=none"
]);
// 写し終えてから入れ替える。途中で止まっても、いまのアプリは残る
mkdirSync(folder, { recursive: true });
rmSync(next, { recursive: true, force: true });
run("ditto", [made, next]);
if (running()) stop("Octree を ⌘Q で終わらせてから、もう一度実行してください。");
rmSync(to, { recursive: true, force: true });
renameSync(next, to);
rmSync("dist", { recursive: true, force: true });
process.stdout.write("入りました。Launchpad か Spotlight で「Octree」を開いてください。\n");
