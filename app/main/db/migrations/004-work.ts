// 配信と同じトランザクションで行を消す。再起動しても未配信の分だけが残る。
export const work = `
CREATE TABLE demo_messages (
 run_id TEXT NOT NULL REFERENCES runs ON DELETE CASCADE, due_at INTEGER NOT NULL,
 message TEXT NOT NULL CHECK(json_valid(message))
) STRICT;
CREATE INDEX demo_due ON demo_messages(due_at);
CREATE INDEX demo_run ON demo_messages(run_id);
CREATE TABLE demo_answers (
 turn_id TEXT PRIMARY KEY REFERENCES ask_turns ON DELETE CASCADE, due_at INTEGER NOT NULL,
 answer TEXT NOT NULL
) STRICT;
CREATE TABLE demo_matches (
 id TEXT PRIMARY KEY, automation_id TEXT NOT NULL REFERENCES automations ON DELETE CASCADE,
 item_id TEXT NOT NULL REFERENCES items ON DELETE CASCADE, UNIQUE(automation_id,item_id)
) STRICT;
CREATE TABLE demo_folders(path TEXT PRIMARY KEY, github_repo TEXT) STRICT;
ALTER TABLE automations ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;
ALTER TABLE client_apps ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;
`;
