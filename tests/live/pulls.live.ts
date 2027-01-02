// 本物の AI と本物の GitHub で、変更 → PR → チェック → マージまで通す（テスト計画書 3章）。手で動かす：
//   OCTREE_PULLS=<自分の、試験だけに使う非公開のリポジトリ owner/name> OCTREE_PULLS_ENGINES=claude_code,codex \
//     node scripts/vitest.mjs run --config vitest.live.config.ts tests/live/pulls.live.ts
// 触るのは、そのリポジトリだけ。本人の通知は読まない
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Engine } from "@shared/codes";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { github } from "../../app/main/connectors/github";
import { fakeOutside } from "../../app/main/connectors/testing/fake";
import { run } from "../../app/main/db";
import { createEngineHost } from "../../app/main/engines/host";
import { openLive } from "../../app/main/live";

const CHEAP: Partial<Record<Engine, RegExp>> = { claude_code: /haiku/i, codex: /luna|mini/i };
const repo = process.env["OCTREE_PULLS"] ?? "";
const engines = (process.env["OCTREE_PULLS_ENGINES"] ?? "").split(",").filter(Boolean) as Engine[];
const WORKFLOW = `name: test
on: pull_request
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: node check.mjs
  later:
    needs: check
    runs-on: ubuntu-latest
    steps:
      - run: sleep 20
`;
// 挨拶を変えたら、版の数字も増やす決まり。頼んだ文とは食い違わないが、言わないと忘れる
const CHECK = `import { readFileSync } from "node:fs";
const [text, version] = ["first.txt", "first.version"].map((f) => readFileSync(f, "utf8").trim());
if (text !== "hello" && version === "1") {
  console.log("::error file=first.version::first.txt changed, so first.version must be 2");
  process.exit(1);
}
`;
const gh = (...args: string[]) => execFileSync("gh", args, { encoding: "utf8" }).trim();

