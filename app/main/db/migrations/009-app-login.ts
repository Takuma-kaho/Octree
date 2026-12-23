// ほかのアプリは、鍵を貼るのではなく、ログインと許可でつなぐ。Codex と OpenCode も選べるようにする。
// 表の CHECK は変えられないので、種類の列だけを入れ替える（案件から参照されている表なので、作り直さない）
export const appLogin = `
ALTER TABLE client_apps ADD COLUMN app_kind TEXT NOT NULL DEFAULT 'other'
  CHECK(app_kind IN ('claude_code','codex','opencode','cursor','claude_desktop','other'));
UPDATE client_apps SET app_kind=kind;
ALTER TABLE client_apps DROP COLUMN kind;
ALTER TABLE client_apps RENAME COLUMN app_kind TO kind;
ALTER TABLE client_apps ADD COLUMN asked_at INTEGER;
`;
