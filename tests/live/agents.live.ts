import { fakeOutside } from "../../app/main/connectors/testing/fake";
// 本物の Claude Code・Codex に手分けさせて、様子と結果が記録に残るかを見る。契約の使用量を使うので、手で動かす：
//   OCTREE_LIVE=claude_code,codex node scripts/vitest.mjs run --config vitest.live.config.ts tests/live/agents.live.ts
// 使い捨てのフォルダと、安いモデルだけを使う
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Engine } from "@shared/codes";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { createEngineHost } from "../../app/main/engines/host";
import { openLive } from "../../app/main/live";

const CHEAP = /haiku|luna|mini/i;
const WORK =
  "Subagent 1 is named 'Count lines': it runs `sleep 5; wc -l a.txt`. Subagent 2 is named 'Write note': it creates the file note.txt containing the single line `hello`; if that needs approval, it asks for it. Do none of this yourself.";
const CASES = {
  // 親が待つ
  waits: `Use exactly two subagents in parallel. ${WORK} Wait for both, then answer with one short line.`,
  // 親が先に答え終わる。残っているあいだは、終わりにしない
  leaves: `Use exactly two subagents in parallel (in the background if you can choose). ${WORK} Do not wait for them: after starting both, end your turn at once with the single word started.`
};
const engines = (process.env["OCTREE_LIVE"] ?? "").split(",").filter(Boolean) as Engine[];
const cases = engines.flatMap((engine) =>
  Object.entries(CASES).map(([name, text]) => [engine, name, text] as const)
);

it.concurrent.each(cases)("%s：手分け（%s）", { timeout: 120000 }, async (engine, name, text) => {
  const dir = mkdtempSync(join(tmpdir(), "octree-live-agents-")),
    folder = join(dir, "project"),
    data = join(dir, "data");
  mkdirSync(folder);
  mkdirSync(data);
  writeFileSync(join(folder, "a.txt"), "one\ntwo\n");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.test", ...args]);
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "start");
  const app = await openLive(
    { path: join(data, "app.db"), emit: () => {} },
    data,
    createEngineHost({ isolated: true }),
    0,
    undefined,
    fakeOutside()
  );
  const timer = setInterval(() => app.tick(), 100);
  const call = <N extends OpName>(op: N, input: OpInput<N>): OpOutput<N> => {
    const reply = app.call(op, input);
    if (reply instanceof Promise || !reply.ok) throw Error(op + " " + JSON.stringify(reply));
    return reply.value as OpOutput<N>;
  };
  const t0 = Date.now(),
    log = (...parts: unknown[]) =>
      console.log(`[${engine} ${name} ${((Date.now() - t0) / 1000).toFixed(1)}]`, ...parts);
  try {
    await app.checkEngines();
    const info = call("get_overview", {}).engines.find((e) => e.engine === engine)!;
    const model = info.models.find((m) => CHEAP.test(m.name + m.label))!.name;
    const { project } = call("create_project", {
      name: "試し",
      color: "#E8833A",
      icon: "folder",
      folders: [folder]
    });
    const key = call("start_thread", {
      text,
      attachments: [],
      project_id: project.id,
      folder_id: null,
      separate_copy: false,
      priority: null,
      repeat: null,
      match_text: null,
      mode: "ask_first",
      choice: { engine, model, effort: "low", speed: "standard", permission: "ask" }
    }).item.id;
    const get = () => call("get_item", { item_id: key });
    const agents = () => get().messages.flatMap((m) => m.work?.agents ?? []);
    let last = "";
    const doing = new Set<string>();
    for (const end = Date.now() + 100000; ; await new Promise((r) => setTimeout(r, 150))) {
      const d = get(),
        now = JSON.stringify(agents().map((a) => [a.name, a.state, a.doing?.kind, a.doing?.text]));
      if (now !== last) log((last = now));
      for (const a of agents()) if (a.doing?.text) doing.add(a.name);
      if (d.request) {
        log("聞かれた", d.proposal?.question);
        call("answer_request", {
          item_id: key,
          request_id: d.request.id,
          option_id: d.request.answers.find((a) => a.answer === "allow_once")!.option_id
        });
      } else if (d.item.state === "needs_decision") break;
      if (Date.now() > end) throw Error("待ちきれない " + JSON.stringify([d.item, d.run, now]));
    }
    const list = agents();
    log(
      "終わり",
      JSON.stringify(list.map((a) => [a.name, a.state, (a.ended_at ?? 0) - a.started_at, a.result]))
    );
    log("記録", JSON.stringify(get().messages.map((m) => [m.kind, m.body?.slice(0, 80)])));
    expect(list).toHaveLength(2);
    expect(list.every((a) => a.state === "done" && a.name && a.ended_at && a.result)).toBe(true);
    expect(doing.size, "していることが届かない").toBeGreaterThan(0);
    // 手分けした先が変えたファイルも、この回の差分に入る
    const change = get().artifacts.find((a) => a.content.kind === "code_change")?.content;
    expect(change?.kind === "code_change" && change.files.map((f) => f.path)).toEqual(["note.txt"]);
  } finally {
    clearInterval(timer);
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
