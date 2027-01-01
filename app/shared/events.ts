import type { Priority } from "./codes";
import type { AskTurn, Doing, ItemSummary, Message } from "./model/item";
import type { Settings } from "./model/settings";
import type { Overview, WaitingSend } from "./model/world";

// 一覧ごと入れ替えて届くもの。どれも数が少ないので、1つずつの差分は送らない
export type WorldLists = Pick<
  Overview,
  | "recent"
  | "projects"
  | "connectors"
  | "notices"
  | "policies"
  | "engines"
  | "mcp_servers"
  | "found_mcp_servers"
  | "client_apps"
  | "rules"
  | "automations"
>;

// 裏から画面へのできごと（内部設計書 3-2）。データベースへの書き込みが終わったあとに流す
export type OctreeEvent =
  | { type: "notification.blocked"; blocked: boolean }
  // アプリの新しい版を落とし終えた。開き直せば入れ替わる。なくなったら null
  | { type: "update.ready"; version: string | null }
  // 朝のまとめなら判断待ちの一覧を開く
  | { type: "notification.open"; item_id: string | null }
  // 案件が増えた・変わった。取り消して戻したときは知らせない
  | { type: "item.changed"; item: ItemSummary; restored?: boolean }
  // 残す期間を過ぎて、片付けた
  | { type: "items.removed"; ids: string[] }
  // 中身（提案、下書き、成果物など）が変わった。開いていたら get_item で取り直す
  | { type: "item.detail_changed"; item_id: string }
  // スレッドに1通増えた、または書きかけの1通が伸びた（同じ id なら入れ替える）
  | { type: "thread.message"; item_id: string; message: Message }
  // 動いている作業の「いま何をしているか」が変わった
  | { type: "run.doing"; item_id: string; doing: Doing | null }
  // 相談の答えが伸びた、終わった、止まった。answer はいつも全文
  | { type: "ask.changed"; item_id: string; turn: AskTurn }
  // 30秒待って送るものができた・終わった
  | { type: "send.waiting"; send: WaitingSend }
  | { type: "send.ended"; outbound_id: string; item_id: string; result: "sent" | "returned" | "failed" }
  | { type: "settings.changed"; settings: Settings }
  | { type: "world.changed"; lists: Partial<WorldLists> }
  // 優先度の直しから、中身の決まりを1つ覚えた。topic はどんな作業か（短い名詞。表示の言葉）。取り消しは delete_rule
  | { type: "rule.learned"; rule_id: string; topic: string; priority: Priority }
  // 窓がフルスクリーンになった・戻った（窓のボタンの場所を空けるか）。画面を読み終えたときにも、いまの形を知らせる
  | { type: "window.changed"; fullscreen: boolean }
  // すべて消した。はじめから開き直す
  | { type: "data.deleted" };
