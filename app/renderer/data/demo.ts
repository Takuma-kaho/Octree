// デモデータ（docs/02_design/01_external/13_demo_data.md の 2章・3章）
// min は「試作品を開いた時刻から何分前か」
import type { Mode } from "@shared/codes";

// つながる先（外部サービス）と、案件の印（つながる先かエンジン）
export type AppKey = "gmail" | "slack" | "github" | "x" | "gcal" | "notion" | "linear" | "discord";
export type SourceKey = "cc" | "codex" | AppKey;

export interface Project {
  name: string;
  color: string;
  icon?: string | null;
  folders?: string[];
  archived?: boolean;
}

// Inbox に持ってくるもの
export type FeedKey = "reply" | "mentions" | "mine" | "invites" | "assigned" | "all" | "off";
export interface Connection {
  id: string;
  source: AppKey;
  account: string;
  state: "connected" | "expired";
  on: boolean;
  feed: FeedKey;
  scope?: string[] | undefined;
  agents: boolean;
  checked: string;
}
export interface Notice {
  id: string;
  source: AppKey;
  text: string;
  action: string;
}

// wait：任せた相手への返信を、送るまで待っているあいだ（一覧に出さない）
export type ItemState = "decide" | "progress" | "done" | "hidden" | "wait";
export type PriKey = "urgent" | "high" | "mid" | "low";
export interface Item {
  id: string;
  state: ItemState;
  src: SourceKey;
  proj: string;
  title: string;
  min: number;
  // 送ってきた人。エンジンの案件にはない
  who?: string;
  // AI の一言。決めたあとは結果の一行
  ai?: string | undefined;
  pri?: PriKey;
  unread?: boolean | undefined;
  worth?: boolean;
  work?: "Working" | "Queued" | "Stopped" | undefined;
  mode?: Mode;
  // New thread で始めたもの
  thread?: boolean;
  // 決めた中身：結果の一行、押した選択肢、送った文
  result?: string | undefined;
  chose?: string | undefined;
  reply?: string | undefined;
  draft?: string;
}
// 判断待ちにはいつも優先度がある。ほかの案件で決まっていなければ Medium として見せる
export const priOf = (x: Item): PriKey => x.pri ?? "mid";

export const SOURCES: Record<SourceKey, { name: string }> = {
  cc: { name: "Claude Code" },
  codex: { name: "Codex" },
  gmail: { name: "Gmail" },
  slack: { name: "Slack" },
  github: { name: "GitHub" },
  x: { name: "X" },
  gcal: { name: "Google Calendar" },
  notion: { name: "Notion" },
  linear: { name: "Linear" },
  discord: { name: "Discord" }
};

export const PROJECTS: Record<string, Project> = {
  memo: { name: "メモアプリ", color: "#4F7BE0", folders: ["~/Developer/memo-app", "~/Developer/memo-api"] },
  cafe: { name: "喫茶ミナト", color: "#B7793B", folders: ["~/Developer/kissa-minato"] },
  post: { name: "発信", color: "#8A7FD1" },
  old: { name: "古いブログ", color: "#7A8691", folders: ["~/Developer/old-blog"], archived: true } // アーカイブ済み（設定の Projects から戻せる）
};

// つながる先（設定の Connections › Apps）。state: connected | expired
// feed は Inbox に持ってくるもの、scope はその中の範囲（ラベル・チャンネル・リポジトリ）、agents はエージェントが使えるか
export const CONNECTIONS: Connection[] = [
  {
    id: "con_01",
    source: "gmail",
    account: "minato.cafe@gmail.com",
    state: "connected",
    on: true,
    feed: "reply",
    scope: ["Inbox", "予約", "請求書"],
    agents: true,
    checked: "2m ago"
  },
  {
    id: "con_02",
    source: "slack",
    account: "memo-app.slack.com",
    state: "connected",
    on: true,
    feed: "mentions",
    scope: ["DMs", "#general", "#release"],
    agents: true,
    checked: "just now"
  },
  {
    id: "con_03",
    source: "x",
    account: "@memo_app_jp",
    state: "connected",
    on: true,
    feed: "mentions",
    agents: false,
    checked: "5m ago"
  },
  {
    id: "con_04",
    source: "github",
    account: "memo-app",
    state: "expired",
    on: true,
    feed: "mine",
    scope: ["memo-app", "memo-web"],
    agents: true,
    checked: "2 days ago"
  }
];

// つながる先のうち、直すことがあるもの（知らせの帯に出す）。id はつながる先と同じ
export const NOTICES: Notice[] = [
  {
    id: "con_04",
    source: "github",
    text: "New issues and reviews won’t come in until you reconnect.",
    action: "Reconnect"
  }
];