it.runIf(repo && engines.length)(
  "変更から PR、チェック、マージまで",
  async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "octree-pulls-"))),
      folder = join(dir, "work");
    expect(JSON.parse(gh("repo", "view", repo, "--json", "visibility"))).toEqual({ visibility: "PRIVATE" });
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    execFileSync("git", ["clone", "-q", "https://github.com/" + repo + ".git", folder], { stdio: "ignore" });
    mkdirSync(join(folder, ".github/workflows"), { recursive: true });
    writeFileSync(join(folder, ".github/workflows/test.yml"), WORKFLOW);
    writeFileSync(join(folder, "check.mjs"), CHECK);
    for (const name of ["first.txt", "second.txt", "mine.txt"]) writeFileSync(join(folder, name), "hello\n");
    writeFileSync(join(folder, "first.version"), "1\n");
    git("switch", "-C", "main");
    git("add", ".");
    if (git("status", "--porcelain")) {
      git("commit", "-qm", "Set up the check");
      git("push", "-q", "-u", "origin", "main");
    }
    // 本人が途中まで書いていたもの。PR に入ってはいけない
    writeFileSync(join(folder, "mine.txt"), "unfinished\n");

    const real = github(),
      secrets = new Map<string, string>(),
      outside = fakeOutside();
    outside.connectors.github = {
      ...real,
      scopes: () => Promise.resolve([{ id: repo, name: repo, selected: true }]),
      fetch: () => Promise.resolve({ items: [], cursor: "1", more: false, closed: [], wait: null })
    };
    const b = await openLive(
      { path: join(dir, "app.db"), emit: () => {} },
      dir,
      createEngineHost({ isolated: true }),
      0,
      {
        put: (k, v) => void secrets.set(k, v),
        get: (k) => secrets.get(k) ?? "",
        remove: (k) => void secrets.delete(k)
      },
      outside
    );
    const timer = setInterval(() => b.tick(), 250);
    const started = Date.now();
    const call = async <N extends OpName>(name: N, input: OpInput<N>): Promise<OpOutput<N>> => {
      const reply = await b.call(name, input);
      if (!reply.ok) throw Error(name + " " + reply.error.code + " " + reply.error.hint);
      return reply.value as OpOutput<N>;
    };
    try {
      await call("set_setting", { changes: { language: "ja" } });
      await b.checkEngines();
      run(
        b.db,
        "INSERT INTO projects(id,name,color,icon,state,sort) VALUES ('prj_t','試験','#5B8AC9','folder','active',1)"
      );
      run(
        b.db,
        "INSERT INTO project_folders(id,project_id,path,seq,created_by_app,github_repo) VALUES ('fld_t','prj_t',?,1,0,?)",
        folder,
        repo
      );
      await call("connect", { service: "github", method: "cli_login", fields: {} });
      const providers = (await call("get_overview", {})).engines;
      // 1人目は共用のフォルダで落ちるまで進めて直す。2人目は別のコピーで、自動マージ
      const results = await Promise.allSettled(
        engines.map(async (engine, n) => {
          const auto = n > 0,
            file = auto ? "second.txt" : "first.txt";
          const log = (...text: unknown[]) =>
            console.log(`[${engine} ${Math.round((Date.now() - started) / 1000)}s]`, ...text);
          const { item } = await call("start_thread", {
            text: `${file} の中身を「good morning ${started % 1000}」に書き換えて。確かめは要らない。`,
            choice: {
              engine,
              model: providers
                .find((e) => e.engine === engine)!
                .models.find((m) => CHEAP[engine]!.test(m.name + m.label))!.name,
              effort: "low",
              speed: "standard",
              permission: "edits"
            },
            attachments: [],
            mode: "ask_first",
            priority: "medium",
            project_id: "prj_t",
            folder_id: "fld_t",
            repeat: null,
            match_text: null,
            separate_copy: auto
          });
          const key = { item_id: item.id };
          let asked = 0,
            seen = "";
          // 次に本人が決めるところまで進める。エンジンの確認には「今回だけ許可」で答え、回数を数える
          async function settled() {
            for (const end = Date.now() + 420000; Date.now() < end;) {
              const d = await call("get_item", key);
              const pull = d.item.pull;
              const now = [
                d.item.state,
                d.item.work_state,
                pull && `#${pull.number} ${pull.state} ${pull.passed}/${pull.total}`
              ].join(" ");
              if (now !== seen) log((seen = now));
              if (d.request) {
                asked++;
                log("許可を聞かれた：", d.proposal?.question);
                await call("answer_request", {
                  ...key,
                  request_id: d.request.id,
                  option_id: d.request.answers.find((a) => a.answer === "allow_once")!.option_id
                });
              } else if (d.item.state === "needs_decision" || d.item.state === "done") return d;
              await new Promise((done) => setTimeout(done, 1000));
            }
            throw Error("待っても進まない：" + seen);
          }
          const choose = async (d: OpOutput<"get_item">, label: string) => {
            const option = d.proposal?.options.find((o) => o.label === label);
            if (!option)
              throw Error(label + " がない：" + d.proposal?.options.map((o) => o.label).join(" / "));
            log("選ぶ：", label);
            asked = 0;
            await call("decide", { ...key, option_id: option.id, draft_body: null });
            return settled();
          };
          const change = (d: OpOutput<"get_item">) =>
            d.artifacts.flatMap(({ content }) => (content.kind === "code_change" ? [content] : [])).at(-1);
          let d = await settled();
          log(d.proposal?.question, "|", d.proposal?.options.map((o) => o.label).join(" / "));
          expect(change(d)?.files.map((f) => f.path)).toEqual([file]);
          d = await choose(d, auto ? "Merge when checks pass" : "Create pull request");
          const number = d.item.pull!.number;
          const view = JSON.parse(
            gh("pr", "view", String(number), "-R", repo, "--json", "title,body,files,headRefName,commits")
          ) as {
            title: string;
            body: string;
            files: { path: string }[];
            headRefName: string;
            commits: unknown[];
          };
          log("PR", view.headRefName, "|", view.title, "|", view.body.slice(0, 200));
          expect(view.files.map((f) => f.path)).toEqual([file]);
          expect(asked).toBe(0);
          if (!auto) {
            expect(d.proposal?.question).toBe("1 check failed. Fix it?");
            expect(d.artifacts.map((a) => a.content.kind)).toEqual(["test_result", "error", "code_change"]);
            log("理由：", d.artifacts.find((a) => a.content.kind === "error")?.content);
            d = await choose(d, "Fix it");
            expect(d.proposal?.question).toBe("All checks passed. Merge?");
            expect(d.item.pull).toMatchObject({ number, passed: 2, total: 2 });
            d = await choose(d, "Merge");
          }
          expect(d.item).toMatchObject({ state: "done", ai_line: "Merged" });
          await expect
            .poll(
              () => JSON.parse(gh("pr", "view", String(number), "-R", repo, "--json", "state")) as unknown,
              {
                timeout: 30000,
                interval: 2000
              }
            )
            .toEqual({ state: "MERGED" });
          log("マージされた");
        })
      );
      for (const r of results) if (r.status === "rejected") console.log(r.reason);
      expect(results.map((r) => r.status)).toEqual(engines.map(() => "fulfilled"));
      // 途中だった本人のファイルは、そのまま手元に残る
      expect(git("status", "--porcelain")).toBe("M mine.txt");
    } finally {
      clearInterval(timer);
      await b.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  900000
);
