import { OPS, type OpName } from "@shared/ops";
import { all, one, type Db } from "../db";
import { fail } from "../ops/context";
import type { Prepared } from "./hub";
import { isLiveService, LIVE_SERVICES, type Account, type Connectors } from "./types";

export function agentConnector(db: Db, id: string) {
  const row = one(
    db,
    "SELECT service,enabled,state,agents_allowed,account_label FROM connectors WHERE id=?",
    id
  );
  if (!row || row.state !== "connected") fail("not_connected");
  if (!row.enabled || !row.agents_allowed) fail("not_allowed");
  const service = String(row.service);
  if (!isLiveService(service)) fail("not_connected");
  return { id, service, account: String(row.account_label) };
}
export function agentConnectors(db: Db) {
  return all(
    db,
    "SELECT id,service FROM connectors WHERE enabled AND agents_allowed AND state='connected' ORDER BY rowid"
  ).flatMap(({ id, service }) =>
    typeof service === "string" && isLiveService(service) ? [{ id: String(id), service }] : []
  );
}

// 鍵を取り出す手順は取り込みと共通。通信中に設定が変わったら答えを渡さない。
export function lookup(
  db: Db,
  connectors: Connectors,
  account: (id: string) => Account,
  name: OpName,
  input: Record<string, unknown>
): Promise<Prepared> | undefined {
  function access(id: string) {
    const { service, account: label } = agentConnector(db, id);
    const auth = account(id);
    if (auth.account !== label) fail("not_connected");
    function check() {
      const current = agentConnector(db, id);
      if (current.account !== label || current.service !== service) fail("not_connected");
    }
    return { connector: connectors[service], auth, check };
  }
  if (name === "read_connector") {
    const { connector_id, id } = OPS.read_connector.input.parse(input);
    const { connector, auth, check } = access(connector_id);
    return connector.read(auth, id).then((conversation) => {
      check();
      if (conversation.id !== id) fail("not_found");
      return { conversation };
    });
  }
  if (name === "propose_event") {
    const { connector_id, change } = OPS.propose_event.input.parse(input);
    const { connector, auth, check } = access(connector_id);
    if (!connector.plan) fail("invalid_request", "Use a connected Google Calendar account.");
    const scopes = all(
      db,
      "SELECT remote_id,selected FROM connector_scopes WHERE connector_id=?",
      connector_id
    );
    const chosen = scopes.filter((s) => s.selected).map((s) => String(s.remote_id));
    return connector.plan(auth, change, chosen.length === scopes.length ? null : chosen).then((plans) => {
      check();
      return { plans };
    });
  }
  if (name !== "search_connector") return;
  const { query, limit, service } = OPS.search_connector.input.parse(input);
  const sources = agentConnectors(db).filter((c) => !service || c.service === service);
  if (!sources.length) {
    if (
      one(
        db,
        "SELECT 1 FROM connectors WHERE state='connected' AND service IN (SELECT value FROM json_each(?)) AND (? IS NULL OR service=?)",
        JSON.stringify(LIVE_SERVICES),
        service ?? null,
        service ?? null
      )
    )
      fail("not_allowed");
    fail("not_connected");
  }
  return Promise.all(
    sources.map(async ({ id, service }) => {
      const { connector, auth, check } = access(id);
      const hits = await connector.search(auth, query, limit);
      check();
      return hits.map((hit) => ({ ...hit, connector_id: id, service }));
    })
  ).then((results) => ({
    hits: results
      .flat()
      .sort((a, b) => b.at - a.at)
      .slice(0, limit)
  }));
}
