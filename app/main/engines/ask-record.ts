import type { Artifact } from "@shared/model/artifact";
import type { AskTurn, AttachmentView, Doing, ItemDetail, Message, Pin } from "@shared/model/item";

interface Context {
  title: string;
  status: {
    state: string;
    work: string | null;
    doing: Doing | null;
    approval?: { kind: string; question?: string };
  };
  messages?: Message[];
  artifacts: (Artifact & { trust: unknown })[];
  draft?: NonNullable<ItemDetail["draft"]> & { trust: unknown };
  pins: Pin[];
  attachments: AttachmentView[];
  history?: Pick<AskTurn, "at" | "question" | "answer" | "attachments">[];
  partial_answer: string;
}

const limit = 64_000;
// 依頼・最新の1通・下書き・書きかけの答えに、それぞれ先に取る分。余りは新しいやり取りに使う
const share = 16_000;
// 付けたものだけで上限を超えても、上の4つに残す分
const least = 1000;
const commandChars = 2000;
const cut = "[…]";
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

// 引用符や改行のエスケープも含め、文字の途中で切らずに収める
function clip(text: string, budget: number, tail = false) {
  if (text.length <= budget && bytes(text) - 2 <= budget) return text;
  const chars = Array.from(tail ? text.slice(-budget) : text.slice(0, budget));
  if (tail) chars.reverse();
  let left = budget - Buffer.byteLength(cut);
  let n = 0;
  for (const char of chars) {
    left -= bytes(char) - 2;
    if (left < 0) break;
    n++;
  }
  const part = chars.slice(0, n);
  return tail ? cut + part.reverse().join("") : part.join("") + cut;
}
// 長い欄は種類で違う（本文、見出し、引用、コメント、コマンド）。全部の欄を同じ長さで切り、収まるまで短くする
function fit<T extends object>(value: T, room: number): T {
  let short = value;
  for (let most = room; bytes(short) > room && most >= 40; most = Math.floor(most * 0.8))
    short = JSON.parse(
      JSON.stringify(value, (_, v: unknown) =>
        typeof v === "string" ? clip(v, most) : Array.isArray(v) ? v.slice(0, Math.ceil(most / 100)) : v
      )
    ) as T;
  return short;
}

// コマンドの出力は終わりだけ。1文字は最長2コード単位なので、巨大な出力も末尾だけを調べる
function commandTail(text: string) {
  if (text.length <= commandChars) return text;
  const chars = Array.from(text.slice(-2 * commandChars - 1));
  return chars.length <= commandChars ? text : cut + chars.slice(-commandChars).join("");
}
function lightMessage(m: Message): Message {
  if (!m.command) return m;
  const output = commandTail(m.command.output),
    summary = commandTail(m.command.summary);
  if (output === m.command.output && summary === m.command.summary) return m;
  return { ...m, command: { ...m.command, output, summary } };
}
// 差分は、ファイル名と行数だけ
function lightArtifact(a: Context["artifacts"][number]): object {
  const { content } = a;
  if (content.kind !== "code_change" || content.files.every((f) => !f.hunks.length)) return a;
  const files = content.files.map(({ path, added, removed }) => ({ path, added, removed }));
  return { ...a, content: { ...content, files } };
}

// 問いに付けたものとピンは、上限を超えても全部残す
export function askRecord(input: Context, attached: ReadonlySet<string>) {
  const messages = input.messages ?? [];
  const turns = (input.history ?? []).map(({ question, answer, attachments }) => ({
    question,
    answer,
    attachments
  }));
  const artifacts = input.artifacts.filter((a) => attached.has(a.id));
  const record = {
    ...input,
    title: clip(input.title, least),
    status: fit(input.status, 4 * least),
    messages: input.messages && [],
    artifacts,
    draft: undefined,
    history: input.history && [],
    partial_answer: ""
  };
  let left = limit - bytes(record);
  record.partial_answer = clip(input.partial_answer, Math.max(Math.min(left, share), least), true);
  left -= bytes(record.partial_answer);

  // 元の1件 → 送る形。同じものをもう一度入れるのは、広げるとき
  const kept = new Map<object, object>(artifacts.map((a) => [a, a]));
  function put(key: object, value: object, must: boolean, room = Infinity) {
    const old = kept.get(key);
    const had = old ? bytes(old) + 1 : 0;
    const most = Math.min(left + had, room) - 1;
    const next = bytes(value) <= most ? value : must ? fit(value, Math.max(most, least)) : null;
    if (!next || bytes(next) + 1 <= had) return;
    kept.set(key, next);
    left += had - bytes(next) - 1;
  }

  const first = messages.find((m) => m.author_kind === "user" && m.kind === "message");
  const last = messages.at(-1);
  for (const m of [first, last]) if (m) put(m, lightMessage(m), true, share);
  if (input.draft) put(input.draft, input.draft, true, share);
  for (const a of input.artifacts)
    if (!attached.has(a.id)) put(a, { id: a.id, kind: a.content.kind, name: a.name, trust: a.trust }, false);

  // 案件と相談を時刻で突き合わせ、新しい順に入れる。入りきらない1件は切って入れ、そこで終わる
  let i = messages.length - 1,
    j = turns.length - 1;
  while (i >= 0 || j >= 0) {
    const m = messages[i],
      turn = turns[j];
    if (turn && (!m || input.history![j]!.at > m.at)) {
      put(turn, turn, left > 2 * least);
      if (kept.get(turn) !== turn) break;
      j--;
    } else if (m) {
      const value = lightMessage(m),
        edge = m === first || m === last;
      put(m, value, edge || left > 2 * least);
      if (!edge && kept.get(m) !== value) break;
      // その1通で渡された成果物も、古いやり取りより先に
      for (const a of input.artifacts) if (a.message_id === m.id) put(a, lightArtifact(a), false);
      i--;
    }
  }
  if (first) put(first, lightMessage(first), true);
  for (const a of input.artifacts) put(a, lightArtifact(a), false);

  const send = <T extends object>(list: readonly T[]) => list.flatMap((x) => kept.get(x) ?? []);
  const all = [...messages, ...turns, ...input.artifacts, ...(input.draft ? [input.draft] : [])];
  return {
    text: JSON.stringify({
      ...record,
      messages: input.messages && send(messages),
      artifacts: send(input.artifacts),
      draft: input.draft && kept.get(input.draft),
      history: input.history && send(turns)
    }),
    trimmed:
      record.title !== input.title ||
      record.status !== input.status ||
      record.partial_answer !== input.partial_answer ||
      all.some((x) => kept.get(x) !== x)
  };
}
