export const threadDetails = `
ALTER TABLE messages ADD COLUMN comments TEXT NOT NULL DEFAULT '[]' CHECK(json_type(comments)='array');
ALTER TABLE messages ADD COLUMN image TEXT CHECK(image IS NULL OR json_type(image)='object');
ALTER TABLE runs ADD COLUMN doing TEXT CHECK(doing IS NULL OR json_type(doing)='object');

-- パスにもコロンが入り得るので、末尾の数字だけを行番号として読む。
WITH old AS (
  SELECT id, item_id, rtrim(label,'0123456789') prefix,
    CAST(substr(label,length(rtrim(label,'0123456789'))+1) AS INTEGER) line
  FROM messages WHERE author_kind='user' AND label GLOB '?*:[0-9]*' AND trim(body)<>''
), found AS (
  SELECT old.id, substr(prefix,1,length(prefix)-1) path, line, a.id artifact_id
  FROM old JOIN artifacts a ON a.item_id=old.item_id AND a.kind='code_change'
  JOIN json_each(a.data,'$.files') f ON json_extract(f.value,'$.path')||':'=prefix
  WHERE line BETWEEN 1 AND 9007199254740991 GROUP BY old.id
)
UPDATE messages SET comments=json_array(json_object(
  'artifact_id',artifact_id,'path',path,'side','new','line',line,'body',body
)), label=NULL, body=NULL
FROM found WHERE messages.id=found.id;
`;
