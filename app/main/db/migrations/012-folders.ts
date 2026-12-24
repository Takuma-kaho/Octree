// 旧版で初期化済みのデータはすべて見本。全消去でも印は残す。
export const folders = `
CREATE TABLE database_mode(singleton INTEGER PRIMARY KEY CHECK(singleton=1), mode TEXT NOT NULL CHECK(mode IN ('demo','live'))) STRICT;
INSERT INTO database_mode SELECT 1,'demo' WHERE EXISTS(SELECT 1 FROM settings UNION ALL SELECT 1 FROM items);
CREATE TABLE folder_jobs(op_id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, path TEXT UNIQUE, github_repo TEXT) STRICT;
`;
