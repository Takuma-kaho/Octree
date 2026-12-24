// 登録時のアカウントが不明な古い許可では、自動返信しない。
export const routine = `
ALTER TABLE policies ADD COLUMN target_account TEXT;
ALTER TABLE runs ADD COLUMN routine_target TEXT;
-- 送信後は下書きが消えるので、直さず送った相手の1通だけを覚える。
ALTER TABLE decisions ADD COLUMN example_sender_id TEXT;
CREATE TRIGGER remember_example AFTER INSERT ON decisions
WHEN NEW.kind='reply' AND NEW.decided_by='user' AND NEW.option_id IS NOT NULL
  AND EXISTS(SELECT 1 FROM messages WHERE item_id=NEW.item_id AND kind='draft' AND original_body=NEW.reply_text)
BEGIN
  UPDATE decisions SET example_sender_id=(
    SELECT id FROM messages WHERE item_id=NEW.item_id AND author_kind='person' ORDER BY seq DESC LIMIT 1
  ) WHERE id=NEW.id;
END;
CREATE TRIGGER finish_routine AFTER UPDATE OF state ON outbound
WHEN NEW.state IN ('sent','failed','cancelled') AND NEW.run_id IS NOT NULL
BEGIN
  UPDATE runs SET state=CASE NEW.state WHEN 'sent' THEN 'succeeded' ELSE NEW.state END,
    ended_at=coalesce(NEW.sent_at,NEW.send_after)
    WHERE id=NEW.run_id AND routine_target IS NOT NULL;
END;
`;
