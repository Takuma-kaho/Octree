// 裏から受け取ったものの写し。画面はここから読み、変えるときは call で操作を呼ぶ（内部設計書 3-2）
// - 自分では何も決めない。変わるのは、できごとと、操作の答えが届いたときだけ
// - 案件の中身（detail）は開いたものだけ持つ。閉じたら release で手放す
import type { AskTurn, ItemDetail, ItemSummary } from "@shared/model/item";
import type { Settings } from "@shared/model/settings";
import type { Automation, Connector, EngineInfo, Overview, Project } from "@shared/model/world";
import type { Engine } from "@shared/codes";
import type { OctreeEvent } from "@shared/events";
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { api } from "./api";

// 描き直しのきっかけ。何が変わったか
export type Change =
  | { type: "items" }
  | { type: "world" }
  | { type: "settings"; before: Settings }
  | { type: "detail"; id: string }
  | { type: "sends" }
  | { type: "send_failed"; id: string; to: string }
  | { type: "deleted" };

export interface Port {
  call<N extends OpName>(op: N, input: OpInput<N>, op_id?: string): Promise<OpOutput<N>>;
  listen(listener: (event: OctreeEvent) => void): () => void;
}
export interface Store {
  readonly notificationBlocked: boolean;
  // 開き直せば入れ替わる、アプリの新しい版
  readonly updateReady: string | null;
  readonly data: Overview;
  start(): Promise<void>;
  on(listener: (change: Change) => void): () => void;
  call<N extends OpName>(op: N, input: OpInput<N>): Promise<OpOutput<N>>;
  // 送る・作るもの。画面からは shell/send を通して呼ぶ（番号は、そこで決める）
  // again：前にも同じ番号で送った（答えが届いていない）もの
  send<N extends OpName>(op: N, input: OpInput<N>, op_id: string, again: boolean): Promise<OpOutput<N>>;
  detail(id: string): ItemDetail | undefined;
  load(id: string): Promise<ItemDetail>;
  // いちばん新しい中身だと確かめられたものだけを返す。確かめられなければ失敗する（送る前に使う）
  confirm(id: string): Promise<ItemDetail>;
  release(id: string): void;
  // 画面がいま見せている案件か。ほかの画面が手放しても、残しておく
  holds(shows: (id: string) => boolean): void;
  item(id: string | null | undefined): ItemSummary | undefined;
  // 一覧に出すもの。隠したものと、送るまで待っているもの（知らせで見せる）は入れない
  listed(): ItemSummary[];
  project(id: string | null | undefined): Project | undefined;
  connector(id: string | null | undefined): Connector | undefined;
  engine(engine: Engine | undefined): EngineInfo | undefined;
  automation(id: string | null | undefined): Automation | undefined;
}

// 同じ id なら入れ替え、なければ後ろに足す
function put<T extends { id: string }>(list: T[], value: T): T[] {
  return list.some((x) => x.id === value.id)
    ? list.map((x) => (x.id === value.id ? value : x))
    : [...list, value];
}

// 相談の1往復は、開いているチャットのものだけを入れる。前のチャットに届いた続きは、戻ったときに取り直す
function withTurn(d: ItemDetail, turn: AskTurn): ItemDetail {
  const { chat_id, turns, chats } = d.ask;
  if (chat_id === null ? chats.some((c) => c.id === turn.chat_id) : chat_id !== turn.chat_id) return d;
  return { ...d, ask: { ...d.ask, chat_id: turn.chat_id, turns: put(turns, turn) } };
}

// 操作の答えに入っている1つと、それが並ぶ一覧
const LISTS = [
  ["project", "projects"],
  ["connector", "connectors"],
  ["engine", "engines"],
  ["server", "mcp_servers"],
  ["app", "client_apps"],
  ["rule", "rules"],
  ["automation", "automations"]
] as const;

// 操作の答えのうち、写しに入れるもの
type Answer = Partial<
  {
    item: ItemSummary;
    turn: AskTurn;
    // get_storage では、設定ではなく大きさ（数）が入る
    settings: Settings | number;
    policies: Overview["policies"];
  } & { [L in (typeof LISTS)[number] as L[0]]: Overview[L[1]][number] | null }
>;

