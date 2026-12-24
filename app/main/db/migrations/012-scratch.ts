// 作業場所はプロジェクトに移しても残す。自動の作業は「自動」と「なし」を区別する。
export const scratch = `
ALTER TABLE runs ADD COLUMN scratch_path TEXT;
ALTER TABLE automations ADD COLUMN no_project INTEGER NOT NULL DEFAULT 0 CHECK(no_project IN (0,1));
ALTER TABLE options ADD COLUMN recovery TEXT CHECK(recovery IS NULL OR json_valid(recovery));
`;
