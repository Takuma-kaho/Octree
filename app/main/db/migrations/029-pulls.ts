// id は案件の番号。最後に出した問いがまだ開いているあいだだけ、判断待ちでも見に行く
export const pulls = `
ALTER TABLE options ADD COLUMN pull_action TEXT CHECK(pull_action IN ('create','auto','update','fix'));
CREATE TABLE pulls(
 id TEXT PRIMARY KEY REFERENCES items ON DELETE CASCADE,
 connector_id TEXT NOT NULL REFERENCES connectors, repo TEXT NOT NULL, number INTEGER NOT NULL,
 url TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL, head TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('checking','passed','failed','blocked','merged','closed')),
 auto_merge INTEGER NOT NULL CHECK(auto_merge IN (0,1)), passed INTEGER NOT NULL DEFAULT 0,
 total INTEGER NOT NULL DEFAULT 0, pushed_at INTEGER NOT NULL, checked_at INTEGER,
 proposal_id TEXT, details TEXT CHECK(json_valid(details))
) STRICT;
CREATE INDEX pull_branch ON pulls(repo,branch);
CREATE TRIGGER stop_pull AFTER UPDATE OF state,work_state,deleted_at ON items
WHEN NEW.state IN ('done','hidden') OR NEW.deleted_at IS NOT NULL OR NEW.work_state='stopped'
BEGIN UPDATE pulls SET auto_merge=0 WHERE id=NEW.id AND auto_merge; END;
`;