export function createStore(port: Port): Store {
  let notificationBlocked = false;
  let updateReady: string | null = null;
  let data: Overview | null = null;
  // 全部を受け取る前に届いたできごと
  const early: OctreeEvent[] = [];
  const listeners = new Set<(change: Change) => void>();
  const details = new Map<string, ItemDetail>();
  // いちばん新しい get_item の番号。古い答えは捨てる
  const asked = new Map<string, number>();
  // そのうち、写しに入れたもの
  const kept = new Map<string, number>();
  // 中身が変わったと知らされた回数
  const news = new Map<string, number>();
  // いま取りに行っているもの（いちばん新しいもの）
  const loading = new Map<string, Promise<ItemDetail>>();
  // 取りに行っているあいだに、1通や相談が届いた案件
  const touched = new Set<string>();
  // 取りに行っているあいだに、中身が変わった案件。答えが変わる前のものかもしれないので、使わずに取り直す
  const stale = new Set<string>();
  // できごとで最後に変わったのが、何番目のできごとか。操作の答えのほうが古いときに、上書きしないため
  let count = 0;
  const changedAt = new Map<string, number>();
  const touch = (key: string): void => void changedAt.set(key, ++count);
  const now = (): Overview => {
    if (!data) throw new Error("store is not ready");
    return data;
  };
  const emit = (change: Change): void => listeners.forEach((listener) => listener(change));

  function setItem(item: ItemSummary): void {
    now().items = put(now().items, item);
    const d = details.get(item.id);
    if (d) details.set(item.id, { ...d, item });
    emit({ type: "items" });
  }
  function setSettings(settings: Settings): void {
    const before = now().settings;
    now().settings = settings;
    emit({ type: "settings", before });
  }
  function edit(id: string, change: (d: ItemDetail) => ItemDetail): void {
    const d = details.get(id),
      next = d && change(d);
    // 開いていないチャットの続きなど、ここに出ているものが変わらないとき
    if (d && next === d) return;
    touched.add(id);
    if (!next) return;
    details.set(id, next);
    emit({ type: "detail", id });
  }

  function receive(event: OctreeEvent): void {
    if (!data) {
      early.push(event);
      return;
    }
    switch (event.type) {
      case "item.changed":
        touch(event.item.id);
        return setItem(event.item);
      case "items.removed":
        data.items = data.items.filter((item) => !event.ids.includes(item.id));
        return emit({ type: "items" });
      case "item.detail_changed":
        news.set(event.item_id, (news.get(event.item_id) ?? 0) + 1);
        // 開いているものだけ取り直す。ほかは、開くときに取りに行く
        if (details.has(event.item_id)) load(event.item_id).catch(() => {});
        else if (loading.has(event.item_id)) stale.add(event.item_id);
        return;
      case "run.doing":
        touch(`doing:${event.item_id}`);
        return edit(event.item_id, (d) => (d.run ? { ...d, run: { ...d.run, doing: event.doing } } : d));
      case "thread.message":
        touch(`message:${event.message.id}`);
        return edit(event.item_id, (d) => ({ ...d, messages: put(d.messages, event.message) }));
      case "ask.changed":
        touch(`turn:${event.turn.id}`);
        return edit(event.item_id, (d) => withTurn(d, event.turn));
      case "send.waiting":
        data.waiting_sends = [
          ...data.waiting_sends.filter((s) => s.outbound_id !== event.send.outbound_id),
          event.send
        ];
        return emit({ type: "sends" });
      case "send.ended": {
        data.waiting_sends = data.waiting_sends.filter((s) => s.outbound_id !== event.outbound_id);
        emit({ type: "sends" });
        const item = store.item(event.item_id);
        if (event.result === "failed" && item)
          emit({ type: "send_failed", id: item.id, to: item.sender ?? item.title });
        return;
      }
      case "notification.blocked":
        notificationBlocked = event.blocked;
        return emit({ type: "world" });
      case "update.ready":
        updateReady = event.version;
        return emit({ type: "world" });
      case "settings.changed":
        touch("settings");
        return setSettings(event.settings);
      case "world.changed":
        Object.keys(event.lists).forEach(touch);
        Object.assign(data, event.lists);
        return emit({ type: "world" });
      // 窓の形と通知の行き先は、画面が自分で受ける（main.ts）。データではないので、写しには入れない
      case "rule.learned":
      case "notification.open":
      case "window.changed":
        return;
      case "data.deleted":
        return emit({ type: "deleted" });
    }
  }

  const holders: ((id: string) => boolean)[] = [];
  function load(id: string): Promise<ItemDetail> {
    const mine = (asked.get(id) ?? 0) + 1;
    asked.set(id, mine);
    const work = fetchDetail(id, mine).finally(() => {
      if (loading.get(id) === work) loading.delete(id);
    });
    loading.set(id, work);
    return work;
  }
  async function fetchDetail(id: string, mine: number): Promise<ItemDetail> {
    let d: ItemDetail, start: number;
    do {
      touched.delete(id);
      stale.delete(id);
      start = count;
      d = await port.call("get_item", { item_id: id });
      // あとから頼んだほうが新しい。こちらの答えは使わず、そちらを待つ
      // （そちらが失敗していたら、写しにあるのは、この答えより前のもの）
      if (asked.get(id) !== mine)
        return loading.get(id) ?? ((kept.get(id) ?? 0) > mine ? details.get(id) : undefined) ?? d;
    } while (stale.has(id));
    // 一覧の1行は、できごとで届いたもののほうが新しいことがある
    if ((changedAt.get(id) ?? 0) > start) d = { ...d, item: store.item(id) ?? d.item };
    const old = details.get(id);
    // 相談も同じ。止めたあとに、答えている途中の古い答えで戻さない
    const isNew = (key: string): boolean => (changedAt.get(key) ?? 0) > start;
    const newer = old?.ask.turns.filter((t) => isNew(`turn:${t.id}`)) ?? [];
    d = newer.reduce(withTurn, d);
    // 描き終わった画像や「いま何をしているか」も、描きかけや前のものへ戻さない
    const messages = old?.messages.filter((m) => isNew(`message:${m.id}`)) ?? [];
    if (messages.length) d = { ...d, messages: messages.reduce(put, d.messages) };
    if (d.run && old?.run && isNew(`doing:${id}`)) d = { ...d, run: { ...d.run, doing: old.run.doing } };
    details.set(id, d);
    kept.set(id, mine);
    if (touched.has(id)) {
      // 答えより新しいできごとだったかもしれないので、もう一度取りに行く
      void load(id).catch(() => {});
    }
    if (old) emit({ type: "detail", id });
    return details.get(id) ?? d;
  }

  // 取りに行っているあいだに変わったら、その答えは前のもの。変わらなくなるまで取り直す
  async function confirm(id: string): Promise<ItemDetail> {
    for (;;) {
      const at = news.get(id);
      const d = await load(id);
      if (news.get(id) === at) return d;
    }
  }

  // 操作の答えと、そのできごとは、どちらが先に届くか決まっていない。
  // 答えを受けた画面がすぐに読めるよう、答えに入っているものも写しに入れる。もう新しいできごとが届いていたら使わない
  function accept(out: Answer, start: number, item_id?: string): void {
    const isNew = (key: string): boolean => (changedAt.get(key) ?? 0) <= start;
    const { item, settings, turn, policies } = out;
    if (item && isNew(item.id)) setItem(item);
    if (typeof settings === "object" && isNew("settings")) setSettings(settings);
    if (turn && isNew(`turn:${turn.id}`))
      for (const [id, d] of details)
        if (id === item_id || d.ask.turns.some((t) => t.id === turn.id)) edit(id, (x) => withTurn(x, turn));
    const lists: Record<string, unknown> = policies && isNew("policies") ? { policies } : {};
    for (const [one, list] of LISTS) {
      const value = out[one];
      if (value && isNew(list)) lists[list] = put<{ id: string }>(now()[list], value);
    }
    if (!Object.keys(lists).length) return;
    Object.assign(now(), lists);
    emit({ type: "world" });
  }

  const store: Store = {
    get updateReady() {
      return updateReady;
    },
    get notificationBlocked() {
      return notificationBlocked;
    },
    get data() {
      return now();
    },
    async start() {
      port.listen(receive);
      const overview = await port.call("get_overview", {});
      data = overview;
      early.splice(0).forEach(receive);
    },
    on(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async call(op, input) {
      const start = count;
      const out = await port.call(op, input);
      accept(out as Answer, start, "item_id" in input ? String(input.item_id) : undefined);
      return out;
    },
    async send(op, input, op_id, again) {
      let start = count;
      const out = await port.call(op, input, op_id);
      let answer = out as Answer;
      const item_id = answer.item?.id ?? ("item_id" in input ? String(input.item_id) : undefined);
      // 前に受けたときの答えかもしれない。そのあとに変わっているので、案件はいまのものを取り直す。
      // 一覧に並ぶもの（決まりなど）は、変わるたびに全部が届くので、もう新しい
      if (again && item_id === undefined) answer = {};
      if (again && item_id !== undefined) {
        start = count;
        const d = await (details.has(item_id) ? load(item_id) : port.call("get_item", { item_id })).catch(
          () => null
        );
        answer = d ? { item: d.item } : {};
      }
      accept(answer, start, item_id);
      return out;
    },
    detail: (id) => details.get(id),
    load,
    confirm,
    holds: (shows) => void holders.push(shows),
    release(id) {
      if (holders.some((shows) => shows(id))) return;
      details.delete(id);
      loading.delete(id);
      // 取りに行っている途中の答えも、もう要らない
      asked.set(id, (asked.get(id) ?? 0) + 1);
    },
    item: (id) => now().items.find((x) => x.id === id),
    listed() {
      const waiting = new Set(now().waiting_sends.map((s) => s.item_id));
      return now().items.filter((x) => x.state !== "hidden" && !waiting.has(x.id));
    },
    project: (id) => now().projects.find((p) => p.id === id),
    connector: (id) => now().connectors.find((c) => c.id === id),
    engine: (engine) => now().engines.find((e) => e.engine === engine),
    automation: (id) => now().automations.find((a) => a.id === id)
  };
  return store;
}

export const store = createStore({
  call: (op, input, op_id) => api.call(op, input, op_id),
  listen: (listener) => window.octree.on(listener)
});

// 同じボタンを続けて押しても、前のものが終わるまで2回目は受けない
const running = new Set<string>();
export const isRunning = (key: string): boolean => running.has(key);
export async function once<T>(key: string, work: () => Promise<T>): Promise<T | undefined> {
  if (running.has(key)) return undefined;
  running.add(key);
  try {
    return await work();
  } finally {
    running.delete(key);
  }
}
