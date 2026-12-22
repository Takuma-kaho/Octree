// 旧版の画像は参照だけ。選択中の番号と、すでに名前の付いた画像を保つ。
// CASE や副問い合わせを通ると JSON の印が落ちる SQLite の版があるので、使う直前に json() で付け直す
export const postImages = `
UPDATE artifacts SET data=json_set(data,'$.images',json((
  SELECT json_group_array(json(CASE WHEN type='text' THEN
    json_object('name',CASE value WHEN 'demo:0' THEN 'Gradient' WHEN 'demo:1' THEN 'Light'
      WHEN 'demo:2' THEN 'Dark' WHEN 'demo:3' THEN 'Simple' ELSE value END,'src',value)
    ELSE value END))
  FROM json_each(artifacts.data,'$.images')
))) WHERE kind='post' AND EXISTS(SELECT 1 FROM json_each(data,'$.images') WHERE type='text');

CREATE TABLE pending_reset(id INTEGER PRIMARY KEY CHECK(id=1)) STRICT;
ALTER TABLE ask_turns ADD COLUMN effort TEXT NOT NULL DEFAULT 'medium' CHECK(effort IN ('low','medium','high','max','xhigh'));
ALTER TABLE ask_turns ADD COLUMN speed TEXT NOT NULL DEFAULT 'standard' CHECK(speed IN ('standard','fast'));
ALTER TABLE demo_matches ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE demo_matches ADD COLUMN retry_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE automations ADD COLUMN time_zone TEXT;
UPDATE automations SET permission='auto' WHERE repeat='similar' AND permission='full';
`;
