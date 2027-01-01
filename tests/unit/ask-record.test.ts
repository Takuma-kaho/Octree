import type { Message } from "@shared/model/item";
import { expect, it } from "vitest";
import { askRecord } from "../../app/main/engines/ask-record";

type Context = Parameters<typeof askRecord>[0];
const base: Context = {
  title: "調査",
  status: { state: "in_progress", work: "working", doing: null },
  messages: [],
  artifacts: [],
  pins: [],
  attachments: [],
  history: [],
  partial_answer: ""
};
function message(seq: number, body: string): Message {
  return {
    id: "m" + seq,
    seq,
    at: seq,
    kind: "message",
    body,
    author_kind: seq === 1 ? "user" : "person",
    trust: seq === 1 ? "user" : "external_untrusted",
    author_name: null,
    author_address: null,
    author_color: null,
    engine: null,
    model: null,
    label: null,
    headline: null,
    quote: null,
    to: null,
    failed: false,
    command: null,
    work: null,
    image: null,
    attachments: [],
    comments: []
  };
}
const diff: Context["artifacts"][number] = {
  id: "diff",
  item_id: "item",
  message_id: null,
  name: "変更",
  trust: "local_workspace",
  content: {
    kind: "code_change",
    added: 1,
    removed: 0,
    pull_request: null,
    files: [
      {
        path: "a.ts",
        added: 1,
        removed: 0,
        hunk: {
          old_start: 1,
          new_start: 1,
          context: "",
          lines: [{ sign: "+", text: "new line" }],
          more: 0
        }
      }
    ]
  }
};

it("省略がなければ従来と同じJSONを渡す", () => {
  const turn = { question: "進捗は？", answer: "作業中", attachments: [] };
  const context = { ...base, messages: [message(1, "調べて")], history: [turn] };
  expect(askRecord({ ...context, history: [{ ...turn, at: 2 }] }, new Set())).toEqual({
    trimmed: false,
    text: JSON.stringify(context)
  });
});

it("日本語の長い案件では依頼と、案件・相談を合わせて新しいものを時系列で残す", () => {
  const messages = Array.from({ length: 3000 }, (_, i) => message(i + 1, i ? "調査中".repeat(1000) : "依頼"));
  const turn = (at: number) => ({ at, question: "確認" + at, answer: "答え".repeat(1500), attachments: [] });
  const { text, trimmed } = askRecord(
    { ...base, messages, history: [turn(2), turn(2999), turn(3001)] },
    new Set()
  );
  expect(trimmed).toBe(true);
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(64_000);
  const record = JSON.parse(text) as Context;
  expect(record.messages?.map((m) => m.seq)).toEqual([1, 2996, 2997, 2998, 2999, 3000]);
  expect(record.messages?.map((m) => m.body?.endsWith("[…]"))).toEqual([
    false,
    true,
    false,
    false,
    false,
    false
  ]);
  expect(record.history?.map((t) => t.question)).toEqual(["確認2999", "確認3001"]);
});

