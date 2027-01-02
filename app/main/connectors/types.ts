// つながる先とのつなぎの約束（段階4の実装計画 3章）
// - 部品（gmail・slack・github・calendar・linear・x・notion）は、データベースも案件も知らない。取り込み・仕分け・送信の側は、サービスごとの違いを知らない
// - 鍵は、呼ばれるたびに渡される。部品は、ログ・エラー・返す値に、鍵も本文も入れない
// - 失敗は Failure（ops/context）で投げる：auth_expired（鍵が効かない）、not_connected（網につながらない）、
//   rate_limited（RateLimited で、いつまで待つかも）、timeout、send_failed（受け取りを断られたのが確かなときだけ）、not_found、
//   duplicate（予定の案が古くなっていて、何もしなかったのが確かなとき）
import type { Feed, NextKind, Service } from "@shared/codes";
import type { ArtifactContent } from "@shared/model/artifact";
import { z } from "zod";
import { EventChange, type EventInfo } from "@shared/model/item";
import type { OpParsed } from "@shared/ops";
import { Failure } from "../ops/context";

export type LiveService = Service;
export const LIVE_SERVICES = [
  "gmail",
  "slack",
  "github",
  "google_calendar",
  "linear",
  "x",
  "notion"
] as const satisfies readonly LiveService[];
export const isLiveService = (service: string): service is LiveService =>
  (LIVE_SERVICES as readonly string[]).includes(service);

