import { limitsOf } from "@shared/engines";
import { providerCli } from "./provider-cli";
import { tmpdir } from "node:os";
import { client, RequestError, type PromptResponse } from "@agentclientprotocol/sdk/unstable";
import type { EngineEvent, EngineHost, EngineProbe, PromptPart, SessionStart } from "./types";
import { launch, locate, versionOf, type HostOptions, type Installation } from "./process";
import { inspect, prepare } from "./session";
import { Permissions, withdrawn } from "./permissions";
import { fields } from "./events";
import { AgentEvents, type Child } from "./agents";
import { DIALECTS } from "./dialect";
import { openCodeEnv, openCodeTool } from "./opencode";
import { codexEnv } from "./own-connectors";

// 鍵が道具の出力などに戻ったときだけ伏せ、確認の ID や状態は保つ
const visibleFields = new Set([
  "text",
  "name",
  "result",
  "title",
  "detail",
  "line",
  "output",
  "path",
  "old_text",
  "new_text"
]);
function block(part: PromptPart) {
  if (part.type === "file") return { type: "text" as const, text: part.path };
  if (part.type === "image") return { type: "image" as const, mimeType: part.mime, data: part.data };
  return part;
}
function errorCode(error: unknown) {
  if (error instanceof Error && error.message === "not_allowed") return "not_allowed";
  if (error instanceof RequestError) {
    if (error.code === -32000) return "auth_expired";
    if (error.code === -32003) return "usage_exhausted";
  }
  return "agent_unavailable";
}
export function createEngineHost(options: HostOptions = {}): EngineHost {
  const listeners = new Set<Parameters<EngineHost["listen"]>[0]>();
  const runs = new Map<string, ReturnType<typeof connect>>();
  const probes = new Set<() => Promise<void>>();
  const abort = new AbortController();
  let disposed = false;
  function connect(start: SessionStart) {
    const id = start.run_id;
    const keys = start.mcp
      .flatMap((entry) => Object.values(entry.headers ?? {}))
      .flatMap((value) => [value, value.replace(/^Bearer\s+/i, "")])
      .filter(Boolean);
    function redact(value: string) {
      return keys.reduce((text, key) => text.replaceAll(key, "[redacted]"), value);
    }
    function emit(event: EngineEvent) {
      if (keys.length) {
        const safe = JSON.stringify(event, (field, value: unknown) => {
          if (field === "paths" && Array.isArray(value)) return (value as string[]).map(redact);
          return typeof value === "string" && visibleFields.has(field) ? redact(value) : value;
        });
        event = JSON.parse(safe) as EngineEvent;
      }
      for (const listener of listeners) listener(id, event);
    }
    // 鍵が複数の断片にまたがるとき、先頭だけを先に記録しない。
    const tails = new Map<string, Extract<EngineEvent, { type: "text" | "agent" }>>();
    function accept(event: EngineEvent) {
      if (!keys.length) return emit(event);
      const channel = event.type === "agent" ? event.id : "";
      if (event.type === "ended") {
        for (const tail of tails.values()) emit(tail);
        tails.clear();
      }
      const tail = tails.get(channel);
      const chunk = (event.type === "text" || event.type === "agent") && event.text !== undefined;
      // 名前だけの知らせは、文の途中にも届く。ためている文はそのまま、続きを待つ
      if (event.type === "agent" && !chunk && !event.state && !event.tool) return emit(event);
      if (tail && (!chunk || event.message_id !== tail.message_id)) {
        emit(tail);
        tails.delete(channel);
      }
      if (!chunk) return emit(event);
      const text = redact((tails.get(channel)?.text ?? "") + event.text);
      let keep = 0;
      for (const key of keys) {
        for (let n = Math.min(key.length - 1, text.length); n > keep; n--) {
          if (text.endsWith(key.slice(0, n))) {
            keep = n;
            break;
          }
        }
      }
      if (keep) tails.set(channel, { ...event, text: text.slice(-keep) });
      else tails.delete(channel);
      if (text.length > keep) emit({ ...event, text: text.slice(0, text.length - keep) });
    }
    const permissions = new Permissions(start, emit);
    const servers = start.mcp.map((entry) => entry.name);
    const open_code = start.engine === "opencode",
      dialect = DIALECTS[start.engine],
      reader = dialect?.reader(start.cwd);
    let installed: Installation | null = null;
    // この頼みに、文か道具が1つでも返ってきたか
    let answered = false;
    let reset: number | null = null;
    let turn: AgentEvents | undefined;
    const children = new Map<string, Child>();
    let waiting = false;
    let cancelling: NodeJS.Timeout | undefined;
    let sessionId = "";
    let preamble = "";
    let closed = false;
    let forgotten: Promise<void> | undefined;
    let child: ReturnType<typeof launch> | undefined;
    const app = client()
      .onNotification("session/update", ({ params }) => {
        if (!turn?.session(params.sessionId)) return;
        if (params.sessionId === sessionId && params.update.sessionUpdate === "usage_update") {
          const meta = params.update._meta;
          const rate = fields(meta?.["_claude/rateLimit"] ?? meta?.rateLimit);
          if (typeof rate.resetsAt === "number" && rate.status !== "allowed") reset = rate.resetsAt * 1000;
        }
        const { update } = params;
        if (["agent_message_chunk", "tool_call", "tool_call_update"].includes(update.sessionUpdate))
          answered = true;
        const read = reader ? reader.update(update) : update;
        const event =
          read &&
          turn.update(
            params.sessionId,
            open_code && (read.sessionUpdate === "tool_call" || read.sessionUpdate === "tool_call_update")
              ? openCodeTool(read, servers)
              : read
          );
        if (event) accept(event);
        if (waiting && !turn.running) finish("done");
      })
      // Claude Code は、ユーザーが入れたプラグインの後片づけ（Stop のフック）が済むまで、終わりを知らせない。
      // 相談では待たずに、答え終えたところで終わりにする。少しだけ待つのは、会話の記録が書き終わるように
      .onNotification("_claude/sdkMessage", fields, ({ params }) => {
        const message = fields(params.message),
          event = fields(message.event),
          current = turn;
        if (start.purpose !== "ask" || params.sessionId !== sessionId || message.parent_tool_use_id) return;
        if (event.type !== "message_delta" || fields(event.delta).stop_reason !== "end_turn") return;
        setTimeout(() => {
          if (current && turn === current && !cancelling) finish("done");
        }, 500);
      })
      .onRequest("session/request_permission", ({ params, signal }) => {
        const source = turn?.session(params.sessionId);
        if (!source || cancelling) return withdrawn;
        if (reader) {
          const request = reader.permission(params);
          if (!request) return withdrawn;
          const { denied } = reader;
          return Promise.resolve(permissions.request(request, signal, source)).then((response) => {
            const { outcome } = response;
            const chosen =
              outcome.outcome === "selected" &&
              params.options.find((o) => o.optionId === outcome.optionId)?.kind;
            return denied && chosen === "reject_once" ? { ...response, _meta: denied } : response;
          });
        }
        if (!open_code) return permissions.request(params, signal, source);
        source.keep(params.toolCall);
        return permissions.request(
          { ...params, toolCall: openCodeTool(params.toolCall, servers) },
          signal,
          source
        );
      });
    let connection: ReturnType<typeof app.connect> | undefined;
    function finish(reason: "done" | "cancelled" | "failed", error?: unknown) {
      if (!turn) return;
      // 親が答え終わったあとも、子の作業や許可の確認が続くことがある。
      if (reason === "done" && turn.running) {
        waiting = true;
        return;
      }
      waiting = false;
      turn = undefined;
      clearTimeout(cancelling);
      cancelling = undefined;
      permissions.withdraw();
      const code = reason === "failed" ? errorCode(error) : null;
      accept({
        type: "ended",
        reason,
        error: code,
        ...(code === "usage_exhausted" ? { resets_at: reset } : {})
      });
    }
    function close(failed = false) {
      if (!closed) {
        closed = true;
        runs.delete(id);
        connection?.close();
        finish(failed && !cancelling ? "failed" : "cancelled");
      }
      const stopped = child?.stop() ?? Promise.resolve();
      // 仕分けた中身を、本人の会話の履歴に残さない
      if (!dialect || !installed || !sessionId || !id.startsWith("sort_")) return stopped;
      const installation = installed;
      return (forgotten ??= stopped.then(() => dialect.forget(installation, sessionId)));
    }
    async function open() {
      const installation = await locate(start.engine, options);
      if (!installation || closed) throw Error("agent_unavailable");
      installed = installation;
      child = launch(
        installation,
        start.cwd,
        open_code ? openCodeEnv(start) : start.engine === "codex" ? codexEnv(start, options) : {},
        dialect?.args(start)
      );
      connection = app.connect(child.stream);
      void child.exited.then(() => close(true));
      void connection.closed.then(() => close(true));
      const timeout = setTimeout(() => void close(true), 60000);
      try {
        const { preamble: instructions, ...session } = await prepare(
          connection.agent,
          start,
          options.chromeConnected ?? (options.adapter ? () => false : undefined),
          options
        );
        if (closed) throw Error("agent_unavailable");
        sessionId = session.session_id;
        preamble = instructions;
        return session;
      } finally {
        clearTimeout(timeout);
      }
    }
    function prompt(parts: PromptPart[]) {
      if (!connection || closed || !sessionId || turn) return Promise.reject(Error("busy"));
      reset = null;
      answered = false;
      const current = (turn = new AgentEvents(start, sessionId, children));
      const prompt = parts.map(block);
      if (preamble) prompt.unshift({ type: "text", text: preamble });
      preamble = "";
      // 枠を使い切ったことを、決まった番号で知らせないエンジンがある。止まったときに、使用量を聞いて見分ける
      async function limited(error: unknown) {
        if (!dialect || !installed || cancelling || errorCode(error) === "auth_expired") return error;
        const meters = await dialect.usage(installed, [start.model]);
        const full = limitsOf({ usage: meters }, start.model).filter((m) => m.percent >= 100);
        if (!full.length) return error;
        if (turn === current) reset = Math.max(0, ...full.map((m) => m.resets_at ?? 0)) || null;
        return new RequestError(-32003, "usage");
      }
      void connection.agent.request<PromptResponse>("session/prompt", { sessionId, prompt }).then(
        async (result) => {
          if (dialect && turn === current && !cancelling && result.stopReason !== "cancelled" && !answered) {
            const error = await limited(null);
            if (turn === current) finish(cancelling ? "cancelled" : "failed", error);
            return;
          }
          if (turn === current)
            finish(
              cancelling || result.stopReason === "cancelled"
                ? "cancelled"
                : result.stopReason === "end_turn"
                  ? "done"
                  : "failed"
            );
        },
        async (error: unknown) => {
          if (turn !== current) return;
          if (dialect) error = await limited(error);
          else if (error instanceof RequestError && errorCode(error) === "usage_exhausted") {
            const at = Date.parse(String(fields(error.data).resetsAt));
            if (Number.isFinite(at)) reset = at;
            if (start.engine === "codex" && connection && !cancelling) {
              const quota = await Promise.race([
                connection.agent.request("quota/status", {}).catch(() => null),
                new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000).unref())
              ]);
              if (turn !== current) return;
              for (const meter of quota?.pools.flatMap((p) => p.meters) ?? []) {
                const time = Date.parse(meter.resetsAt ?? "");
                if (
                  (meter.status === "exceeded" ||
                    (meter.usedPercent ?? 0) >= 100 ||
                    (meter.limit && (meter.used ?? 0) >= meter.limit)) &&
                  Number.isFinite(time)
                )
                  reset = Math.max(reset ?? 0, time);
              }
            }
          }
          if (turn === current) finish(cancelling ? "cancelled" : "failed", error);
        }
      );
      return Promise.resolve();
    }
    function cancel() {
      if (!connection || !turn || cancelling) return Promise.resolve();
      cancelling = setTimeout(() => void close(), 5000);
      permissions.withdraw();
      const notified = connection.agent.notify("session/cancel", { sessionId }).catch(() => close());
      if (waiting) finish("cancelled");
      return notified;
    }
    return { open, close, prompt, cancel, permissions };
  }
  return {
    ...providerCli(options, abort.signal),
    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async open(start) {
      if (disposed || runs.has(start.run_id)) throw Error("busy");
      const run = connect(start);
      runs.set(start.run_id, run);
      try {
        return await run.open();
      } catch (error) {
        await run.close();
        // 部品のエラーには鍵が含まれうるため、元の例外を渡さない
        return Promise.reject(Error(errorCode(error)));
      }
    },
    prompt(id, parts) {
      return runs.get(id)?.prompt(parts) ?? Promise.reject(Error("not_found"));
    },
    answer(id, permission, answer) {
      runs.get(id)?.permissions.answer(permission, answer);
      return Promise.resolve();
    },
    cancel(id) {
      return runs.get(id)?.cancel() ?? Promise.resolve();
    },
    close(id) {
      return runs.get(id)?.close() ?? Promise.resolve();
    },
    async probe(engine) {
      const result: EngineProbe = {
        engine,
        state: "error",
        version: null,
        plan: null,
        account: null,
        models: [],
        efforts: [],
        usage: []
      };
      try {
        const installation = await locate(engine, options);
        if (!installation) {
          result.state = "not_installed";
          return result;
        }
        result.version = await versionOf(installation);
        if (disposed) return result;
        const dialect = DIALECTS[engine];
        const child = launch(
          installation,
          tmpdir(),
          engine === "opencode" ? openCodeEnv() : {},
          dialect?.args()
        );
        const connection = client()
          .onRequest("session/request_permission", () => withdrawn)
          .connect(child.stream);
        const stop = () => {
          connection.close();
          return child.stop();
        };
        probes.add(stop);
        const timer = setTimeout(() => void stop(), 20000);
        void child.exited.then(() => connection.close());
        let session: string | undefined;
        try {
          if (dialect)
            await dialect.inspect(connection.agent, installation, tmpdir(), result, (id) => (session = id));
          else await inspect(connection.agent, tmpdir(), result);
        } finally {
          clearTimeout(timer);
          probes.delete(stop);
          await stop();
          if (session) await dialect?.forget(installation, session);
        }
      } catch (error) {
        if (errorCode(error) === "auth_expired") result.state = "signed_out";
      }
      return result;
    },
    async dispose() {
      disposed = true;
      abort.abort();
      await Promise.all([
        ...Array.from(runs.values(), (r) => r.close()),
        ...Array.from(probes, (stop) => stop())
      ]);
      listeners.clear();
    }
  };
}