it("長い文を貼った依頼でも最近のやり取りを残し、ほかが短ければ依頼を全部渡す", () => {
  const first = message(1, "貼った文".repeat(6000));
  const recent = Array.from({ length: 8 }, (_, i) => message(i + 2, "最近の話".repeat(300)));
  const read = (messages: Message[]) => {
    const { text, trimmed } = askRecord({ ...base, messages }, new Set());
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(64_000);
    return { trimmed, messages: (JSON.parse(text) as Context).messages! };
  };
  const long = read([first, ...recent]);
  expect(long.trimmed).toBe(true);
  expect(long.messages.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(long.messages[0]?.body).toMatch(/^貼った文.*\[…\]$/);
  const small = { ...first, body: "貼った文".repeat(4000) };
  expect(read([small, message(2, "最新")])).toEqual({
    trimmed: false,
    messages: [small, message(2, "最新")]
  });
});

it("長いコマンド出力は絵文字を割らず末尾の2000文字と省略の印を残す", () => {
  const tail = "😀" + "あ".repeat(1999);
  const command = { line: "ls", summary: "", output: "冒頭" + tail, exit_code: 0 };
  const m = { ...message(2, ""), command };
  const { text, trimmed } = askRecord({ ...base, messages: [m] }, new Set());
  expect(trimmed).toBe(true);
  expect(JSON.parse(text)).toMatchObject({
    messages: [{ command: { output: "[…]" + tail }, trust: m.trust }]
  });
  expect(command.output).toBe("冒頭" + tail);
});

it("差分はファイル名と行数に絞り、問いに付けた分はすべて残す", () => {
  const full = { ...diff, id: "full" };
  const context: Context = {
    ...base,
    artifacts: [diff, full],
    attachments: [{ kind: "artifact", src: "full", name: full.name }]
  };
  const { text, trimmed } = askRecord(context, new Set(["full"]));
  expect(trimmed).toBe(true);
  expect((JSON.parse(text) as Context).artifacts).toEqual([
    {
      ...diff,
      content: {
        kind: "code_change",
        added: 1,
        removed: 0,
        pull_request: null,
        files: [{ path: "a.ts", added: 1, removed: 0 }]
      }
    },
    full
  ]);
});

it("入りきらない成果物は名前と出どころを残し、ピンを付けたら上限を超えても全文を残す", () => {
  const art = { ...diff, content: { kind: "command" as const, line: "長文".repeat(16000) } };
  const messages = [message(1, "最初".repeat(500)), message(2, "中間"), message(3, "最新".repeat(500))];
  const context = { ...base, artifacts: [art], messages };
  const plain = askRecord(context, new Set());
  expect(JSON.parse(plain.text)).toMatchObject({
    artifacts: [{ id: art.id, kind: "command", name: art.name, trust: art.trust }]
  });
  expect(plain.text).not.toContain("長文");
  const pin = {
    id: "pin",
    chat_id: "chat",
    artifact_id: art.id,
    n: 1,
    page: 0,
    path: "",
    fx: 0,
    fy: 0,
    x: 0,
    y: 0,
    sent: true
  };
  const { text, trimmed } = askRecord(
    { ...context, pins: [pin], attachments: [{ kind: "pin", name: "1", src: pin.id }] },
    new Set([art.id])
  );
  expect(trimmed).toBe(true);
  const record = JSON.parse(text) as Context;
  expect(record).toMatchObject({ artifacts: [art], pins: [pin] });
  expect(record.messages?.map((m) => m.trust)).toEqual(["user", "external_untrusted"]);
  expect(record.messages?.[0]?.body).toMatch(/^最初.*\[…\]$/);
  expect(record.messages?.[1]?.body).toMatch(/^最新.*\[…\]$/);
});

it("依頼と直近の1通が長くても両方を残し、中断した回答は末尾を残す", () => {
  const long = '😀"\n'.repeat(20000);
  const { text, trimmed } = askRecord(
    { ...base, messages: [message(1, long), message(2, long)], partial_answer: long + "続き" },
    new Set()
  );
  expect(trimmed).toBe(true);
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(64_000);
  const record = JSON.parse(text) as Context;
  expect(record.messages?.map((m) => m.body?.endsWith("[…]"))).toEqual([true, true]);
  expect(record.partial_answer.endsWith("続き")).toBe(true);
});

function read(context: Partial<Context>, attached: string[] = []) {
  const { text, trimmed } = askRecord({ ...base, ...context }, new Set(attached));
  return { trimmed, size: Buffer.byteLength(text), record: JSON.parse(text) as Context };
}
const turn = (at: number, answer: string) => ({ at, question: "確認" + at, answer, attachments: [] });

it("相談の長い履歴が先に枠を埋めても、最新の1通の見出しやコメントは残る", () => {
  const last = {
    ...message(2, "試験は通りました"),
    kind: "question" as const,
    headline: "公開してよいですか？"
  };
  const { record, size } = read({
    messages: [message(1, "依頼"), last],
    history: [turn(100, "a".repeat(40_000)), turn(200, "b".repeat(30_000))]
  });
  expect(record.messages?.at(-1)).toEqual(last);
  expect(record.history?.map((t) => t.answer.endsWith("[…]"))).toEqual([true, false]);
  expect(size).toBeLessThanOrEqual(64_000);
});

it.each([
  ["見出し", { kind: "question" as const, body: null, headline: "問い".repeat(30_000) }],
  ["引用", { body: "", quote: "引用".repeat(30_000) }],
  [
    "コマンドの最後の行",
    { command: { line: "curl", summary: "x".repeat(70_000), output: "x".repeat(70_000), exit_code: 1 } }
  ]
])("最新の1通の%sが長くても、切って残し、前のやり取りも渡す", (_, fields) => {
  const last = { ...message(4, "要約"), ...fields };
  const { record, trimmed, size } = read({
    messages: [message(1, "依頼"), message(2, "途中"), message(3, "続き"), last],
    history: [turn(2, "答え")]
  });
  expect(trimmed).toBe(true);
  expect(size).toBeLessThanOrEqual(64_000);
  expect(record.messages?.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
  expect(record.history).toHaveLength(1);
  expect(record.messages?.at(-1)).toMatchObject({ id: "m4", kind: last.kind, trust: last.trust });
  expect(JSON.stringify(record.messages?.at(-1))).toContain("[…]");
});

it("大きな添付があっても書きかけの答えの終わりを残し、長い書きかけは最新の1通を押し出さない", () => {
  const big = { ...diff, content: { kind: "command" as const, line: "長文".repeat(16_000) } };
  const partial_answer = "はじめ。".repeat(500) + "ここで止まった";
  expect(read({ artifacts: [big], partial_answer }, [big.id]).record.partial_answer).toMatch(
    /はじめ。ここで止まった$/
  );
  const last = { ...message(2, "失敗しました"), failed: true, headline: "確認して" };
  const long = read({ messages: [message(1, "依頼"), last], partial_answer: partial_answer.repeat(20) });
  expect(long.record.messages?.at(-1)).toEqual(last);
  expect(long.record.partial_answer.endsWith("ここで止まった")).toBe(true);
});

it("長いスレッドでも、下書きと、新しい1通で渡された成果物の中身は残す", () => {
  const messages = Array.from({ length: 100 }, (_, i) => message(i + 1, "経緯".repeat(500)));
  const report = {
    ...diff,
    id: "report",
    message_id: "m100",
    content: { kind: "command" as const, line: "新しい報告" }
  };
  const old = {
    ...report,
    id: "old",
    message_id: "m2",
    content: { kind: "command" as const, line: "古い報告".repeat(3000) }
  };
  const draft = {
    message_id: "d",
    to: "",
    body: "返信の下書き",
    trust: "user"
  } as unknown as Context["draft"] & object;
  const { record } = read({ messages, artifacts: [old, report], draft });
  expect(record.draft).toEqual(draft);
  expect(record.artifacts).toEqual([
    { id: "old", kind: "command", name: old.name, trust: old.trust },
    report
  ]);
});

it("中身の行がない差分だけなら、省いたとは言わない", () => {
  const empty = {
    ...diff,
    content: { ...diff.content, files: [{ path: "a.png", added: 0, removed: 0, hunk: null }] }
  };
  expect(read({ artifacts: [empty] })).toMatchObject({
    trimmed: false,
    record: { artifacts: [empty] }
  });
});

it("どんな長さの組み合わせでも、付けたものがなければ上限を超えず、順番と出どころが崩れない", () => {
  let seed = 7;
  const n = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
  const text = () => ["あ", "😀", '"\n', "a", "\u0007"][n(5)]!.repeat([0, 3, 300, 9000, 40_000][n(5)]!);
  for (let round = 0; round < 300; round++) {
    const messages = Array.from({ length: n(12) }, (_, i) => ({
      ...message(i + 1, text()),
      headline: n(3) ? null : text(),
      quote: n(4) ? null : text(),
      command: n(4) ? null : { line: text(), summary: text(), output: text(), exit_code: 0 }
    }));
    const { record, size } = read({
      title: text(),
      messages,
      artifacts: n(2)
        ? [diff, { ...diff, id: "b", message_id: "m2", content: { kind: "command", line: text() } }]
        : [],
      history: Array.from({ length: n(5) }, (_, i) => turn(i * 3, text())),
      partial_answer: n(2) ? text() : ""
    });
    expect(size).toBeLessThanOrEqual(64_000);
    const seqs = record.messages!.map((m) => m.seq);
    expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
    expect(record.messages!.every((m) => m.trust === messages[m.seq - 1]!.trust)).toBe(true);
    if (messages.length) expect(seqs).toEqual(expect.arrayContaining([1, messages.length]));
  }
});
