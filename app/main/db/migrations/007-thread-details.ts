export const threadDetails = `
ALTER TABLE messages ADD COLUMN comments TEXT NOT NULL DEFAULT '[]' CHECK(json_type(comments)='array');
ALTER TABLE messages ADD COLUMN image TEXT CHECK(image IS NULL OR json_type(image)='object');
ALTER TABLE runs ADD COLUMN doing TEXT CHECK(doing IS NULL OR json_type(doing)='object');

-- パスにもコロンが入り得るので、末尾の数字だけを行番号として読む。
WITH old AS (
  SELECT id, rtrim(label,'0123456789') prefix,
    CAST(substr(label,length(rtrim(label,'0123456789'))+1) AS INTEGER) line
  FROM messages WHERE author_kind='user' AND label GLOB '?*:[0-9]*' AND trim(body)<>''
)
UPDATE messages SET comments=json_array(json_object(
  'path',substr(prefix,1,length(prefix)-1),'side','new','line',line,'body',body
)), label=NULL, body=NULL
FROM old WHERE messages.id=old.id AND prefix LIKE '%:' AND line BETWEEN 1 AND 9007199254740991;
`;
