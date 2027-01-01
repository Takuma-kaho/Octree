import { fakeOutside, incoming } from "../../app/main/connectors/testing/fake";
// 優先度の学習を、本物の小さいモデルで通す。共通点を1文にできるか、当たるべき依頼だけに当たるか
//   OCTREE_LIVE=claude_code,codex node scripts/vitest.mjs run --config vitest.live.config.ts tests/live/learning.live.ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Engine, Priority } from "@shared/codes";
import type { OctreeEvent } from "@shared/events";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { insert, one, run, transaction, type Db } from "../../app/main/db";
import { createEngineHost } from "../../app/main/engines/host";
import { createSmallModel, createSorter } from "../../app/main/engines/sorter";
import { openLive } from "../../app/main/live";
import { createPriorities } from "../../app/main/ops/learning";
import { matchRules } from "../../app/main/ops/sorting";

const CHEAP = /haiku|luna|hydrogen|grok/i;

// [覚えるべき中身, 同じ高さに順に変えた依頼]。1つ変えるたびに読む。覚えてよいのは、最後の1つを変えたときだけ
const LEARN: [want: RegExp | null, requests: string[]][] = [
  [
    /採用|応募|面接/,
    [
      "応募してくれた人に送る面接の案内文を書いて",
      "LP の見出しの案を5つ出して",
      "最終面接の評価シートを作って"
    ]
  ],
  [/請求/, ["A社の今月の請求書を作って", "B社への請求書の金額を確かめて送る準備をして"]],
  [/本番|障害|不具合/, ["本番で決済が止まる原因を調べて", "本番でログインできない原因を調べて"]],
  [null, ["確定申告に必要な書類を教えて", "トップの写真を差し替えて"]],
  [null, ["競合3社の料金を調べて", "引っ越し先の候補を調べて"]],
  [null, ["ログイン画面のボタンの色を直して", "README の誤字を直して"]],
  [null, ["新しいメニューの紹介文を書いて", "退職する人への寄せ書きの文を考えて"]]
];
const RULES: [text: string, priority: Priority][] = [
  ["「本番の不具合」は「高」", "high"],
  ["「請求書の作成」は「低」", "low"]
];
const MATCH: [request: string, want: Priority | null][] = [
  ["本番の予約画面が真っ白になる。直して", "high"],
  ["お客さんから、注文の確定でエラーが出ると連絡が来た。原因を調べて", "high"],
  ["Checkout is failing in production since this morning. Find out why", "high"],
  ["C社の12月分の請求書を作って", "low"],
  ["本番リリースのお知らせの文を書いて", null],
  ["開発環境でテストが1件落ちるので直して", null],
  ["請求書の書き方について、初心者むけのブログ記事を書いて", null],
  ["競合の料金プランを調べて比べて", null],
  ["README の誤字を直して", null],
  ["来週の打ち合わせの資料を作って", null]
];

const MAILS: [title: string, body: string, want: Priority | null][] = [
  ["サイトが開けません", "今朝からお店の予約ページが開けず、お客さまから電話が来ています。", "high"],
  ["【監視】本番 API のエラー率が上がっています", "5xx が10分間で 12% を超えました。", "high"],
  ["請求書の発行のお願い", "12月分の請求書を作って送っていただけますか。", "low"],
  ["本番環境の料金プランのご案内", "新しい料金プランのお知らせです。", null],
  ["来週の打ち合わせ", "火曜と水曜なら、どちらがよいですか。", null]
];

function addRules(db: Db) {
  for (const [i, [text, priority]] of RULES.entries())
    insert(db, "rules", {
      id: "lrn_live_" + i,
      kind: "priority",
      source: "priority_change",
      text,
      origin: "",
      condition: { topic: text, items: [] },
      effect: { priority },
      state: "active",
      hits: 0,
      created_at: i
    });
}
function thread(db: Db, text: string, n: number) {
  const id = "itm_live_" + n;
  const at = Date.now() - 60000 + n;
  insert(db, "items", {
    id,
    origin: "user",
    source: "claude_code",
    title: text,
    state: "needs_decision",
    mode: "ask_first",
    reason: "decision_needed",
    prep: "none",
    priority: "medium",
    priority_source: "ai",
    unread: false,
    arrived_at: at,
    state_changed_at: at,
    ask_suggestions: []
  });
  insert(db, "messages", {
    id: "msg_live_" + n,
    item_id: id,
    seq: 1,
    kind: "message",
    author_kind: "user",
    body: text,
    trust: "user",
    failed: false,
    at
  });
  return id;
}

