import { tmpdir } from "node:os";
import { client, RequestError, type PromptResponse } from "@agentclientprotocol/sdk/unstable";
import type { EngineEvent, EngineHost, EngineProbe, PromptPart, SessionStart } from "./types";
import { launch, locate, versionOf, type HostOptions } from "./process";
import { inspect, prepare } from "./session";
import { Permissions, withdrawn } from "./permissions";
import { TurnEvents } from "./events";

// 鍵が道具の出力などに戻ったときだけ伏せ、確認の ID や状態は保つ
const visibleFields = new Set(["text", "title", "detail", "line", "output", "path", "old_text", "new_text"]);
function block(part: PromptPart) {
  if (part.type === "file") return { type: "text" as const, text: part.path };
  if (part.type === "image") return { type: "image" as const, mimeType: part.mime, data: part.data };
  return part;
}
function errorCode(error: unknown) {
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
    const permissions = new Permissions(start, emit);
    let turn: TurnEvents | undefined;
    let cancelling: NodeJS.Timeout | undefined;
    let sessionId = "";
    let preamble = "";
    let closed = false;
    let child: ReturnType<typeof launch> | undefined;
    const app = client()
      .onNotification("session/update", ({ params }) => {
        if (params.sessionId !== sessionId || !turn) return;
        const event = turn.update(params.update);
        if (event) emit(event);
      })
      .onRequest("session/request_permission", ({ params, signal }) => {
        if (params.sessionId !== sessionId || !turn || cancelling) return withdrawn;
        return permissions.request(params, signal, turn);
      });
    let connection: ReturnType<typeof app.connect> | undefined;
    function finish(reason: "done" | "cancelled" | "failed", error?: unknown) {
      if (!turn) return;
      turn = undefined;
      clearTimeout(cancelling);
      cancelling = undefined;
      permissions.withdraw();
      emit({ type: "ended", reason, error: reason === "failed" ? errorCode(error) : null });
    }
    function close(failed = false) {
      if (!closed) {
        closed = true;
        runs.delete(id);
        connection?.close();
        finish(failed && !cancelling ? "failed" : "cancelled");
      }
      return child?.stop() ?? Promise.resolve();
    }
    async function open() {
      const installation = await locate(start.engine, options);
      if (!installation || closed) throw Error("agent_unavailable");
      child = launch(installation, start.cwd);
      connection = app.connect(child.stream);
      void child.exited.then(() => close(true));
      void connection.closed.then(() => close(true));
      const timeout = setTimeout(() => void close(true), 60000);
      try {
        const session = await prepare(connection.agent, start);
        if (closed) throw Error("agent_unavailable");
        sessionId = session.session_id;
        preamble = session.preamble;
        return { session_id: sessionId, resumed: session.resumed };
      } finally {
        clearTimeout(timeout);
      }
    }
    function prompt(parts: PromptPart[]) {
      if (!connection || closed || !sessionId || turn) return Promise.reject(Error("busy"));
      const current = (turn = new TurnEvents());
      const prompt = parts.map(block);
      if (preamble) prompt.unshift({ type: "text", text: preamble });
      preamble = "";
      void connection.agent.request<PromptResponse>("session/prompt", { sessionId, prompt }).then(
        (result) => {
          if (turn === current)
            finish(
              cancelling || result.stopReason === "cancelled"
                ? "cancelled"
                : result.stopReason === "end_turn"
                  ? "done"
                  : "failed"
            );
        },
        (error: unknown) => {
          if (turn === current) finish(cancelling ? "cancelled" : "failed", error);
        }
      );
      return Promise.resolve();
    }
    function cancel() {
      if (!connection || !turn || cancelling) return Promise.resolve();
      cancelling = setTimeout(() => void close(), 5000);
      permissions.withdraw();
      return connection.agent.notify("session/cancel", { sessionId }).catch(() => close());
    }
    return { open, close, prompt, cancel, permissions };
  }
  return {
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
        const child = launch(installation, tmpdir());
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
        try {
          await inspect(connection.agent, tmpdir(), result);
        } finally {
          clearTimeout(timer);
          probes.delete(stop);
          await stop();
        }
      } catch (error) {
        if (errorCode(error) === "auth_expired") result.state = "signed_out";
      }
      return result;
    },
    async dispose() {
      disposed = true;
      await Promise.all([
        ...Array.from(runs.values(), (r) => r.close()),
        ...Array.from(probes, (stop) => stop())
      ]);
      listeners.clear();
    }
  };
}
