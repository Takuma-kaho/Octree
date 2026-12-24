import type { OctreeEvent } from "@shared/events";
import type { OpName } from "@shared/ops";
import { all, one, transaction, update, type Db } from "../db";
import { getSettings } from "../db/settings";
import { mcpLists } from "../db/world";
import { configureMcp, safeUrl, forget } from "../engines/mcp-config";
import type { Gateway } from "../engines/types";
import { publish } from "../events";
import type { Route } from "../mcp";
import { fail, required } from "../ops/context";
import { services, type Prepared } from "../ops/services";
import { logins, probe, renew, type Credentials } from "./oauth";
import { relay, type Target } from "./relay";

export interface PreparedServer {
  state: "signed_in" | "needs_sign_in" | "off";
  address: string;
  credentials?: string;
  finish?: (ok: boolean) => void;
  ref?: string | null;
}
export interface Servers {
  prepare(name: OpName, input: Record<string, unknown>): Promise<Prepared> | undefined;
  routes: Route[];
  check(): void;
  reset(): void;
  cancel(id: string): void;
  close(): Promise<void>;
}
export function createServers({
  db,
  clock,
  gateway,
  emit
}: {
  db: Db;
  clock: () => number;
  gateway: Gateway;
  emit?: (event: OctreeEvent) => void;
}): Servers {
  const auth = logins(clock, () => getSettings(db).language);
  let stop = new AbortController();
  const connections = new Map<string, AbortController>();
  const refreshing = new Map<string, Promise<Target | null>>();
  const row = (id: string) =>
    one(db, "SELECT * FROM mcp_servers WHERE id=? AND found_in IS NULL AND NOT local", id);
  const changed = () => publish([{ type: "world.changed", lists: mcpLists(db) }], emit);
  function read(ref: string, kind: unknown) {
    const value = required(services(db).secrets).get(ref);
    if (kind === "oauth") {
      const saved = JSON.parse(value) as Credentials;
      return { token: saved.access, saved };
    }
    return { token: value, saved: null };
  }
  function get(id: string, inspecting = false) {
    const server = row(id);
    if (!server?.secret_ref || (!inspecting && (!server.enabled || server.state !== "signed_in")))
      return null;
    const ref = String(server.secret_ref);
    return { id, ref, address: String(server.url), token: read(ref, server.auth).token };
  }
  function expired({ id, ref }: Target) {
    if (!db.isOpen || row(id)?.secret_ref !== ref) return;
    transaction(db, () => {
      forget(db, services(db).secrets, ref);
      update(db, "mcp_servers", id, { state: "needs_sign_in", secret_ref: null, auth: null });
    });
    changed();
  }
  async function refresh(target: Target, force: boolean, inspecting = false): Promise<Target | null> {
    const { id, address, ref } = target;
    const current = get(id, inspecting);
    if (!current || current.address !== address) return null;
    if (current.ref !== ref) return current;
    const { saved } = read(ref, row(id)?.auth);
    if (!force && (!saved || saved.expires === null || saved.expires > clock() + 30000)) return current;
    const pending = refreshing.get(ref);
    if (pending) return pending;
    if (!saved) {
      expired(target);
      return null;
    }
    const signal = stop.signal;
    const job = renew(saved, signal, clock)
      .then((next) => {
        if (signal.aborted || row(id)?.secret_ref !== ref) return null;
        transaction(db, () =>
          update(
            db,
            "mcp_servers",
            id,
            configureMcp(db, services(db).secrets, id, address, false, JSON.stringify(next), "oauth")
          )
        );
        return get(id, inspecting);
      })
      .catch(() => {
        if (!signal.aborted) expired(target);
        return null;
      })
      .finally(() => refreshing.delete(ref));
    refreshing.set(ref, job);
    return job;
  }
  async function inspect(address: string, id: string | null, secret: string | null): Promise<PreparedServer> {
    if (safeUrl(address).search || (secret && (secret.trim().length < 4 || /[\r\n]/.test(secret))))
      fail("invalid_request");
    const signal = stop.signal;
    let ref: string | null = null;
    try {
      const old = id ? row(id) : null;
      const target = id && !secret && old?.url === address ? get(id, true) : null;
      let active = target ? await refresh(target, false, true) : null;
      signal.throwIfAborted();
      if (target && !active) return { state: "needs_sign_in", address };
      ref = active?.ref ?? null;
      let { state } = await probe(address, secret ?? active?.token, signal);
      if (state === "needs_sign_in" && active && old?.auth === "oauth" && ref === target?.ref) {
        active = await refresh(active, true, true);
        if (active) {
          ref = active.ref;
          ({ state } = await probe(address, active.token, signal));
        }
      }
      signal.throwIfAborted();
      return { state, address, ref };
    } catch {
      if (signal.aborted) fail("timeout");
      return { state: "off", address, ref };
    }
  }
  async function signIn(id: string): Promise<Prepared> {
    const server = required(row(id));
    const address = String(server.url);
    const dialogs = services(db).dialogs;
    const open = dialogs.openExternal?.bind(dialogs);
    if (!open) fail("not_connected");
    const login = await auth.login(
      id,
      String(server.name),
      address,
      new URL("/oauth/callback", gateway.url).href,
      open
    );
    return {
      mcp: {
        state: "signed_in",
        address,
        ...login,
        ref: server.secret_ref ? String(server.secret_ref) : null
      }
    };
  }
  function reset() {
    stop.abort();
    stop = new AbortController();
    auth.reset();
    connections.clear();
  }
  return {
    routes: [
      auth.route,
      relay(get, refresh, expired, (id) => {
        let controller = connections.get(id);
        if (!controller) {
          controller = new AbortController();
          connections.set(id, controller);
        }
        return AbortSignal.any([stop.signal, controller.signal]);
      })
    ],
    prepare(name, input) {
      if (name === "save_mcp" && !input.local)
        return inspect(
          String(input.address).trim(),
          input.id as string | null,
          input.secret as string | null
        ).then((mcp) => ({ mcp }));
      if (name === "sign_in_mcp") return signIn(String(input.mcp_id));
      return undefined;
    },
    check() {
      for (const server of all(
        db,
        "SELECT * FROM mcp_servers WHERE enabled AND NOT local AND found_in IS NULL"
      )) {
        const id = String(server.id);
        void inspect(String(server.url), id, null)
          .then(({ state, ref }) => {
            const current = row(id);
            if (
              !current?.enabled ||
              current.url !== server.url ||
              current.secret_ref !== ref ||
              current.state !== server.state ||
              state === server.state
            )
              return;
            transaction(db, () => update(db, "mcp_servers", id, { state }));
            changed();
          })
          .catch(() => {});
      }
    },
    reset,
    cancel(id) {
      auth.cancel(id);
      connections.get(id)?.abort();
      connections.delete(id);
    },
    close() {
      reset();
      return Promise.resolve();
    }
  };
}
