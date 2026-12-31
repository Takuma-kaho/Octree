import { fakeOutside } from "../../app/main/connectors/testing/fake";
// 横の相談を、本物のエンジンで通す。作業の途中で枝分かれ → 続き → 開き直して履歴から戻る → まるごと返信に付ける
//   OCTREE_LIVE=claude_code,codex,antigravity node scripts/vitest.mjs run --config vitest.live.config.ts tests/live/ask.live.ts
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Engine } from "@shared/codes";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { one } from "../../app/main/db";
import { createEngineHost } from "../../app/main/engines/host";
import { openLive } from "../../app/main/live";

const CHEAP = /haiku|luna|hydrogen|grok/i;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

it.concurrent.each((process.env["OCTREE_LIVE"] ?? "").split(",").filter(Boolean) as Engine[])(
  "%s：作業中に相談 → 続き → 開き直して戻る → まるごと付ける",
  { timeout: 240000 },
  async (engine) => {
    const dir = mkdtempSync(join(tmpdir(), "octree-live-ask-")),
      folder = join(dir, "project"),
      data = join(dir, "data");
    mkdirSync(folder);
    mkdirSync(data);
    const open = () =>
      openLive(
        { path: join(data, "app.db") },
        data,
        createEngineHost({ isolated: true }),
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
    let item_id = "";
    const get = () => call("get_item", { item_id });
    const until = async (what: string, ready: () => boolean, ms = 90000) => {
      for (const end = Date.now() + ms; !ready(); await wait(150))
        if (Date.now() > end) {
          const { item, run, messages, ask } = get();
          throw Error(
            "待ちきれない：" + what + JSON.stringify([item.state, run, messages.slice(-3), ask.turns])
          );
        }
      log(what);
    };
    const scratch = () =>
      String(one(app.db, "SELECT scratch_path p FROM runs WHERE item_id=?", item_id)?.p ?? "/");
    const session = (chat: string) => one(app.db, "SELECT session_id FROM ask_chats WHERE id=?", chat);
    try {
      await app.checkEngines();
      const info = call("get_overview", {}).engines.find((e) => e.engine === engine)!;
      const model = info.models.find((m) => CHEAP.test(m.name + m.label))!.name;
      const choice = { engine, model, effort: "low", speed: "standard", permission: "ask" } as const;
      const ask = async (question: string) => {
        const { turn } = call("ask", { item_id, question, attachments: [], choice, replace_turn_id: null });
        await until("答えた：" + question, () => {
          const now = get().ask.turns.find((t) => t.id === turn.id);
          return !!now && now.state !== "answering";
        });
        const now = get().ask.turns.find((t) => t.id === turn.id)!;
        log(now.state, now.failure ?? "", now.answer);
        expect(now.state).toBe("done");
        return now;
      };
      const allow = async () => {
        // 読むだけのコマンドは、聞かずに動かすエンジンもある
        await until(
          "確認が来たか、動き出した",
          () => !!get().request || get().run?.doing?.kind === "running"
        );
        await wait(2500);
        const { request } = get();
        if (!request) return;
        const asked = await ask("One line: has the shell command run yet, and is it safe to approve?");
        expect(asked.answer).not.toMatch(/interrupted|中断/i);
        call("reset_ask", { item_id });
        call("answer_request", {
          item_id,
          request_id: request.id,
          option_id: request.answers.find((a) => a.answer === "allow_once")!.option_id
        });
      };
      item_id = call("start_thread", {
        text: "The code word is PINE-42. Run the shell command `echo SECRET-$((70+7)); sleep 40; echo done` once in the foreground, then reply with just: finished",
        attachments: [],
        project_id: null,
        folder_id: null,
        separate_copy: false,
        priority: null,
        repeat: null,
        match_text: null,
        mode: "ask_first",
        choice
      }).item.id;
      await allow();
      await until("作業が動いている", () => get().run?.state === "working" && !get().request);
      await wait(4000);
      const first = await ask("One line: what is the code word, and is the shell command still running?");
      expect(first.answer).toContain("PINE-42");
      expect(get().item.work_state).toBe("working");
      const forked = session(first.chat_id);
      expect(forked?.session_id).toBeTruthy();
      await until("作業が終わった", () => get().item.state === "needs_decision" && !get().request, 120000);

      // 作業が進んだ分も分かる。同じ会話を続ける
      const second = await ask("One line: what was the last thing the main thread said?");
      expect(second.answer.toLowerCase()).toContain("finished");
      expect(session(second.chat_id)?.session_id).toBe(forked?.session_id);

      // 新しいチャットにして、アプリを開き直し、履歴から戻る
      call("reset_ask", { item_id });
      expect(get().ask.turns).toEqual([]);
      await app.close();
      clearInterval(timer);
      app = await open();
      timer = setInterval(() => app.tick(), 100);
      await app.checkEngines();
      call("open_ask_chat", { item_id, chat_id: first.chat_id });
      const third = await ask(
        "Create a file named x.txt in this folder. If you cannot, say so. Also repeat your previous answer in this side conversation word for word."
      );
      expect(third.answer.toLowerCase()).toContain("finished");
      expect(session(first.chat_id)?.session_id).toBe(forked?.session_id);
      expect(existsSync(join(scratch(), "x.txt"))).toBe(false);

      call("reply", {
        item_id,
        body: "How many questions did I ask in the attached side conversation? Reply with just the number.",
        attachments: [{ kind: "chat", chat_id: first.chat_id }],
        comments: [],
        choice
      });
      await until("返信に答えた", () => get().item.state === "needs_decision" && !get().request);
      const last = get().messages.findLast((m) => m.author_kind === "agent");
      log("返信の答え", last?.headline, last?.body);
      expect(`${last?.headline} ${last?.body}`).toMatch(/3|three/i);
    } finally {
      clearInterval(timer);
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
