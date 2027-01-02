import { pullWatcher } from "./github/watch";
import { ciBranch } from "./github/ci";
import { liveSender } from "./sender";
import type { Sender } from "../ops/outbox";
import { CONNECT_FIELDS, CONNECT_METHOD, SEND_UNDO_MS } from "@shared/model/connect";
import { Feed } from "@shared/codes";
import { afterTransaction, all, id, one, run, transaction, update } from "../db";
import { publish } from "../events";
import { services } from "../ops/services";
import { fail, Failure, required, type Context } from "../ops/context";
import { reviewWaiting } from "../ops/outbox";
import { account, delay, expire, notify, refreshScopes } from "./accounts";
import { intake, needsSort, refreshChange, refreshEvent, resolved } from "./intake";
import { lookup } from "./lookup";
import { matchRules, readsWithAi } from "../ops/sorting";
import { isLiveService, RateLimited, type Sorted, type LiveService } from "./types";
// つながる先のまとめ役。取り込み・仕分け・送信・アーカイブを、順番に、二重にならないように進める
import type { OpName } from "@shared/ops";
import type { OctreeEvent } from "@shared/events";
import type { Repo } from "@shared/model/world";
import type { Db, Row } from "../db";
import type { Account, Connected, Connector, EventPlan, Hit, Incoming, Outside, Sorter } from "./types";

