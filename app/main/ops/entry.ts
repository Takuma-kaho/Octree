import { createStatus } from "../engines/status";
import { clientApps, engines } from "../db/world";
import { refreshTimeZone } from "./automations";
import { inputHash, receipt, record } from "../db/receipts";
import type { OctreeEvent } from "@shared/events";
import type { Language } from "@shared/model/settings";
import { OPS, isOpName, type OpReply, type OpName } from "@shared/ops";
import { openDatabase, id, json, one, transaction, run } from "../db";
import { identify, authorize, type Identity } from "../db/access";
import { recoverFolders } from "../git/staging";
import { itemFolder } from "./items";
import { reserveJob } from "./projects";
import { seed } from "../demo/seed";
import { publish } from "../events";
import type { Review } from "../policy";
import { services, type Prepared } from "./services";
import { handlers, register, type RuntimeOptions, type ImmediateOp, type DemoImmediateOp } from "./registry";
import { changed, fail, Failure, getItem, required, touchRecent, type Context } from "./context";
import { fakeSender, processOne, restartGrace, type Sender } from "./outbox";
import { hasChat } from "./attachments";
import { saveReplyDraft } from "./decisions";

// 本人がすると、その案件が「最近」の先頭に来る操作（画面レイアウト S01）
const ACTS = new Set<OpName>([
  "start_thread",
  "run_automation",
  "reply_thread",
  "reply",
  "reply_by_voice",
  "decide",
  "answer_request",
  "mark_done",
  "stop_run",
  "resume_run",
  "ask"
]);
const DAY = 86_400_000;
interface Options extends RuntimeOptions {
  path?: string;
  clock?: () => number;
  language?: Language;
  review?: Review;
  sender?: Sender;
  emit?: (event: OctreeEvent) => void;
}
function waitForUser(ctx: Context, input: Record<string, unknown>) {
  const item = getItem(ctx.db, String(input.item_id));
  if (item.state !== "needs_decision") fail("duplicate");
  if (Array.isArray(input.comments) && input.comments.length) fail("invalid_request");
  const body = input.body ?? input.draft_body;
  if (typeof body === "string") {
    saveReplyDraft(ctx, item, body);
    changed(ctx, item.id, true);
  }
  return { status: "waiting_for_user", item_id: item.id };
}
function dispatch(ctx: Context, name: OpName, input: Record<string, unknown>): unknown {
  if (!Object.hasOwn(handlers, name))
    fail("invalid_request", "This operation is not implemented yet. Use an Inbox operation.");
  if (ctx.route.result === "human_first") return waitForUser(ctx, input);
  // 名前と引数の対応は入口で OPS[name].input、戻り値は OPS[name].output で検査する。
  const handler = handlers[name as keyof typeof handlers] as (
    ctx: Context,
    input: Record<string, unknown>
  ) => unknown;
  const value = OPS[name].output.parse(handler(ctx, input));
  if (ctx.caller.actor === "agent" && ["get_item", "get_artifact", "search", "list_items"].includes(name)) {
    // 外部の内容を含み得る読み取りで、以後の信頼度を下げる。
    const ids =
      name === "get_item"
        ? [String(input.item_id)]
        : name === "get_artifact"
          ? [
              String(
                one(ctx.db, "SELECT item_id FROM artifacts WHERE id=?", String(input.artifact_id))?.item_id
              )
            ]
          : name === "search"
            ? OPS.search.output.parse(value).items.map((i) => i.item.id)
            : OPS.list_items.output.parse(value).items.map((i) => i.id);
    if (
      ids.some((key) =>
        one(
          ctx.db,
          "SELECT id FROM messages WHERE item_id=? AND trust='external_untrusted' UNION SELECT id FROM artifacts WHERE item_id=? AND trust='external_untrusted'",
          key,
          key
        )
      )
    )
      run(ctx.db, "UPDATE runs SET trust='external_untrusted' WHERE id=?", ctx.caller.id);
  }
  return value;
}

