export const consultation = `
ALTER TABLE ask_turns ADD COLUMN session_id TEXT;
ALTER TABLE ask_turns ADD COLUMN failure TEXT;
ALTER TABLE agents ADD COLUMN release_checked_at INTEGER;
ALTER TABLE runs ADD COLUMN resume_at INTEGER;
CREATE INDEX scheduled_runs ON runs(resume_at) WHERE resume_at IS NOT NULL;
CREATE TRIGGER clear_resume AFTER UPDATE OF state ON runs
WHEN OLD.resume_at IS NOT NULL AND NEW.state != 'stopped'
BEGIN UPDATE runs SET resume_at=NULL WHERE id=NEW.id; END;
`;
