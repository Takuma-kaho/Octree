import { z } from "zod";
import * as C from "../codes";
import { Artifact } from "./artifact";

const Time = z.number().int(); // UTC のミリ秒

export const ModelChoice = z.object({
  engine: C.Engine,
  model: z.string(),
  effort: C.Effort,
  speed: C.Speed,
  permission: C.Permission
});
export type ModelChoice = z.infer<typeof ModelChoice>;

// 一覧の1行
export const ItemSummary = z.object({
  id: z.string(),
  state: C.ItemState,
  origin: C.ItemOrigin,
  source: C.Source,
  // ほかのアプリの頼みごと。一覧と案件には、source ではなくこの印と名前を出す
  app: z.object({ kind: C.AppKind, name: z.string() }).nullable().default(null),
  connector_id: z.string().nullable(),
  sender: z.string().nullable(),
  title: z.string(),
  // AI の一言。決めたあとは結果の一行。人や AI が書いた文か、訳の表にある英語
  ai_line: z.string().nullable(),
  reason: C.Reason,
  prep: C.Prep,
  priority: C.Priority,
  priority_source: C.PrioritySource,
  project_id: z.string().nullable(),
  mode: C.Mode.nullable(),
  work_state: C.WorkState.nullable(),
  resume_at: Time.nullable().default(null),
  outcome: C.Outcome.nullable(),
  unread: z.boolean(),
  // 似た案件のまとめ。option_id は、まとめて決めるときに選ぶもの（報告だけなら null で、完了にする）
  batch: z.object({ kind: C.BatchKind, option_id: z.string().nullable() }).nullable().default(null),
  // このスレッドの PR。チェックを待っているあいだ（checking）は、進行中の順番待ち（work_state は queued）にいる
  pull: z
    .object({
      number: z.number().int(),
      url: z.string(),
      state: C.PullState,
      // 終わって通ったチェックの数と、全部の数。まだ分からないときは 0
      passed: z.number().int(),
      total: z.number().int(),
      // 全部通ったら、聞かずにマージする
      auto_merge: z.boolean()
    })
    .nullable()
    .default(null),
  arrived_at: Time,
  state_changed_at: Time
});
export type ItemSummary = z.infer<typeof ItemSummary>;

// 送ったあとに見せる形（中身は持たない）
export const AttachmentView = z.object({
  // chat は相談のチャット1つ。name は最初の質問、src はチャットのID
  kind: z.enum(["pin", "artifact", "image", "file", "chat"]),
  name: z.string(),
  src: z.string().nullable()
});
export type AttachmentView = z.infer<typeof AttachmentView>;

// 差分の1行へのコメント。消した行は old（前のファイルの行の番号）、ほかは new で指す
export const DiffComment = z.object({
  artifact_id: z.string(),
  path: z.string(),
  side: C.DiffSide,
  line: z.number().int().min(1),
  body: z.string().trim().min(1)
});
export type DiffComment = z.infer<typeof DiffComment>;

// いま何をしているか。text は、対象（ファイルの名前、コマンド、探している言葉）。note なら、エンジンが書いた一文。compacting なら null
export const Doing = z.object({
  kind: C.DoingKind,
  text: z.string().nullable(),
  browser_id: z.string().optional()
});
export type Doing = z.infer<typeof Doing>;

// 手分けで動いた助手（サブエージェント）1つ。エンジンが知らせてきたものだけ
export const AgentWork = z.object({
  id: z.string(),
  // エンジンが付けた名前（「Count lines」など）
  name: z.string(),
  state: C.AgentState,
  // いましていること。分からないとき、終わったあとは null
  doing: Doing.nullable(),
  // 終わりに返した文
  result: z.string().nullable(),
  started_at: Time,
  ended_at: Time.nullable()
});
export type AgentWork = z.infer<typeof AgentWork>;

