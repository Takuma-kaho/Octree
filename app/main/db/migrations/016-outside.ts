// ほかのアプリからの頼みごと、届いたときの自動の作業、MCP サーバーのサインイン
export const outside = `
ALTER TABLE mcp_servers ADD COLUMN auth TEXT CHECK(auth IS NULL OR auth IN ('key','oauth'));
UPDATE mcp_servers SET auth='key' WHERE secret_ref IS NOT NULL;
CREATE TABLE app_requests(
  id TEXT PRIMARY KEY, client_app_id TEXT NOT NULL REFERENCES client_apps,
  item_id TEXT NOT NULL REFERENCES items ON DELETE CASCADE,
  op TEXT NOT NULL CHECK(op IN ('ask_decision','post_update','add_artifact')),
  hash TEXT, payload TEXT NOT NULL CHECK(json_valid(payload)), at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX app_request_key ON app_requests(client_app_id,hash) WHERE hash IS NOT NULL;
CREATE INDEX app_request_item ON app_requests(item_id);
CREATE TABLE arrivals(
  id TEXT PRIMARY KEY, automation_id TEXT NOT NULL REFERENCES automations ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages ON DELETE CASCADE,
  at INTEGER NOT NULL, started_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE(automation_id,message_id)
) STRICT;
CREATE INDEX waiting_arrivals ON arrivals(started_at,retry_at);
`;