// secrets/ に置くもの。GitHub で手元の gh を使うときは空（使うたびに gh から受け取る）
export type Credential = Record<string, string>;
export interface Scope {
  // サービスの中の ID（ラベル、チャンネル、リポジトリ、チーム）。Slack の DM は "dm"
  id: string;
  name: string;
  // つないだ直後に選んでおくか
  selected: boolean;
}
export interface Connected {
  account: string;
  credential: Credential;
  scopes: Scope[];
}
export interface Person {
  name: string;
  // メールアドレス、Slack のユーザーID、GitHub のログイン名
  address: string;
}
export interface IncomingFile {
  name: string;
  mime: string;
  data: Buffer;
}
export interface IncomingMessage {
  id: string;
  from: Person;
  // 本人が書いたもの
  mine: boolean;
  // 文字だけにしたもの。前の人の文の引用は外す
  body: string;
  // 何についての文か（コメントが付いた本文、返信された自分の投稿）。これがないと判断できないときに入れる
  quote?: string | null;
  at: number;
  files: IncomingFile[];
}
// 返すときに要るもの。取り込んだときに残し、送るときにそのまま渡す（メールの References など）
export interface ReplyTo {
  to: Person[];
  cc: Person[];
  // task のものは、start（頼んだときに進める状態の ID）と、done・done_name（終わったときの状態）も持つことがある
  meta: Record<string, string>;
}
export interface Move {
  id: string;
  name: string;
}
// よそで片づいた理由（失敗した CI）。あとの実行が通った、PR が取り込まれた、PR が取り込まずに閉じられた
export type Settled = "passed" | "merged" | "dropped";
// 1つの会話（メールのスレッド、Slack のスレッドか DM、PR や Issue）
export interface Incoming {
  id: string;
  scope: string | null;
  title: string;
  // 元のアプリで開く住所。https だけ
  url: string | null;
  // assigned は、本人の担当になった知らせ
  kind: "message" | "mention" | "review" | "ci" | "notice" | "invite" | "assigned";
  // 人が書いていないもの（お知らせ、メルマガ、no-reply）
  automatic: boolean;
  // 古い順。本人のものも入る
  messages: IncomingMessage[];
  // 返せないもの（失敗した CI など）は null
  reply: ReplyTo | null;
  // 「入れるもの」の設定の外のもの（every で頼んだときだけ）。自動の作業のきっかけにだけ使う
  aside?: boolean;
  // 失敗した CI のとき。line は一覧に出す原因、main はリポジトリのはじめの枝、broke はその枝が、通っていたのに落ちた
  line?: string | null;
  main?: boolean;
  broke?: boolean;
  // PR の差分
  change: Extract<ArtifactContent, { kind: "code_change" }> | null;
  // 招待のとき。free は、別の時間をお願いするときに出してよい、空いている時間
  event?: EventInfo & { free: { start: number; end: number }[] };
  // 本人が担当の Issue で、次に進められる状態。名前は、相手のチームが付けたもの
  move?: Move | null;
  // エージェントに頼める仕事（開いている Issue で、本人のもの）
  task?: boolean;
  // 招待や、その返事を運ぶメール。カレンダーをつないでいれば、そちらに任せる
  calendar?: boolean;
}
export interface FetchRequest {
  feed: Feed;
  // 選んでいる範囲。null なら全部
  scopes: string[] | null;
  // 前に返したもの。はじめは null で、そのときは since より新しいものだけ
  cursor: string | null;
  since: number;
  // 設定の外のものも、aside を付けて返す
  every?: boolean;
  // まだ片づいていない会話。よそで片づいたか（本人が返した、アーカイブした）を調べる
  open: string[];
  // open のうち、取り込んだときの版が分かるもの（GitHub の PR の先頭のコミット）
  heads?: Record<string, string>;
}
export interface Fetched {
  // 1回に50件まで。残りがあれば more にして、cursor は渡したところまで進める
  items: Incoming[];
  cursor: string;
  more: boolean;
  // open のうち、よそで片づいたもの
  closed: string[];
  why?: Record<string, Settled>;
  // open のうち、なくなったもの（返事をする前に中止された招待）
  gone?: string[];
  // 会話は変わらず、予定の様子だけが変わったもの（その日のほかの予定が動いた）
  events?: { id: string; event: EventInfo }[];
  // 新しい1通はないが、中身が新しくなったもの（PR にコミットが足された）
  updated?: Incoming[];
  // 次に聞いてよいまでの時間（相手が決めているとき）。「今すぐ確認」でも、これより早くは聞かない
  wait: number | null;
  // こちらで決めた、次に見に行くまでの間隔。なければ2分。「今すぐ確認」では待たない
  pace?: number;
}
// 予定を作る・変える・消す頼み。中身は操作 propose_event のまま
export type EventRequest = OpParsed<"propose_event">["change"];
// 選択肢1つぶん。target は、実行するときに要るもの（画面にもエージェントにも出さない）
export const EventPlan = EventChange.extend({ target: z.record(z.string(), z.string()) });
export type EventPlan = z.infer<typeof EventPlan>;
export type Rsvp = "accepted" | "declined" | "tentative";
export interface Outgoing {
  // 同じ鍵のものは1回だけ届く。lookup で見分けられる形で、送るものに付ける
  key: string;
  kind: Extract<NextKind, "send_reply" | "post" | "comment" | "merge">;
  action: "approve" | null;
  // 招待への返事。body は、主催者に添えるひとこと（空もある）
  rsvp: Rsvp | null;
  // 予定を作る・変える・消す。本人が選んだもの
  change?: EventPlan | null;
  // Issue の状態を、この ID のものに進める。body は空
  move?: string | null;
  // 返す会話。新しく送るときは null
  thread: string | null;
  to: Person[];
  cc: Person[];
  subject: string | null;
  body: string;
  meta: Record<string, string>;
  files: IncomingFile[];
  // 送りはじめてよくなった時刻と、この会話でもう送れたと分かっているものの ID。目印を付けられない相手で、届いたかを見分ける
  since?: number;
  sent?: string[];
  // 本文とは別に届く添付が、どこまで進んだか。claim は、ほかの担当が先に始めていたら false
  shared?: {
    state: "sharing" | "shared" | null;
    claim(): boolean;
    done(ok: boolean): void;
  };
}
export interface Hit {
  id: string;
  title: string;
  from: string;
  excerpt: string;
  at: number;
  url: string | null;
}
export interface Account {
  account: string;
  credential: Credential;
  // 使うたびに新しくなる鍵を、しまい直す。previous がしまってあるものと同じときだけ入れ替わる
  save?(next: Credential, previous: Credential): void;
}
export interface Connector {
  githubApi?(this: void, account: Account, signal?: AbortSignal): Promise<import("./github/api").Api>;
  // 欄に入れたものを確かめる。GitHub は fields が空なら手元の gh を使う
  connect(fields: Record<string, string>): Promise<Connected>;
  scopes(account: Account): Promise<Scope[]>;
  fetch(account: Account, request: FetchRequest): Promise<Fetched>;
  search(account: Account, query: string, limit: number): Promise<Hit[]>;
  read(account: Account, id: string): Promise<Incoming>;
  // 予定の案を、選択肢ごとに作る（カレンダーだけ）。書き込みはしない。scopes は選んでいる範囲で、null なら全部。
  // 断るときの Failure の hint は、直し方としてエージェントに渡る
  plan?(account: Account, request: EventRequest, scopes: string[] | null): Promise<EventPlan[]>;
  // 前に送れていれば、そのID。届いていないことが確かなときだけ null
  lookup(account: Account, out: Outgoing): Promise<string | null>;
  send(account: Account, out: Outgoing): Promise<string>;
  // エージェントに頼んだ Issue を、始まった状態に進める。もう誰かが進めていたら、何もしない
  start?(account: Account, id: string, state: string): Promise<void>;
  // 決めたものを片づける・戻す。Gmail は受信トレイから出す、Linear は知らせを既読にする（戻すときは何もしない）
  archive?(account: Account, id: string, archived: boolean): Promise<void>;
  // ブラウザでの許可を待っているなら、やめる
  cancel?(): void;
  // つなぎっぱなしのものを閉じる
  close?(account?: Account): Promise<void>;
}
export type Connectors = Record<LiveService, Connector>;

