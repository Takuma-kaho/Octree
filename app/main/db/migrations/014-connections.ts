// 本物のつながる先。1つの会話が1つの案件で、返すときに要るものと、よそでの様子を持つ。
export const connections = `
ALTER TABLE outbound ADD COLUMN destination TEXT CHECK(destination IS NULL OR json_valid(destination));
ALTER TABLE sync_state ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_state ADD COLUMN wait_until INTEGER;
ALTER TABLE connectors ADD COLUMN archive_since INTEGER;
ALTER TABLE connector_scopes ADD COLUMN remote_id TEXT;
ALTER TABLE messages ADD COLUMN external_id TEXT;
CREATE UNIQUE INDEX external_message ON messages(item_id,external_id) WHERE external_id IS NOT NULL;
ALTER TABLE options ADD COLUMN action TEXT CHECK(action IS NULL OR action='approve');
CREATE TABLE conversations(
  item_id TEXT PRIMARY KEY REFERENCES items ON DELETE CASCADE,
  connector_id TEXT NOT NULL REFERENCES connectors,
  external_id TEXT,
  url TEXT,
  subject TEXT,
  reply TEXT CHECK(reply IS NULL OR json_valid(reply)),
  cc_off TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(cc_off)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0,
  routine_body TEXT
) STRICT;
CREATE INDEX connector_conversations ON conversations(connector_id,archived);
`;