// 優先度：urgent > high > mid > low
export const ITEMS: Item[] = [
  // 判断待ち
  {
    id: "D01",
    state: "decide",
    src: "cc",
    proj: "memo",
    title: "同期のずれを直した",
    ai: "マージする？",
    pri: "high",
    min: 3,
    unread: true
  },
  {
    id: "D02",
    state: "decide",
    src: "codex",
    proj: "memo",
    title: "設定画面のデザイン",
    ai: "どっちの案にする？",
    pri: "mid",
    min: 12,
    unread: true
  },
  {
    id: "D03",
    state: "decide",
    src: "cc",
    proj: "memo",
    title: "画像を軽くする部品を入れたい",
    ai: "npm install を実行していい？",
    pri: "urgent",
    min: 1,
    unread: true
  },
  {
    id: "D04",
    state: "decide",
    src: "gmail",
    who: "佐藤 美咲",
    proj: "cafe",
    title: "トップの写真を差し替えたい",
    ai: "返信の下書きあり",
    pri: "high",
    min: 25,
    unread: true
  },
  {
    id: "D05",
    state: "decide",
    src: "slack",
    who: "田中 健",
    proj: "memo",
    title: "金曜のリリース、予定どおりいけそう？",
    ai: "返信の下書きあり",
    pri: "high",
    min: 40
  },
  {
    id: "D06",
    state: "decide",
    src: "codex",
    proj: "cafe",
    title: "メニューページの作り直し",
    ai: "この計画で進める？",
    pri: "mid",
    min: 60
  },
  {
    id: "D07",
    state: "decide",
    src: "cc",
    proj: "post",
    title: "今週の更新のお知らせ",
    ai: "Xに投稿する？",
    pri: "mid",
    min: 62
  },
  {
    id: "D08",
    state: "decide",
    src: "github",
    who: "kenji-o",
    proj: "memo",
    title: "メモが1万件を超えると検索が遅い",
    ai: "原因を調べて、コメントする？",
    pri: "low",
    min: 180
  },
  {
    id: "D09",
    state: "decide",
    src: "cc",
    proj: "memo",
    title: "作業が止まりました",
    ai: "テストが時間内に終わらない",
    pri: "urgent",
    min: 5,
    unread: true
  },
  {
    id: "D10",
    state: "decide",
    src: "cc",
    proj: "cafe",
    title: "先月分の請求書がまだ",
    ai: "作って下書きにする？",
    pri: "mid",
    min: 120
  },
  {
    id: "D11",
    state: "decide",
    src: "cc",
    proj: "cafe",
    title: "予約フォームの試作品",
    ai: "この形で進める？",
    pri: "mid",
    min: 30,
    unread: true
  },
  {
    id: "D12",
    state: "decide",
    src: "codex",
    proj: "memo",
    title: "共有機能の作り方",
    ai: "どの方向で進める？",
    pri: "mid",
    min: 45,
    unread: true
  },
  // 見ておくといいもの（判断待ちの中で、優先度を下げて並べる）
  {
    id: "W01",
    state: "decide",
    src: "codex",
    proj: "memo",
    title: "壊れていたテストを3件直しました",
    ai: "報告だけ",
    pri: "low",
    min: 35,
    worth: true
  },
  {
    id: "W02",
    state: "decide",
    src: "x",
    who: "hiro_dev",
    proj: "memo",
    title: "毎日使ってます。共有機能ほしい！",
    ai: "要望として残せます",
    pri: "low",
    min: 60,
    worth: true
  },
  {
    id: "W03",
    state: "decide",
    src: "cc",
    proj: "post",
    title: "先週の投稿、反応がいつもの2倍でした",
    ai: "報告だけ",
    pri: "low",
    min: 240,
    worth: true
  },
  // 進行中
  {
    id: "P01",
    state: "progress",
    src: "cc",
    proj: "memo",
    title: "ダークモードの色を直す",
    work: "Working",
    min: 15
  },
  {
    id: "P02",
    state: "progress",
    src: "codex",
    proj: "memo",
    title: "iPadの画面に合わせる",
    work: "Working",
    min: 50
  },
  {
    id: "P03",
    state: "progress",
    src: "cc",
    proj: "cafe",
    title: "メニューの写真を軽くする",
    work: "Queued",
    min: 2
  },
  {
    id: "P04",
    state: "progress",
    src: "codex",
    proj: "post",
    title: "ニュースレターの下書きを書く",
    work: "Working",
    min: 20
  },
  // 完了
  {
    id: "C01",
    state: "done",
    src: "gmail",
    who: "佐藤 美咲",
    proj: "cafe",
    title: "見積もり、確認しました",
    ai: "Replied",
    min: 1440
  },
  {
    id: "C02",
    state: "done",
    src: "cc",
    proj: "memo",
    title: "アプリのアイコンを作り直した",
    ai: "Merged",
    min: 1440
  },
  {
    id: "C03",
    state: "done",
    src: "codex",
    proj: "post",
    title: "Xの固定ポストを新しくした",
    ai: "Posted",
    min: 2880
  },
  {
    id: "C04",
    state: "done",
    src: "slack",
    who: "田中 健",
    proj: "memo",
    title: "先週の資料ありがとう",
    ai: "Marked done",
    min: 2880
  },
  {
    id: "C05",
    state: "done",
    src: "codex",
    proj: "memo",
    title: "部品の版を上げた",
    ai: "Ran in background",
    min: 180
  }
];

// 最近開いた案件（サイドバーの Recent）
export const RECENT = ["D01", "D04", "D02", "D05", "D07"];
