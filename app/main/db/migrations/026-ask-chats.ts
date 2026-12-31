// 相談をチャットに分ける。「新しい相談」で隠していた前のやり取りも、消さずに残してあったので、チャットとして戻す。
// told は、その会話にもう伝えた1通と成果物（id → 中身の目印）。null なら、まだ何も伝わっていない
export const askChats = `
CREATE TABLE ask_chats(
  id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items,
  engine TEXT, session_id TEXT, told TEXT CHECK(told IS NULL OR json_valid(told)), created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX item_ask_chats ON ask_chats(item_id);
ALTER TABLE items ADD COLUMN ask_chat_id TEXT REFERENCES ask_chats;
ALTER TABLE ask_turns ADD COLUMN chat_id TEXT REFERENCES ask_chats;
ALTER TABLE ask_turns ADD COLUMN compaction TEXT CHECK(compaction IN ('running','done','failed'));
ALTER TABLE pins ADD COLUMN chat_id TEXT REFERENCES ask_chats;
INSERT INTO ask_chats(id,item_id,created_at)
  SELECT 'chat_'||min(id),item_id,min(at) FROM ask_turns GROUP BY item_id,deleted_at;
UPDATE ask_turns SET chat_id=(SELECT 'chat_'||min(t.id) FROM ask_turns t
  WHERE t.item_id=ask_turns.item_id AND t.deleted_at IS ask_turns.deleted_at);
UPDATE items SET ask_chat_id=(SELECT t.chat_id FROM ask_turns t WHERE t.item_id=items.id AND t.deleted_at IS NULL LIMIT 1);
UPDATE pins SET chat_id=(SELECT i.ask_chat_id FROM items i WHERE i.id=pins.item_id);
-- 旧版で新しい相談に切り替えたときに止まった回答には、もう続きが届かない。
UPDATE ask_turns SET state='stopped' WHERE deleted_at IS NOT NULL AND state='answering';
ALTER TABLE ask_turns DROP COLUMN deleted_at;
CREATE INDEX chat_turns ON ask_turns(chat_id,seq);
`;