// 手元の gh でのログイン（connectors/github/login）
export interface GithubLogin {
  // 待っているあいだにもう一度呼ばれたら、同じコードを返す
  start(): Promise<{
    state: "signed_in" | "waiting" | "unavailable";
    code: string | null;
    url: string | null;
  }>;
  // 本人が GitHub で許すまで待つ
  finished(): Promise<void>;
  stop(): void;
}
export interface Outside {
  connectors: Connectors;
  login: GithubLogin;
}

export class RateLimited extends Failure {
  constructor(
    // UTC のミリ秒。相手が言わなければ null
    readonly until: number | null
  ) {
    super("rate_limited", "Wait until the account can refresh.");
  }
}

// 仕分け（engines/sorter）。取り込んだ会話を、エンジンに読ませて分ける
export interface SortRequest {
  automations?: { id: string; condition: string }[];
  connector_id?: string;
  // 呼ぶ側が決めた目印。答えを結び付けるため
  key: string;
  service: LiveService;
  incoming: Incoming;
}
export interface Sorted {
  engine?: import("@shared/codes").Engine;
  model?: string;
  // none は、本人が見なくてよいもの
  need: "reply" | "decision" | "review" | "fyi" | "none";
  // 一覧に出す一言
  line: string | null;
  priority: "urgent" | "high" | "medium" | "low";
  project_id: string | null;
  draft: string | null;
  // 任せた相手への返事として、聞かずに送ってよい中身か（送るかどうかは policy が決める）
  routine: boolean;
  // 当たった決まり
  rule_ids: string[];
  // 条件に当てはまった自動の作業
  automation_ids?: string[];
}
export interface Sorter {
  // 答えが出なかったものは入れない。呼ぶ側は、仕分けなしで並べる
  sort(requests: SortRequest[]): Promise<Map<string, Sorted>>;
  close(): Promise<void>;
}
