import { required } from "../../ops/context";
import type { Connector, Fetched, Incoming, Outgoing, Scope, Settled } from "../types";

// テストで使う、つながる先のまね。届くものは deliver で積み、送ったものは sent に残る
export function fakeConnector(account = "me@example.com", scopes: Scope[] = []) {
  const threads = new Map<string, Incoming>(),
    waiting: Incoming[] = [],
    closed: string[] = [],
    why: Record<string, Settled> = {},
    sent: Outgoing[] = [],
    archived = new Map<string, boolean>(),
    gone: string[] = [],
    moved: NonNullable<Fetched["events"]> = [];
  let failure: Error | null = null;
  const reply = async <T>(value: () => T): Promise<T> => {
    await Promise.resolve();
    if (failure) throw failure;
    return value();
  };
  const connector: Connector = {
    connect: (fields) => reply(() => ({ account, credential: fields, scopes })),
    scopes: () => reply(() => scopes),
    cancel: () => {},
    fetch: (_account, { cursor, since, open, every }) =>
      reply((): Fetched => {
        const items = waiting.splice(0, 50).filter((x) => cursor || x.messages.some((m) => m.at >= since));
        return {
          items: items.filter((x) => every || !x.aside),
          cursor: String(Number(cursor ?? 0) + items.length),
          more: waiting.length > 0,
          closed: closed.splice(0).filter((id) => open.includes(id)),
          why,
          gone: gone.splice(0),
          events: moved.splice(0),
          wait: null
        };
      }),
    search: (_account, query, limit) =>
      reply(() =>
        [...threads.values()]
          .filter((x) => x.title.includes(query))
          .slice(0, limit)
          .map((x) => ({
            id: x.id,
            title: x.title,
            from: x.messages[0]?.from.name ?? "",
            excerpt: x.messages[0]?.body.slice(0, 200) ?? "",
            at: x.messages[0]?.at ?? 0,
            url: x.url
          }))
      ),
    read: (_account, id) => reply(() => required(threads.get(id))),
    lookup: (_account, { key }) => reply(() => (sent.some((x) => x.key === key) ? "sent:" + key : null)),
    send: (_account, out) =>
      reply(() => {
        sent.push(out);
        return "sent:" + out.key;
      }),
    archive: (_account, id, value) => reply(() => void archived.set(id, value))
  };
  return {
    connector,
    sent,
    archived,
    deliver(...items: Incoming[]) {
      for (const item of items) threads.set(item.id, item);
      waiting.push(...items);
    },
    close(id: string, how?: Settled) {
      closed.push(id);
      if (how) why[id] = how;
    },
    vanish: (id: string) => gone.push(id),
    move: (id: string, event: NonNullable<Fetched["events"]>[number]["event"]) => moved.push({ id, event }),
    // null で直る
    fail: (error: Error | null) => void (failure = error)
  };
}
export const incoming = (id: string, body: string, fields: Partial<Incoming> = {}): Incoming => ({
  id,
  scope: null,
  title: "Subject " + id,
  url: "https://example.com/" + id,
  kind: "message",
  automatic: false,
  messages: [
    {
      id: id + ":1",
      from: { name: "佐藤 美咲", address: "misaki@example.com" },
      mine: false,
      body,
      at: 1800000000000,
      files: []
    }
  ],
  reply: { to: [{ name: "佐藤 美咲", address: "misaki@example.com" }], cc: [], meta: {} },
  change: null,
  ...fields
});

export function fakeOutside() {
  return {
    connectors: {
      gmail: fakeConnector().connector,
      slack: fakeConnector().connector,
      github: fakeConnector().connector,
      google_calendar: fakeConnector().connector,
      linear: fakeConnector().connector,
      x: fakeConnector("@me").connector,
      notion: fakeConnector("Workspace").connector
    },
    login: {
      start: () => Promise.resolve({ state: "signed_in" as const, code: null, url: null }),
      finished: () => Promise.resolve(),
      stop() {}
    }
  };
}