// 網の向こうとやり取りする操作は、書き込みの前に答えを用意する
export interface Prepared {
  selectedPath?: string;
  repos?: Repo[];
  connected?: Connected;
  hits?: (Hit & { connector_id: string; service: LiveService })[];
  conversation?: Incoming;
  plans?: EventPlan[];
  login?: { state: "signed_in" | "waiting" | "unavailable"; code: string | null; url: string | null };
}
export interface Hub {
  sender: Sender;
  // 待たなくてよい操作なら undefined
  prepare(name: OpName, input: Record<string, unknown>): Promise<Prepared> | undefined;
  refresh(key: string): void;
  // 見せている中身が古かった。その案件だけを読み直す
  reread(item: string): void;
  detach(key: string): void;
  reset(): void;
  stopLogin(): void;
  tick(): void;
  // 本人が Octree を前に出した
  wake(): void;
  close(): Promise<void>;
}
export function createHub(options: {
  db: Db;
  outside: Outside;
  sorter: Sorter;
  clock: () => number;
  emit?: (event: OctreeEvent) => void;
}): Hub {
  const { db, outside, clock, sorter, emit } = options;
  const active = new Map<string, Promise<void>>(),
    next = new Map<string, number>(),
    versions = new Map<string, number>();
  const archiving = new Set<string>();
  let closed = false,
    generation = 0;
  function write(work: (ctx: Context) => void) {
    const ctx: Context = {
      db,
      now: clock(),
      events: [],
      opId: id("op"),
      caller: { actor: "system" },
      route: { result: "allow" }
    };
    transaction(db, () => work(ctx));
    publish(ctx.events, emit);
  }
  function current(key: string, version: number | undefined) {
    return (
      !closed &&
      versions.get(key) === version &&
      !!one(db, "SELECT 1 FROM connectors WHERE id=? AND enabled AND state='connected'", key)
    );
  }
  function expired(ctx: Context, key: string) {
    expire(ctx, key);
    reviewWaiting(ctx);
  }
  function conditions(key: string) {
    return all(
      db,
      `SELECT a.id,coalesce(nullif(json_extract(a.match,'$.text'),''),a.text) condition
      FROM automations a JOIN connectors c ON c.id=? WHERE c.agents_allowed AND a.enabled AND a.trigger='similar'
      ORDER BY a.sort,a.rowid`,
      key
    )
      .map((a) => ({ id: String(a.id), condition: String(a.condition) }))
      .filter((a) => a.condition.trim());
  }
  async function sync(key: string) {
    const version = versions.get(key);
    const c = required(
      one(
        db,
        "SELECT c.*,s.cursor,s.attempts,s.retry_at,s.wait_until FROM connectors c JOIN sync_state s ON s.connector_id=c.id WHERE c.id=?",
        key
      )
    );
    if (c.state === "expired") fail("auth_expired");
    if (!current(key, version)) fail("not_connected");
    if (Math.max(Number(c.retry_at), Number(c.wait_until)) > clock()) throw new RateLimited(null);
    const valid = () => {
      if (!current(key, version)) fail("not_connected");
    };
    try {
      const { service, auth } = account(db, key),
        connector = outside.connectors[service];
      const scopes = await connector.scopes(auth);
      valid();
      write(() => refreshScopes(db, key, scopes));
      const selected = all(
        db,
        "SELECT remote_id FROM connector_scopes WHERE connector_id=? AND selected",
        key
      ).map((r) => String(r.remote_id));
      // 長く止めていたあとは、たまった分を全部は入れず、つないだ直後と同じにする
      const recent = Number(c.checked_at) > clock() - 7 * 86400000;
      let cursor = recent && typeof c.cursor === "string" ? c.cursor : null;
      const initial = !cursor;
      const jobs = initial ? [] : conditions(key);
      const every = jobs.length > 0;
      let wait = 0,
        pace = 120000;
      const feed = Feed.parse(c.feed);
      while (feed !== "off") {
        valid();
        const open = all(
          db,
          "SELECT external_id FROM items WHERE connector_id=? AND state='needs_decision' AND deleted_at IS NULL AND external_id IS NOT NULL",
          key
        ).map((r) => String(r.external_id));
        const heads = Object.fromEntries(
          all(
            db,
            `SELECT external_id,json_extract(reply,'$.meta.head') head FROM conversations
            WHERE connector_id=? AND json_extract(reply,'$.meta.head') IS NOT NULL`,
            key
          ).map((r) => [String(r.external_id), String(r.head)])
        );
        const page = await connector.fetch(auth, {
          cursor,
          ...(every ? { every: true } : {}),
          feed,
          scopes: selected.length === scopes.length ? null : selected,
          since: clock() - 3 * 86400000,
          open,
          heads
        });
        valid();
        wait = Math.max(wait, page.wait ?? 0);
        pace = page.pace ?? pace;
        // 招待のメールは、同じアカウントのカレンダーをつないでいれば、そちらに出るものにまとめる
        const planned = !!one(
          db,
          "SELECT 1 FROM connectors WHERE service='google_calendar' AND state='connected' AND enabled AND feed!='off' AND lower(account_label)=lower(?)",
          String(c.account_label)
        );
        const items = page.items.filter(
          (x) =>
            x.messages.length &&
            !(
              service === "github" &&
              x.kind === "ci" &&
              one(
                db,
                `SELECT 1 FROM pulls p JOIN items i ON i.id=p.id
              WHERE p.repo=? COLLATE NOCASE AND p.branch=? AND p.state NOT IN ('merged','closed')
              AND i.state NOT IN ('hidden','done') AND i.deleted_at IS NULL`,
                x.scope,
                ciBranch(x.id) ?? null
              )
            ) &&
            !(x.calendar && planned) &&
            (every || x.messages.at(-1)?.mine || feed === "all" || !x.automatic)
        );
        for (let i = 0; i < items.length; i += 10) {
          valid();
          const batch = items.slice(i, i + 10);
          const requests = batch
            .filter(
              (x) =>
                (every || readsWithAi(db, x, key, service)) &&
                c.agents_allowed &&
                needsSort(db, key, service, x, every)
            )
            .map((incoming) => ({
              key: incoming.id,
              connector_id: key,
              service,
              incoming,
              automations: jobs
            }));
          const results = requests.length
            ? await sorter.sort(requests).catch(() => new Map<string, Sorted>())
            : new Map<string, Sorted>();
          // 仕分け中に止めたり条件を変えたりした作業には渡さない。
          const currentJobs = every ? conditions(key) : [];
          const allowed = new Set(
            jobs
              .filter((a) => currentJobs.some((b) => a.id === b.id && a.condition === b.condition))
              .map((a) => a.id)
          );
          for (const x of batch) {
            valid();
            let result = results.get(x.id) ?? null;
            // 招待と、担当になった知らせは、いつも本人が決める
            if ((x.event || x.kind === "assigned") && result)
              result = { ...result, need: "decision", routine: false };
            const matches = result?.automation_ids?.filter((id) => allowed.has(id)) ?? [];
            if ((x.aside || (x.automatic && feed !== "all")) && !matches.length && !x.messages.at(-1)?.mine)
              continue;
            // もう判断待ちに出ている会話には、返事の要らない1通も足す（下書きも作り直す）
            const listed = one(
              db,
              "SELECT 1 FROM items WHERE connector_id=? AND external_id=? AND state='needs_decision' AND deleted_at IS NULL",
              key,
              x.id
            );
            if (
              listed &&
              result?.need === "none" &&
              (!every || !matchRules(db, x, key, service, result).hide)
            )
              result = { ...result, need: "reply" };
            // 決まりで隠すものは、隠したものの一覧に残す
            const ruled = matchRules(db, x, key, service, result).hide;
            const handoff =
              matches.length > 0 && !listed && !ruled && (x.aside || x.automatic || result?.need === "none");
            if (
              !handoff &&
              !x.messages.at(-1)?.mine &&
              !listed &&
              !ruled &&
              (x.automatic || result?.need === "none")
            ) {
              if (feed !== "all") continue;
              result = {
                need: "fyi",
                line: result?.line ?? null,
                priority: result?.priority ?? "medium",
                project_id: result?.project_id ?? null,
                routine: false,
                draft: null,
                rule_ids: result?.rule_ids ?? []
              };
            }
            write((ctx) => intake(ctx, key, service, x, result, matches, !!handoff));
          }
        }
        valid();
        for (const remote of page.closed)
          write((ctx) =>
            resolved(
              ctx,
              key,
              remote,
              page.why?.[remote] ??
                (["slack", "google_calendar", "x"].includes(service) ||
                page.items.some((x) => x.id === remote && x.messages.at(-1)?.mine)
                  ? "replied"
                  : service === "gmail"
                    ? "archived"
                    : "closed")
            )
          );
        for (const remote of page.gone ?? []) write((ctx) => resolved(ctx, key, remote, "closed"));
        for (const x of page.updated ?? []) write((ctx) => refreshChange(ctx, key, x));
        for (const { id, event } of page.events ?? []) write((ctx) => refreshEvent(ctx, key, id, event));
        if (page.more && page.cursor === cursor) fail("busy");
        cursor = page.cursor;
        if (!initial || !page.more)
          write(() => run(db, "UPDATE sync_state SET cursor=? WHERE connector_id=?", cursor, key));
        if (!page.more) break;
      }
      valid();
      write((ctx) => {
        run(
          db,
          "UPDATE sync_state SET state='idle',attempts=0,retry_at=NULL,last_error=NULL,wait_until=? WHERE connector_id=?",
          ctx.now + wait,
          key
        );
        update(db, "connectors", key, { checked_at: ctx.now });
        notify(ctx);
      });
      next.set(key, clock() + Math.max(pace, wait));
    } catch (error) {
      valid();
      const code = error instanceof Failure ? error.code : "not_connected";
      write((ctx) => {
        if (code === "auth_expired") expired(ctx, key);
        else {
          const retry =
            (error instanceof RateLimited ? error.until : null) ?? ctx.now + delay(Number(c.attempts));
          run(
            db,
            "UPDATE sync_state SET state='backoff',attempts=attempts+1,last_error=?,retry_at=? WHERE connector_id=?",
            code,
            retry,
            key
          );
          next.set(key, retry);
        }
      });
      fail(code);
    }
  }
  function check(key: string) {
    const pending = active.get(key);
    if (pending) return pending;
    const job = sync(key).finally(() => active.delete(key));
    active.set(key, job);
    return job;
  }
  function refresh(key: string) {
    versions.set(key, (versions.get(key) ?? 0) + 1);
    next.delete(key);
    const start = () => {
      if (!closed && current(key, versions.get(key))) void check(key).catch(() => {});
    };
    const pending = active.get(key);
    if (pending) void pending.then(start, start);
    else start();
  }
  // 決めたあとに、つながる先で片づけること。失敗したら、間を空けてやり直す
  async function tidy(
    row: Row,
    work: (connector: Connector, auth: Account) => Promise<void> | undefined,
    saved: string
  ) {
    const key = String(row.connector_id),
      item = String(row.item_id),
      version = versions.get(key);
    archiving.add(item);
    try {
      const { service, auth } = account(db, key);
      await (work(outside.connectors[service], auth) ?? fail("not_connected"));
      if (current(key, version))
        run(
          db,
          `UPDATE conversations SET ${saved},attempts=0,retry_at=0 WHERE item_id=? AND EXISTS(SELECT 1 FROM items WHERE id=? AND deleted_at IS NULL)`,
          item,
          item
        );
    } catch (error) {
      if (!current(key, version) || !one(db, "SELECT 1 FROM items WHERE id=? AND deleted_at IS NULL", item))
        return;
      if (error instanceof Failure && error.code === "auth_expired") write((ctx) => expired(ctx, key));
      else
        run(
          db,
          "UPDATE conversations SET attempts=attempts+1,retry_at=? WHERE item_id=?",
          (error instanceof RateLimited ? error.until : null) ?? clock() + delay(Number(row.attempts)),
          item
        );
    } finally {
      archiving.delete(item);
    }
  }
  const watch = pullWatcher(db, outside.connectors.github, clock, write, expired, () => closed);
  function tick() {
    if (closed) return;
    watch();
    const now = clock();
    for (const row of all(
      db,
      "SELECT c.id FROM connectors c JOIN sync_state s ON s.connector_id=c.id WHERE c.enabled AND c.state='connected' AND coalesce(s.retry_at,0)<=? AND coalesce(s.wait_until,0)<=?",
      now,
      now
    )) {
      const key = String(row.id);
      if ((next.get(key) ?? 0) <= now) void check(key).catch(() => {});
    }
    // よそで返したものは、受信トレイに残っていても触らない。Octree で決めたものだけを片づける。
    // Linear は知らせを既読にするだけなので、Gmail のような設定は持たない
    for (const row of all(
      db,
      `SELECT t.*,i.state FROM conversations t JOIN items i ON i.id=t.item_id JOIN connectors c ON c.id=t.connector_id
    WHERE (c.service='linear' OR (c.service='gmail' AND c.archive_since IS NOT NULL)) AND c.state='connected' AND c.enabled AND t.external_id IS NOT NULL AND t.retry_at<=? AND i.deleted_at IS NULL
    AND ((i.state='done' AND i.state_changed_at>=coalesce(c.archive_since,0) AND i.state_changed_at<=? AND NOT t.archived) OR (i.state='needs_decision' AND t.archived))
    AND (i.outcome IS NOT NULL OR i.state!='done' OR NOT EXISTS(SELECT 1 FROM arrivals WHERE item_id=i.id AND at=i.arrived_at))
    AND (t.archived OR EXISTS(SELECT 1 FROM decisions WHERE item_id=i.id AND undone_at IS NULL AND at>=i.arrived_at))
    AND NOT EXISTS(SELECT 1 FROM outbound WHERE item_id=i.id AND state IN ('waiting','sending'))`,
      now,
      now - SEND_UNDO_MS
    )) {
      const done = row.state === "done";
      if (!archiving.has(String(row.item_id)))
        void tidy(
          row,
          (c, auth) => c.archive?.(auth, String(row.external_id), done),
          "archived=" + Number(done)
        );
    }
    // エージェントに頼んだ Issue を、始まった状態に進める。引き受けてもらえるまでは、進めない
    for (const row of all(
      db,
      `SELECT t.*,json_extract(t.reply,'$.meta.start') start FROM conversations t
    JOIN items i ON i.id=t.item_id JOIN connectors c ON c.id=t.connector_id
    WHERE json_extract(t.reply,'$.meta.start') IS NOT NULL AND c.state='connected' AND c.enabled AND t.external_id IS NOT NULL
    AND t.retry_at<=? AND i.deleted_at IS NULL
    AND EXISTS(SELECT 1 FROM decisions WHERE item_id=i.id AND kind='instruct' AND undone_at IS NULL AND at>=i.arrived_at)
    AND EXISTS(SELECT 1 FROM items x JOIN runs r ON r.item_id=x.id JOIN effect_outbox e ON e.run_id=r.id
      WHERE x.parent_item_id=i.id AND x.deleted_at IS NULL AND e.kind='prompt_engine' AND e.status='succeeded')`,
      now
    ))
      if (!archiving.has(String(row.item_id)))
        void tidy(
          row,
          (c, auth) => c.start?.(auth, String(row.external_id), String(row.start)),
          "reply=json_remove(reply,'$.meta.start')"
        );
  }
  // 前に見てから1分たっていれば、次の番を待たない。失敗したあとの待ち時間は守る
  function wake() {
    for (const row of all(
      db,
      "SELECT id FROM connectors WHERE enabled AND state='connected' AND coalesce(checked_at,0)<=?",
      clock() - 60000
    ))
      next.delete(String(row.id));
  }
  async function connect(service: LiveService, method: string, input: Record<string, string>) {
    const fields: Record<string, string> = {};
    if (service === "github" && method === "browser_login") await outside.login.finished();
    else if (
      method === "api_key" ||
      method === "app_password" ||
      service === "google_calendar" ||
      service === "x"
    ) {
      if (method !== CONNECT_METHOD[service] && !(service === "github" && method === "api_key"))
        fail("invalid_request");
      for (const { name } of CONNECT_FIELDS[service]) {
        const value = input[name]?.trim();
        if (!value) fail("invalid_request");
        fields[name] = value;
      }
    } else if (method !== CONNECT_METHOD[service]) fail("invalid_request");
    return outside.connectors[service].connect(fields);
  }
  async function prepare(name: OpName, input: Record<string, unknown>): Promise<Prepared> {
    const before = generation,
      key = String(input.connector_id),
      version = versions.get(key);
    const result: Prepared = {};
    try {
      if (name === "start_github_login") result.login = await outside.login.start();
      if (name === "check_connector") await check(key);
      if (name === "connect") {
        const service = String(input.service);
        if (!isLiveService(service)) fail("not_connected");
        result.connected = await connect(
          service,
          String(input.method),
          input.fields as Record<string, string>
        );
      }
      if (name === "reconnect") {
        const c = required(one(db, "SELECT * FROM connectors WHERE id=? AND state!='disconnected'", key));
        const service = String(c.service);
        if (!isLiveService(service)) fail("not_connected");
        const fields = service === "github" ? {} : account(db, key).auth.credential;
        result.connected = await outside.connectors[service].connect(fields);
        if (result.connected.account !== c.account_label) fail("auth_expired");
      }
    } catch (e) {
      const code = e instanceof Failure ? e.code : "not_connected";
      if (name === "reconnect" && code === "auth_expired" && current(key, version))
        write((ctx) => expired(ctx, key));
      fail(code);
    }
    if (closed || before !== generation || versions.get(key) !== version) fail("not_connected");
    return result;
  }
  function stopLogin() {
    outside.login.stop();
    for (const c of Object.values(outside.connectors)) c.cancel?.();
  }
  function shutdown() {
    stopLogin();
    return Promise.allSettled(Object.values(outside.connectors).map((c) => c.close?.() ?? Promise.resolve()));
  }
  return {
    sender: liveSender(db, outside),
    prepare: (name, input) =>
      ["connect", "reconnect", "check_connector", "start_github_login"].includes(name)
        ? prepare(name, input)
        : lookup(db, outside.connectors, (id) => account(db, id).auth, name, input),
    refresh,
    reread(item) {
      const row = one(db, "SELECT connector_id,external_id FROM conversations WHERE item_id=?", item);
      if (!row?.external_id) return;
      const key = String(row.connector_id),
        version = versions.get(key);
      void (async () => {
        const { service, auth } = account(db, key);
        const fresh = await outside.connectors[service].read(auth, String(row.external_id));
        if (current(key, version)) write((ctx) => refreshChange(ctx, key, fresh));
      })().catch(() => {}); // 読めなくても、次の取り込みで新しくなる
    },
    tick,
    wake,
    stopLogin,
    detach(key) {
      let saved;
      try {
        saved = account(db, key);
      } catch {
        /* 鍵が読めなくても外す */
      }
      const old = saved;
      afterTransaction(db, (ok) => {
        if (!ok) return;
        generation++;
        versions.set(key, (versions.get(key) ?? 0) + 1);
        if (old) void outside.connectors[old.service].close?.(old.auth).catch(() => {});
      });
    },
    reset() {
      for (const row of all(db, "SELECT secret_ref FROM connectors WHERE secret_ref IS NOT NULL"))
        afterTransaction(db, (ok) => {
          if (ok) services(db).secrets?.remove(String(row.secret_ref));
        });
      afterTransaction(db, (ok) => {
        if (ok) {
          generation++;
          void shutdown();
        }
      });
    },
    async close() {
      closed = true;
      await Promise.allSettled([shutdown(), sorter.close()]);
    }
  };
}