// 1通。連絡、エンジンの報告、作業の記録、実行したコマンド、結果の一行
export const Message = z.object({
  id: z.string(),
  seq: z.number().int(),
  kind: C.MessageKind,
  author_kind: C.AuthorKind,
  author_name: z.string().nullable(),
  author_address: z.string().nullable(),
  author_color: z.string().nullable(),
  // エンジンが書いたときのエンジンとモデル
  engine: C.Engine.nullable(),
  model: z.string().nullable(),
  // 名前の横の小さな文字（"wants to run a command" など）
  label: z.string().nullable(),
  // 大きく出す一文（問い）
  headline: z.string().nullable(),
  // 本文。段落は空行で分ける。プロジェクトを移した記録（work は moved）では、移した先のフォルダ。名前は label
  body: z.string().nullable(),
  // 何についての文か（コメントが付いた本文、返信された自分の投稿）
  quote: z.string().nullable(),
  to: z.string().nullable(),
  failed: z.boolean(),
  command: z
    .object({ line: z.string(), summary: z.string(), output: z.string(), exit_code: z.number().nullable() })
    .nullable(),
  work: z
    .object({
      kind: C.WorkKind,
      count: z.number().int().nullable(),
      steps: z.array(z.string()).optional(),
      // kind が agents のとき。頼んだ順
      agents: z.array(AgentWork).optional()
    })
    .nullable(),
  // ブラウザの最後の画面、または作っている画像（work は made_image）。src が null のあいだは、まだ描いている。できたら同じ id の1通が入れ替わる
  image: z.object({ name: z.string(), src: z.string().nullable() }).nullable(),
  // 頼んだとき、返信したときに付けたもの
  attachments: z.array(AttachmentView),
  // 返信と一緒に送った、差分へのコメント
  comments: z.array(DiffComment),
  trust: C.Trust,
  at: Time
});
export type Message = z.infer<typeof Message>;

// カードに出す予定。招待なら、いちばん新しい様子だけを持つ
export const EventInfo = z.object({
  start: Time,
  // 終日のときは、最後の日の翌日の0時
  end: Time,
  all_day: z.boolean(),
  // 場所か、オンライン会議の名前
  place: z.string().nullable(),
  // 本人と主催者のほかに招かれた人
  guests: z.number().int(),
  repeats: z.boolean(),
  // 時間が変わったとき、前の時間
  before: z.object({ start: Time, end: Time }).nullable(),
  cancelled: z.boolean(),
  // その日の、ほかの予定（早い順）
  day: z.array(z.object({ title: z.string(), start: Time, end: Time, overlaps: z.boolean() }))
});
export type EventInfo = z.infer<typeof EventInfo>;

// エージェントが出した、予定を作る・変える・消す案。本人が選ぶまで、カレンダーには何もしない
export const EventChange = z.object({
  // delete は1回だけのものか、くり返しのこの回だけ。delete_following は、この回と、これから先も全部
  action: z.enum(["create", "move", "delete", "delete_following"]),
  title: z.string(),
  // 招待に載せる説明。作るときだけで、ほかは空
  notes: z.string(),
  // 知らせが届く人。いなければ、だれにも知らせない
  guests: z.array(z.object({ name: z.string(), address: z.string() })),
  // 作る・変えるなら新しい時間（変えるなら before が前の時間）、消すなら消す回の時間
  info: EventInfo
});
export type EventChange = z.infer<typeof EventChange>;

// next_state が needs_decision の選択肢は、決めずに返信の欄を開く（「自分で書く」など）
export const Option = z.object({
  recovery: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("retry") }),
      z.object({ kind: z.literal("sign_in"), engine: C.Engine }),
      z.object({ kind: z.literal("switch"), engine: C.Engine }),
      z.object({ kind: z.literal("schedule"), at: Time }),
      z.object({ kind: z.literal("folder"), project: z.string(), path: z.string() })
    ])
    .nullish(),
  id: z.string(),
  label: z.string(),
  next_kind: C.NextKind,
  next_state: C.ItemState,
  result_text: z.string(),
  recommended: z.boolean(),
  // 予定の案のとき。「作らない」などには付かない。名前は、画面の言葉と日付の書き方で画面が作る
  event: EventChange.nullish()
});
export const Proposal = z.object({
  id: z.string(),
  question: z.string(),
  recommend_reason: z.string().nullable(),
  options: z.array(Option)
});
export type Option = z.infer<typeof Option>;
export type Proposal = z.infer<typeof Proposal>;

export const EngineRequest = z.object({
  id: z.string(),
  kind: C.RequestKind,
  state: C.RequestState,
  // 選択肢のIDと、エンジンに返す答え
  answers: z.array(z.object({ option_id: z.string(), answer: C.RequestAnswer }))
});

export const Draft = z.object({
  message_id: z.string(),
  to: z.string(),
  body: z.string(),
  send_label: z.string(),
  engine: C.Engine.nullable()
});

// 任せる範囲（P14）。人への返信の下書きにだけ付く
export const SendingChoice = z.object({
  connector_id: z.string(),
  target: z.string(),
  level: C.SendLevel,
  // 続けて直さずに送った回数。すすめるときだけ suggested が入る
  streak: z.number().int(),
  suggested: C.SendLevel.nullable()
});
export type SendingChoice = z.infer<typeof SendingChoice>;

export const Cc = z.object({ name: z.string(), address: z.string(), included: z.boolean() });
export type Cc = z.infer<typeof Cc>;

export const Decision = z.object({
  id: z.string(),
  kind: C.DecisionKind,
  decided_by: C.DecidedBy,
  chosen_label: z.string().nullable(),
  reply_text: z.string().nullable(),
  at: Time
});

