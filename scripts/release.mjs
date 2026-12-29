// 新しい版を配る：版の番号が付いた印（タグ）を GitHub に送る。組み立て・署名・公証・確認は GitHub の Mac がする
// 終わると、Releases に下書きができる。「Publish release」を押すまで、誰にも届かない
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
function stop(text) {
  process.stderr.write(text + "\n");
  process.exit(1);
}
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tag = "v" + version;
if (git("branch", "--show-current") !== "main") stop("main に移ってから、もう一度実行してください。");
if (git("status", "--porcelain")) stop("まだ保存していない変更があります。");
git("fetch", "--quiet", "--tags", "origin", "main");
if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main"))
  stop("GitHub の main と同じにしてください。");
if (git("tag", "--list", tag))
  stop(`${version} はもう配っています。package.json の version を上げてください。`);
git("tag", "--annotate", tag, "--message", "Octree " + version);
git("push", "--quiet", "origin", "refs/tags/" + tag);
process.stdout.write(`${tag} を送りました。進み具合：https://github.com/Takuma-kaho/Octree/actions\n`);
