import { fakeOutside } from "../../app/main/connectors/testing/fake";
// 本物の Claude Code・Codex で通す（テスト計画書 3章「本物とつなぐ」）。契約の使用量を使うので、手で動かす：
//   OCTREE_LIVE=claude_code,codex node scripts/vitest.mjs run --config vitest.live.config.ts
// 使い捨てのフォルダと、安いモデルと、「今回だけ許可」だけを使う
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Engine } from "@shared/codes";
import type { OctreeEvent } from "@shared/events";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { openLive } from "../../app/main/live";

const CHEAP = {
  claude_code: /haiku/i,
  codex: /luna|mini/i,
  opencode: /big-pickle/i,
  antigravity: /hydrogen/i,
  grok: /composer|4\.5|fast/i
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

it.each((process.env["OCTREE_LIVE"] ?? "").split(",").filter(Boolean) as Engine[])(
  "%s：頼む → 確認 → 許可 → 止める → 続ける → 返信 → 完了",
  async (engine) => {
    const dir = mkdtempSync(join(tmpdir(), "octree-live-")),
      folder = join(dir, "project"),
      data = join(dir, "data");
    mkdirSync(folder);
    mkdirSync(data);
    execFileSync("git", ["init", "-q", folder]);
    const events: OctreeEvent[] = [];
    const open = () =>
      openLive(
        { path: join(data, "app.db"), emit: (e) => events.push(e) },
        data,
        undefined,
        0,
        undefined,
        fakeOutside()
      );
    let app = await open(),
      timer = setInterval(() => app.tick(), 100);
    const call = <N extends OpName>(name: N, input: OpInput<N>): OpOutput<N> => {
      const reply = app.call(name, input);
      if (reply instanceof Promise || !reply.ok) throw Error(name + " " + JSON.stringify(reply));
      return reply.value as OpOutput<N>;
    };
    const t0 = Date.now(),
      log = (...parts: unknown[]) =>
        console.log(`[${engine} ${((Date.now() - t0) / 1000).toFixed(1)}]`, ...parts);
    const until = async (what: string, ready: () => boolean, ms = 120000) => {
      const end = Date.now() + ms;
      while (!ready()) {
        if (Date.now() > end) throw Error("待ちきれない：" + what + "\n" + JSON.stringify(show(), null, 1));
        await wait(150);
      }
      log(what);
    };
    let key = "";
    const get = () => call("get_item", { item_id: key });
    const show = () => {
      if (!key) return call("get_overview", {}).engines;
      const { item, run, proposal, request, messages, artifacts } = get();
      return {
        item: [item.state, item.work_state, item.ai_line, item.reason],
        run: run && [run.state, run.doing],
        proposal: proposal && [proposal.question, proposal.options.map((o) => o.label)],
        request: request?.kind,
        messages: messages.map((m) => [
          m.author_kind,
          m.kind,
          m.headline,
          m.body?.slice(0, 160),
          m.command?.output
        ]),
        artifacts: artifacts.map((a) => a.content.kind)
      };
    };
    try {
      await app.checkEngines();
      const info = call("get_overview", {}).engines.find((e) => e.engine === engine)!;
      log("状態", JSON.stringify({ ...info, account: info.account ? "あり" : null }));
      expect(["available", "update_available"]).toContain(info.state);
      const model = info.models.find((m) => CHEAP[engine].test(m.name + m.label))!.name;
      const choice = { engine, model, effort: "high", speed: "standard", permission: "ask" } as const;
      const { project } = call("create_project", {
        name: "試し",
        color: "#E8833A",
        icon: "folder",
        folders: [folder]
      });
      key = call("start_thread", {
        text: "Run the shell command `echo hi > hello.txt`. Then run `for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do echo octree-tick $i >> tick.txt; sleep 1; done` in the foreground.",
        attachments: [],
        project_id: project.id,
        folder_id: null,
        separate_copy: false,
        priority: null,
        repeat: null,
        match_text: null,
        mode: "ask_first",
        choice
      }).item.id;
      const allow = async (what: string) => {
        await until(what, () => !!get().request);
        const { request, proposal, messages } = get();
        log("聞かれた", JSON.stringify(messages.at(-1)));
        log("確認", proposal!.question, proposal!.options.map((o) => o.label).join(" / "));
        call("answer_request", {
          item_id: key,
          request_id: request!.id,
          option_id: request!.answers.find((a) => a.answer === "allow_once")!.option_id
        });
      };
      await allow("1つ目の確認が来た");
      await until("ファイルができた", () => existsSync(join(folder, "hello.txt")));
      if (!existsSync(join(folder, "tick.txt"))) await allow("2つ目の確認が来た");
      await until("長いコマンドが動いた", () => existsSync(join(folder, "tick.txt")));
      await wait(1500);
      call("stop_run", { item_id: key });
      const ticks = () => readFileSync(join(folder, "tick.txt"), "utf8").trim().split("\n").length;
      await wait(1500);
      const stopped = ticks();
      await wait(2500);
      expect(ticks(), "止めたあとも動いている").toBe(stopped);
      expect(get().item.work_state).toBe("stopped");
      log("止まった", stopped);
      // 作業中にアプリを閉じて、開き直す
      await app.close();
      clearInterval(timer);
      app = await open();
      timer = setInterval(() => app.tick(), 100);
      await app.checkEngines();
      expect(get().item.work_state).toBe("stopped");
      call("reply_thread", {
        item_id: key,
        body: "Do not run the loop again. Which file did you create first? Answer with only the file name, then finish. No decision is needed.",
        attachments: [],
        choice
      });
      await until("続きの答えが来た", () => get().item.state === "needs_decision" && !get().request);
      const { messages } = get();
      expect(messages.map((m) => m.body ?? m.headline).join("\n")).toContain("hello.txt");
      log("終わり", JSON.stringify(show()));
      // 横で相談する。答えだけが返り、ファイルは変わらない
      const { turn } = call("ask", {
        item_id: key,
        question: "Which file did the agent create first? Also list one risk as a Markdown bullet.",
        attachments: [],
        choice,
        replace_turn_id: null
      });
      const answer = () => get().ask.turns.find((t) => t.id === turn.id)!;
      await until("相談の答えが来た", () => answer().state !== "answering");
      log("相談", JSON.stringify(answer()));
      expect(answer()).toMatchObject({ state: "done", format: "markdown" });
      expect(answer().answer).toContain("hello.txt");
      call("reply", {
        item_id: key,
        body: "Now ask me to choose between names A and B using the octree ask_decision tool.",
        attachments: [],
        choice: null
      });
      await until(
        "AI が判断を頼んだ",
        () =>
          (get().proposal?.options.length ?? 0) >= 2 &&
          !get().request &&
          get().item.state === "needs_decision" &&
          get().run?.state !== "working"
      );
      log("判断", JSON.stringify(get().proposal));
      const first = get().proposal!.options.find((o) => o.next_state !== "needs_decision")!;
      call("decide", { item_id: key, option_id: first.id, draft_body: null });
      await until("選んだあとの続きが終わった", () => get().item.state !== "in_progress");
      if (get().item.state !== "done") call("mark_done", { item_id: key });
      expect(get().item.state).toBe("done");
      log("完了", JSON.stringify(show()));
    } finally {
      clearInterval(timer);
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  420000
);