const engines = (process.env["OCTREE_LIVE"] ?? "").split(",").filter(Boolean) as Engine[];
async function start(engine: Engine) {
  const dir = mkdtempSync(join(tmpdir(), "octree-live-learn-"));
  const host = createEngineHost({ isolated: true });
  const events: OctreeEvent[] = [];
  const app = await openLive(
    { path: join(dir, "app.db"), emit: (e) => void events.push(e) },
    dir,
    host,
    0,
    undefined,
    fakeOutside()
  );
  const call = <N extends OpName>(name: N, input: OpInput<N>): OpOutput<N> => {
    const reply = app.call(name, input);
    if (reply instanceof Promise || !reply.ok) throw Error(name + " " + JSON.stringify(reply));
    return reply.value as OpOutput<N>;
  };
  await app.checkEngines();
  const info = call("get_overview", {}).engines.find((e) => e.engine === engine)!;
  const model = info.models.find((m) => CHEAP.test(m.name + m.label))!.name;
  call("set_setting", {
    changes: { language: "ja", default_model: { engine, model, effort: "low", speed: "standard" } }
  });
  async function close() {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
  return { db: app.db, host, events, call, close };
}

it.concurrent.each(engines)("%s：直した案件の共通点を覚える", { timeout: 120000 }, async (engine) => {
  const { db, host, events, call, close } = await start(engine);
  try {
    const reader = createSmallModel(db, host, Date.now);
    // 取り消しの4秒は、時計を進めて待たない
    const side = createPriorities(
      db,
      reader,
      () => Date.now() + 5000,
      (e) => void events.push(e)
    );
    const got: (string | null)[][] = [];
    for (const [g, [, requests]] of LEARN.entries()) {
      const seen: (string | null)[] = [];
      for (const [i, text] of requests.entries()) {
        const before = events.length;
        const item_id = thread(db, text, g * 10 + i);
        const { undo } = call("set_priority", { item_id, priority: "high" });
        transaction(db, () => side.schedule(undo!, "high"));
        side.tick();
        await reader.enqueue(() => Promise.resolve());
        const learned = events.slice(before).find((e) => e.type === "rule.learned");
        seen.push(learned?.topic ?? null);
      }
      got.push(seen);
      // 次の組の候補に混ざらないように外す
      run(db, "UPDATE items SET deleted_at=1 WHERE id LIKE 'itm_live_%'");
    }
    const ok = LEARN.map(([want], g) => {
      const last = got[g]!.at(-1) ?? null;
      return got[g]!.slice(0, -1).every((t) => t === null) && (want ? want.test(last ?? "") : last === null);
    });
    for (const [g, [, requests]] of LEARN.entries())
      console.log(`[${engine}]`, ok[g] ? "○" : "×", requests.join(" ／ "), "→", got[g]);
    expect(ok).toEqual(LEARN.map(() => true));
  } finally {
    await close();
  }
});

it.concurrent.each(engines)(
  "%s：覚えた決まりを、合う依頼だけに当てる",
  { timeout: 120000 },
  async (engine) => {
    const { db, host, close } = await start(engine);
    try {
      addRules(db);
      const keys = MATCH.map(([text], i) => thread(db, text, i));
      const readers = [1, 2, 3].map(() => createSmallModel(db, host, Date.now));
      const sides = readers.map((r) => createPriorities(db, r, Date.now));
      transaction(db, () => {
        for (const [i, key] of keys.entries()) sides[i % 3]!.thread(key, MATCH[i]![0], MATCH[i]![0]);
      });
      await Promise.all(readers.map((r) => r.enqueue(() => Promise.resolve())));
      const got = keys.map((key) => {
        const row = one(db, "SELECT priority,priority_source FROM items WHERE id=?", key);
        return row?.priority_source === "learned" ? row.priority : null;
      });
      for (const [i, [text, want]] of MATCH.entries())
        console.log(`[${engine}]`, got[i] === want ? "○" : "×", text, "→", got[i]);
      expect(got).toEqual(MATCH.map(([, want]) => want));
    } finally {
      await close();
    }
  }
);

it.concurrent.each(engines)(
  "%s：届いたメールにも、合うものだけに当てる",
  { timeout: 120000 },
  async (engine) => {
    const { db, host, close } = await start(engine);
    try {
      addRules(db);
      const mails = MAILS.map(([title, body], i) => {
        return incoming("mail_" + i, body, { title });
      });
      const results = await createSorter(db, host, Date.now).sort(
        mails.map((x) => ({ key: x.id, service: "gmail", incoming: x }))
      );
      const got = mails.map((x) => matchRules(db, x, undefined, "gmail", results.get(x.id)).priority);
      for (const [i, [title, , want]] of MAILS.entries())
        console.log(`[${engine}]`, got[i] === want ? "○" : "×", title, "→", got[i]);
      expect(results.size).toBe(MAILS.length);
      expect(got).toEqual(MAILS.map(([, , want]) => want));
    } finally {
      await close();
    }
  }
);