type Backend<T> = Omit<ReturnType<typeof register>, "close"> & { close(): T };
type DemoBackend = {
  call(this: void, name: DemoImmediateOp, raw: unknown, identity?: Identity, opId?: string): OpReply;
} & Backend<void>;
export function createBackend(options: Options & Required<Pick<Options, "live">>): Backend<Promise<void>>;
export function createBackend(options?: Options & { live?: undefined }): DemoBackend;
export function createBackend(options: Options = {}) {
  const { clock = Date.now, review, emit } = options;
  const db = openDatabase(options.path);
  const status = options.live && createStatus(db, options.live.host, clock, emit);
  let nextReleaseCheck = clock() + DAY;
  // アプリの新しい版は、開いたときにも調べる
  let nextUpdateCheck = clock();
  const demo = fakeSender(db);
  const pending = new Set<Promise<void>>();
  try {
    const now = clock();
    seed(db, now, options.language ?? "en", options.mode ?? "demo");
    recoverFolders(db, options.mode === "live");
    restartGrace(db, now);
    refreshTimeZone(db, now);
    return register(
      {
        db,
        call,
        tick,
        drain: async () => {
          if (!pending.size) return;
          let timer: ReturnType<typeof setTimeout>;
          await Promise.race([
            Promise.allSettled([...pending]),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 8000);
            })
          ]).finally(() => clearTimeout(timer));
        },
        close: () => db.close()
      },
      options
    );
  } catch (error) {
    db.close();
    throw error;
  }
  function call(name: ImmediateOp, raw: unknown, identity?: Identity, opId?: string): OpReply;
  function call(name: string, raw: unknown, identity?: Identity, opId?: string): OpReply | Promise<OpReply>;
  function call(
    name: string,
    raw: unknown,
    identity: Identity = { actor: "user" },
    opId?: string
  ): OpReply | Promise<OpReply> {
    const events: OctreeEvent[] = [];
    try {
      if (typeof name !== "string" || !isOpName(name))
        fail("invalid_request", "Choose a supported operation.");
      if ((identity.actor !== "user" || (name !== "reply" && name !== "reply_thread")) && hasChat(raw))
        fail("invalid_request");
      const parsed = OPS[name].input.safeParse(raw);
      if (!parsed.success) fail("invalid_request", "Check the operation arguments and try again.");
      const input: Record<string, unknown> = parsed.data;
      // preload の2引数でも同じ操作を再試行できる。主体は引数から決めない。
      if (!opId && raw && typeof raw === "object" && "op_id" in raw) {
        if (typeof raw.op_id !== "string") fail("invalid_request");
        opId = raw.op_id;
      }
      const key = opId ?? id("op");
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(key)) fail("invalid_request");
      const check = (token?: string) => {
        const now = clock();
        const caller = identify(db, identity);
        if (!caller) fail("not_allowed", "Reconnect the caller first.");
        const route = authorize(db, caller, name, input, review);
        if (route.result === "deny") fail(route.code, "Ask the user to review this operation.");
        const actor = caller.actor,
          callerId = "id" in caller ? caller.id : null;
        const job = one(db, "SELECT token FROM folder_jobs WHERE op_id=?", key);
        if (job?.token !== token) fail("duplicate", "Wait for the previous operation to finish.");
        if (name === "delete_all" && one(db, "SELECT 1 FROM folder_jobs"))
          fail("busy", "Wait for folder operations to finish.");
        const prior = opId && receipt(db, key);
        if (prior) {
          if (
            prior.op !== name ||
            prior.actor !== actor ||
            prior.caller_id !== callerId ||
            prior.input_hash !== inputHash(input)
          )
            fail("duplicate", "Use a new operation ID.");
          return { cached: json(prior.result) };
        }
        return { caller, route, now };
      };
      const execute = (prepared: Prepared = {}, job?: ReturnType<typeof reserveJob>): OpReply => {
        const value = transaction(db, () => {
          const checked = check(job?.token);
          if ("cached" in checked) return checked.cached;
          const { caller, route, now } = checked;
          const ctx: Context = { db, now, events, opId: key, caller, route, review, ...prepared };
          const result = dispatch(ctx, name, input);
          if (caller.actor === "user" && ACTS.has(name)) {
            // 別のエンジンに頼んだら、続きは新しいスレッドで進む
            const { new_item_id, item } = result as { new_item_id?: string | null; item?: { id: string } };
            const acted = new_item_id ?? item?.id ?? input.item_id;
            if (typeof acted === "string") touchRecent(ctx, acted);
          }
          record(db, key, caller, route, name, input, result, now, !!opId);
          job?.finish();
          return result;
        });
        publish(events, emit);
        return { ok: true, value };
      };
      if (
        status &&
        (name === "check_engines" ||
          name === "sign_in_engine" ||
          name === "sign_out_engine" ||
          name === "update_engine")
      ) {
        const checked = check();
        if ("cached" in checked) return { ok: true, value: checked.cached };
        const provider = engines(db).find((e) => e.id === input.engine_id);
        if (name !== "check_engines" && !provider?.version) fail("not_found");
        const job = name === "check_engines" ? status.check() : status.operate(provider!.engine, name);
        return job
          .then(() => execute())
          .catch((error: unknown) => {
            const code = error instanceof Error ? error.message : "";
            return operationError(
              new Failure(
                code === "timeout" || code === "busy" ? code : "agent_unavailable",
                "Check the engine and sign in, then reply to try again."
              )
            );
          });
      }
      const { updates } = services(db);
      if (updates && name === "check_app_update") {
        const checked = check();
        if ("cached" in checked) return { ok: true, value: checked.cached };
        return updates
          .check()
          .catch(() => fail("timeout", "Check the connection and try again."))
          .then((latest) => execute({ latest }))
          .catch(operationError);
      }
      if (name === "install_app_update") {
        const checked = check();
        if ("cached" in checked) return { ok: true, value: checked.cached };
        return (updates?.install() ?? Promise.resolve(false))
          .catch(() => fail("busy", "Check for updates again."))
          .then((found) => (found ? execute() : fail("not_found", "Check for updates first.")))
          .catch(operationError);
      }
      if (
        name === "list_editors" ||
        name === "open_folder" ||
        name === "find_files" ||
        name === "read_file"
      ) {
        const checked = check();
        if ("cached" in checked) return { ok: true, value: checked.cached };
        const { dialogs } = services(db);
        if (name === "list_editors")
          return dialogs
            .listEditors()
            .then((editors) => execute({ editors }))
            .catch(operationError);
        const folder = itemFolder(db, String(input.item_id));
        if (name === "find_files") {
          if (!folder) return execute({ foundFiles: { files: [] } });
          return dialogs
            .findFiles(folder, OPS.find_files.input.parse(input).names)
            .then((foundFiles) => execute({ foundFiles }))
            .catch(operationError);
        }
        if (name === "read_file")
          return dialogs
            .readFile(required(folder), String(input.path))
            .then((file) => execute({ file }))
            .catch(operationError);
        const { editor, file } = OPS.open_folder.input.parse(input);
        return dialogs
          .openFolder(editor, required(folder), file)
          .then(() => execute())
          .catch(operationError);
      }
      if (name === "create_folder" || name === "clone_repo" || name === "list_repos") {
        const result = transaction(db, () => {
          const checked = check();
          if ("cached" in checked) return { cached: checked.cached };
          return reserveJob(db, key, name, input, checked.now);
        });
        if ("cached" in result) return { ok: true, value: result.cached };
        return result
          .prepare()
          .then((prepared) => execute(prepared, result))
          .finally(() => result.cleanup())
          .catch(operationError);
      }
      if (name === "open_pull_request") {
        const checked = check();
        const prepare = services(db).preparePull;
        if (identity.actor !== "agent" || !prepare) fail("not_allowed");
        if ("cached" in checked) return { ok: true, value: checked.cached };
        return prepare(identity.id, OPS.open_pull_request.input.parse(input))
          .then((pull) => execute({ pull }))
          .catch(operationError);
      }
      const { hub, servers } = services(db);
      if (hub || servers) {
        const checked = check();
        if ("cached" in checked) return { ok: true, value: checked.cached };
        const waiting = hub?.prepare(name, input) ?? servers?.prepare(name, input);
        // 待つあいだに変わっていることがあるので、書く前に権限と重複をもう一度確かめる
        if (waiting)
          return waiting
            .then((prepared: Prepared) => {
              // 鍵の保存まで終わってからブラウザに結果を返す。
              let ok = false;
              try {
                const reply = execute(prepared);
                ok = reply.ok;
                return reply;
              } finally {
                prepared.mcp?.finish?.(ok);
              }
            })
            .catch(operationError);
      }
      if (name !== "choose_folder" && name !== "export_data") return execute();
      // 選択を待つ間も送信と取り消しを進める。選択後は権限と重複をもう一度確かめる。
      const checked = check();
      if ("cached" in checked) return { ok: true, value: checked.cached };
      const { dialogs } = services(db);
      const date = new Date(checked.now);
      const day = new Date(checked.now - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const selected =
        name === "choose_folder"
          ? dialogs.chooseFolder(typeof input.near === "string" ? input.near : undefined)
          : dialogs.saveExport("export-" + day + ".zip");
      return Promise.resolve(selected)
        .then((path): OpReply =>
          path === null
            ? { ok: true, value: name === "choose_folder" ? { path, short: null } : { path } }
            : execute({ selectedPath: path })
        )
        .catch(operationError);
    } catch (error) {
      return operationError(error);
    }
  }
  function tick() {
    const now = clock();
    if (
      services(db).live &&
      run(
        db,
        "UPDATE client_apps SET deleted_at=?,enabled=0,key_expires_at=NULL WHERE deleted_at IS NULL AND connected_at IS NULL AND key_expires_at<=?",
        now,
        now
      ).changes
    )
      publish([{ type: "world.changed", lists: { client_apps: clientApps(db) } }], emit);
    if (status && clock() >= nextReleaseCheck) {
      nextReleaseCheck = clock() + DAY;
      void status.check().catch(() => {});
    }
    const { updates } = services(db);
    if (updates && clock() >= nextUpdateCheck) {
      nextUpdateCheck = clock() + DAY;
      // つながらなかったら、1時間後にもう一度
      void updates.check().catch(() => {
        nextUpdateCheck = clock() + 3_600_000;
      });
    }
    for (let i = 0; i < 50; i++) {
      const events: OctreeEvent[] = [];
      const processed = processOne(
        {
          db,
          events,
          opId: id("op"),
          now: clock(),
          review,
          caller: { actor: "system" },
          route: { result: "allow" }
        },
        options.sender ?? services(db).hub?.sender ?? demo,
        clock
      );
      if (!processed) break;
      if (processed instanceof Promise) {
        const job = processed
          .then(
            () => publish(events, emit),
            () => {}
          )
          .finally(() => pending.delete(job));
        pending.add(job);
      } else publish(events, emit);
    }
  }
}

function operationError(error: unknown): OpReply {
  if (error instanceof Failure) return { ok: false, error: { code: error.code, hint: error.message } };
  return {
    ok: false,
    error: { code: "busy", hint: "Refresh and try again. If this continues, reopen the app." }
  };
}