export const Pin = z.object({
  id: z.string(),
  // どの相談のチャットで立てたか。null は、まだ何も聞いていない新しいチャット
  chat_id: z.string().nullable(),
  artifact_id: z.string(),
  n: z.number().int(),
  page: z.number().int(),
  path: z.string(),
  fx: z.number(),
  fy: z.number(),
  x: z.number(),
  y: z.number(),
  sent: z.boolean()
});
export type Pin = z.infer<typeof Pin>;

// 相談や頼みごとに付けるもの。画像とファイルの中身は base64 で渡し、裏で files/ に置く
export const Attachment = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pin"), pin_id: z.string() }),
  z.object({ kind: z.literal("artifact"), artifact_id: z.string() }),
  // 相談のチャットをまるごと。エージェントへの返信にだけ付けられる
  z.object({ kind: z.literal("chat"), chat_id: z.string() }),
  z.object({ kind: z.literal("image"), name: z.string(), mime: z.string(), data: z.string() }),
  z.object({ kind: z.literal("file"), name: z.string(), mime: z.string(), data: z.string() })
]);
export type Attachment = z.infer<typeof Attachment>;

export const AskTurn = z.object({
  id: z.string(),
  chat_id: z.string(),
  seq: z.number().int(),
  question: z.string(),
  attachments: z.array(AttachmentView),
  answer: z.string(),
  // demo_html はデモの答えだけ。本物のエンジンの答えは markdown で、画面が安全な形に直して出す
  format: z.enum(["markdown", "demo_html"]),
  failure: z.string().nullish(),
  // この問いのあいだに、エンジンが会話を要約したか
  compaction: z.enum(["running", "done", "failed"]).nullish(),
  state: C.AskState,
  engine: C.Engine,
  model: z.string(),
  at: Time
});
export type AskTurn = z.infer<typeof AskTurn>;

// 相談のチャット1つ。案件ごとにいくつでも残り、選ぶと戻れる
export const AskChat = z.object({
  id: z.string(),
  // 最初の質問。文がなければ、付けたものの名前
  title: z.string(),
  engine: C.Engine,
  // 最後に聞いた時刻
  at: Time
});
export type AskChat = z.infer<typeof AskChat>;

export const Run = z.object({
  id: z.string(),
  state: C.RunState,
  choice: ModelChoice,
  // 順番待ちの理由
  waiting_for: z.string().nullable(),
  // 分からないとき、動いていないときは null
  doing: Doing.nullable(),
  folder_path: z.string().nullable(),
  separate_copy: z.boolean()
});
export type Run = z.infer<typeof Run>;

export const ItemDetail = z.object({
  item: ItemSummary,
  messages: z.array(Message),
  // この番号より前は「前のやり取り」にたたむ
  current_from_seq: z.number().int(),
  artifacts: z.array(Artifact),
  // エンジンが立てた計画の、いちばん新しいもの
  todo: z.array(z.object({ text: z.string(), done: z.boolean() })).default([]),
  // 本人が選んだ選択肢。文は残らないので、やり取りをさかのぼるときに使う。own は、エージェントが書いた名前（訳さない）
  picks: z.array(z.object({ label: z.string(), own: z.boolean(), at: Time })).default([]),
  proposal: Proposal.nullable(),
  request: EngineRequest.nullable(),
  draft: Draft.nullable(),
  sending: SendingChoice.nullable(),
  // 返信が一緒に届く人。外した人は included が false
  cc: z.array(Cc).default([]),
  decision: Decision.nullable(),
  run: Run.nullable(),
  // 自動の作業で始まったとき、または始めるときにくり返しを付けたとき
  automation_id: z.string().nullable(),
  // 届いたものがきっかけで始まったとき、その案件
  trigger: z
    .object({
      item_id: z.string(),
      source: C.Source,
      sender: z.string().nullable(),
      title: z.string(),
      at: Time
    })
    .nullable()
    .default(null),
  // カレンダーの招待のとき
  event: EventInfo.nullable().default(null),
  // いちばん新しい提案が予定の案のとき。決めたあとは選んだもの、それまでは1つめ
  change: EventChange.nullable().default(null),
  pins: z.array(Pin),
  ask: z.object({
    // 相談役が読むものと、すぐ聞ける質問
    reads: z.string(),
    suggestions: z.array(z.string()),
    // いま開いているチャット。null なら、まだ何も聞いていない新しいチャット
    chat_id: z.string().nullable(),
    // 開いているチャットのやり取り
    turns: z.array(AskTurn),
    // この案件のチャット（開いているものも。新しい順）
    chats: z.array(AskChat)
  })
});
export type ItemDetail = z.infer<typeof ItemDetail>;
