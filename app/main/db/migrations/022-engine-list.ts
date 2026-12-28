// エンジンを増やすたびに表を作り直さなくてよいように、名前の一覧を表から外す。
// 使える名前は @shared/codes の Engine と Source だけで決め、読み書きのときに確かめる
const loosen = (table: string, column: string, type: string) => `
ALTER TABLE ${table} ADD COLUMN next_${column} ${type};
UPDATE ${table} SET next_${column}=${column};
ALTER TABLE ${table} DROP COLUMN ${column};
ALTER TABLE ${table} RENAME COLUMN next_${column} TO ${column};
`;
// agents は engine が一意の列なので、入れ替えられない。案件と作業から参照されたまま、同じ名前で作り直す
export const engineList = `
PRAGMA defer_foreign_keys=ON;
CREATE TABLE previous_agents AS SELECT * FROM agents ORDER BY rowid;
DROP TABLE agents;
CREATE TABLE agents(
  id TEXT PRIMARY KEY, engine TEXT NOT NULL UNIQUE, version TEXT, latest_version TEXT,
  state TEXT NOT NULL CHECK(state IN ('available','update_available','signed_out','not_installed','error')),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), account TEXT, plan_label TEXT,
  hidden_models TEXT CHECK(hidden_models IS NULL OR json_valid(hidden_models)),
  default_permission TEXT NOT NULL CHECK(default_permission IN ('ask','edits','auto','full')) DEFAULT 'auto',
  models TEXT CHECK(models IS NULL OR json_valid(models)), efforts TEXT CHECK(efforts IS NULL OR json_valid(efforts)),
  usage TEXT CHECK(usage IS NULL OR json_valid(usage)), install_command TEXT, checked_at INTEGER,
  release_checked_at INTEGER
) STRICT;
INSERT INTO agents(id,engine,version,latest_version,state,enabled,account,plan_label,hidden_models,default_permission,
    models,efforts,usage,install_command,checked_at,release_checked_at)
  SELECT id,engine,version,latest_version,state,enabled,account,plan_label,hidden_models,default_permission,
    models,efforts,usage,install_command,checked_at,release_checked_at FROM previous_agents ORDER BY rowid;
DROP TABLE previous_agents;
${loosen("automations", "engine", "TEXT NOT NULL DEFAULT ''")}
${loosen("items", "source", "TEXT NOT NULL DEFAULT ''")}
${loosen("messages", "engine", "TEXT")}
${loosen("ask_turns", "engine", "TEXT NOT NULL DEFAULT ''")}
`;
