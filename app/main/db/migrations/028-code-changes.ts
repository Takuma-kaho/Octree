// 差分は、1ファイルの中の変わった所を全部持つ。前の版は1つだけを hunk に入れていた。
// base は、この作業が触る前のフォルダの姿（Git の tree）。Git で管理していないフォルダでは空
export const codeChanges = `
UPDATE artifacts SET data=json_set(data,'$.files',json((
  SELECT json_group_array(json(json_remove(json_set(f.value,
    '$.hunks',json(CASE WHEN f.value->'$.hunk' IS NULL OR json_type(f.value,'$.hunk')='null' THEN '[]'
      ELSE '['||json_remove(f.value->'$.hunk','$.more')||']' END),
    '$.more',coalesce(json_extract(f.value,'$.hunk.more'),0)),'$.hunk')))
  FROM json_each(artifacts.data,'$.files') f)))
WHERE kind='code_change' AND json_type(data,'$.files')='array';
ALTER TABLE runs ADD COLUMN base TEXT;
`;
